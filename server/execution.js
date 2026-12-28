const LANGUAGE_CONFIG = {
  JavaScript: { compiler: 'nodejs-24', filename: 'main.js' },
  Python: { compiler: 'python-3.14', filename: 'main.py' },
  C: { compiler: 'gcc-15', filename: 'main.c' },
  'C++': { compiler: 'g++-15', filename: 'main.cpp' },
};

export const MAX_EXECUTION_CODE_BYTES = 100000;
const MAX_OUTPUT_CHARACTERS = 65536;
const DEFAULT_MAX_CONCURRENT = 4;

export class ExecutionError extends Error {
  constructor(message, status = 502, code = 'execution_failed') {
    super(message);
    this.name = 'ExecutionError';
    this.status = status;
    this.code = code;
  }
}

function clipText(value) {
  if (typeof value !== 'string') return { text: '', truncated: false };
  if (value.length <= MAX_OUTPUT_CHARACTERS) return { text: value, truncated: false };
  return { text: value.slice(0, MAX_OUTPUT_CHARACTERS), truncated: true };
}

function numberOrNull(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function serviceError(status) {
  if (status === 400) return new ExecutionError('The execution request was invalid.', 400, 'invalid_execution_request');
  if (status === 401 || status === 403) return new ExecutionError('The execution service rejected the server credentials.', 502, 'execution_authentication');
  if (status === 404) return new ExecutionError('The requested language runtime is unavailable.', 502, 'runtime_unavailable');
  if (status === 429) return new ExecutionError('Execution quota or rate limit reached. Please try again later.', 429, 'execution_rate_limit');
  if (status === 503) return new ExecutionError('The execution service is busy. Please try again shortly.', 503, 'execution_busy');
  return new ExecutionError('The execution service could not complete the run.', 502, 'execution_service_error');
}

/**
 * Calls a hosted sandbox; visitor source is never passed to a local child
 * process or evaluated by this Node server. Without a key, the provider's
 * guest preview endpoint is used. A key, when supplied, stays in this module's
 * server environment and is added only to the outbound Authorization header.
 */
export class ExecutionService {
  constructor({ apiKey = process.env.ONLINECOMPILER_API_KEY, fetchImpl = fetch, maxConcurrent, timeoutMs } = {}) {
    this.apiKey = apiKey || '';
    this.fetchImpl = fetchImpl;
    this.maxConcurrent = maxConcurrent || Number(process.env.EXECUTION_MAX_CONCURRENT || DEFAULT_MAX_CONCURRENT);
    this.timeoutMs = timeoutMs || (this.mode === 'guest' ? 10000 : 20000);
    this.active = 0;
  }

  get mode() {
    return this.apiKey ? 'keyed' : 'guest';
  }

  get provider() {
    return 'onlinecompiler';
  }

  async execute(language, code) {
    const config = LANGUAGE_CONFIG[language];
    if (!config) throw new ExecutionError('Choose JavaScript, Python, C, or C++ to run.', 400, 'unsupported_language');
    if (typeof code !== 'string') throw new ExecutionError('Source code must be text.', 400, 'invalid_source');
    if (code.includes('\u0000')) throw new ExecutionError('Source code cannot contain NUL characters.', 400, 'invalid_source');
    const codeBytes = Buffer.byteLength(code, 'utf8');
    if (codeBytes > MAX_EXECUTION_CODE_BYTES) {
      throw new ExecutionError('Source code exceeds the 100 KB execution limit.', 413, 'source_too_large');
    }
    if (this.active >= this.maxConcurrent) {
      throw new ExecutionError('Too many executions are running. Please try again shortly.', 429, 'execution_busy');
    }

    this.active += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const endpoint = this.mode === 'keyed'
        ? 'https://api.onlinecompiler.io/api/run-code-sync/'
        : 'https://api.onlinecompiler.io/api/guest/run-code/';
      const headers = { 'Content-Type': 'application/json' };
      if (this.apiKey) headers.Authorization = this.apiKey;

      let response;
      try {
        response = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            compiler: config.compiler,
            code,
            input: '',
            time_limit: this.mode === 'guest' ? 5 : 10,
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new ExecutionError('The execution service timed out. Please try again.', 504, 'execution_timeout');
        }
        throw new ExecutionError('Cannot reach the execution service. Please try again.', 502, 'execution_unreachable');
      }

      let result;
      try {
        result = await response.json();
      } catch {
        throw new ExecutionError('The execution service returned an invalid response.', 502, 'execution_invalid_response');
      }
      if (!response.ok) throw serviceError(response.status);
      if (!result || typeof result.output !== 'string' || typeof result.error !== 'string' || result.exit_code == null || !Number.isFinite(Number(result.exit_code))) {
        throw new ExecutionError('The execution service returned an incomplete result.', 502, 'execution_invalid_response');
      }

      const output = clipText(result.output);
      const error = clipText(result.error);
      const exitCode = Number(result.exit_code);
      return {
        language,
        filename: config.filename,
        status: result.status === 'success' && exitCode === 0 ? 'success' : 'error',
        output: output.text,
        error: error.text,
        exitCode,
        timeSeconds: numberOrNull(result.time),
        totalSeconds: numberOrNull(result.total ?? result.time),
        memoryKB: numberOrNull(result.memory),
        truncated: Boolean(result.truncated || output.truncated || error.truncated),
        provider: this.provider,
        mode: this.mode,
      };
    } finally {
      clearTimeout(timeout);
      this.active -= 1;
    }
  }
}
