const apiBaseUrl = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch {
    const error = new Error('Cannot reach the CodeSync server. Check your connection and try again.');
    error.status = 0;
    throw error;
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    // The status-specific fallback below is more useful than a JSON parse error.
  }
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export function createRoom(name = 'Design sprint') {
  return request('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export function getRoom(id) {
  return request(`/api/rooms/${encodeURIComponent(id)}`);
}

export function joinRoom(id, name, colour) {
  return request(`/api/rooms/${encodeURIComponent(id)}/join`, {
    method: 'POST',
    body: JSON.stringify({ name, colour }),
  });
}

export function executeCode(language, code) {
  return request('/api/execute', {
    method: 'POST',
    body: JSON.stringify({ language, code }),
  });
}
