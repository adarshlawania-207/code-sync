import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { createDatabase } from './database.js';
import { ExecutionError, ExecutionService } from './execution.js';
import {
  RoomManager,
  MAX_WEBSOCKET_MESSAGE_BYTES,
  cleanName,
  cleanColour,
  isValidRoomId,
} from './realtime.js';

const port = Number(process.env.PORT || 3001);
const app = express();
const server = createServer(app);
const database = await createDatabase();
const rooms = new RoomManager(database);
const execution = new ExecutionService();
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WEBSOCKET_MESSAGE_BYTES });
const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const distDirectory = path.resolve(moduleDirectory, '../dist');
const distIndex = path.join(distDirectory, 'index.html');
const hasStaticBuild = fs.existsSync(distIndex);

app.disable('x-powered-by');

// Allow a separately hosted frontend (e.g. Vercel) to call /api/* when
// CORS_ORIGIN is configured (comma-separated origins, or "*").
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
if (allowedOrigins.length > 0) {
  app.use('/api', (request, response, next) => {
    const origin = request.headers.origin;
    if (allowedOrigins.includes('*')) {
      response.set('Access-Control-Allow-Origin', '*');
    } else if (origin && allowedOrigins.includes(origin)) {
      response.set('Access-Control-Allow-Origin', origin);
      response.set('Vary', 'Origin');
    }
    response.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    response.set('Access-Control-Allow-Headers', 'Content-Type');
    if (request.method === 'OPTIONS') {
      response.status(204).end();
      return;
    }
    next();
  });
}

// A small in-memory sliding-window limiter is sufficient for this single-node
// guest-room server. Deployments with multiple replicas should use Redis or the
// edge provider's rate limiter as well.
function rateLimit({ windowMs, maximum, key }) {
  const requests = new Map();
  return (request, response, next) => {
    const now = Date.now();
    const identifier = key(request);
    const recent = (requests.get(identifier) || []).filter((time) => now - time < windowMs);
    if (recent.length >= maximum) {
      response.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      response.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return;
    }
    recent.push(now);
    requests.set(identifier, recent);
    if (requests.size > 10000) {
      for (const [id, times] of requests) {
        if (!times.some((time) => now - time < windowMs)) requests.delete(id);
      }
    }
    next();
  };
}

const requestKey = (request) => request.ip || request.socket.remoteAddress || 'unknown';
const apiLimiter = rateLimit({
  windowMs: 60_000,
  maximum: Number(process.env.API_RATE_LIMIT || 300),
  key: requestKey,
});
app.use('/api', apiLimiter);

const executionLimiter = rateLimit({
  windowMs: 60_000,
  maximum: Number(process.env.EXECUTION_RATE_LIMIT || 10),
  key: requestKey,
});

// Execution has its own parser because the provider accepts up to 100 KB of
// source. Room/name APIs keep the smaller 16 KB parser below.
app.post('/api/execute', express.json({ limit: '128kb' }), executionLimiter, async (request, response) => {
  const body = request.body && typeof request.body === 'object' ? request.body : {};
  try {
    const result = await execution.execute(body.language, body.code);
    return response.json({ result });
  } catch (error) {
    const status = error instanceof ExecutionError ? error.status : 502;
    if (status >= 500) console.error('Execution error:', error.message);
    return response.status(status).json({
      error: error instanceof ExecutionError ? error.message : 'The execution service could not complete the run.',
      code: error instanceof ExecutionError ? error.code : 'execution_failed',
    });
  }
});

app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (_request, response) => {
  response.json({
    ok: true,
    phase: 6,
    sync: 'yjs-websocket',
    database: database.kind,
    persistence: true,
    execution: {
      provider: execution.provider,
      mode: execution.mode,
    },
  });
});

app.post('/api/rooms', async (request, response) => {
  const body = request.body && typeof request.body === 'object' ? request.body : {};
  const name = body.name == null
    ? 'Design sprint'
    : cleanName(body.name, '', 80);
  if (!name) return response.status(400).json({ error: 'Room name must not be empty.' });
  const room = await rooms.createRoom(name);
  return response.status(201).json({ room });
});

app.get('/api/rooms/:id', async (request, response) => {
  const { id } = request.params;
  if (!isValidRoomId(id)) return response.status(400).json({ error: 'Invalid room ID.' });
  const room = await database.getRoom(id);
  if (!room) return response.status(404).json({ error: 'Room not found.' });
  return response.json({ room });
});

app.post('/api/rooms/:id/join', async (request, response) => {
  const { id } = request.params;
  if (!isValidRoomId(id)) return response.status(400).json({ error: 'Invalid room ID.' });
  const body = request.body && typeof request.body === 'object' ? request.body : {};
  const name = cleanName(body.name, '', 40);
  if (!name) return response.status(400).json({ error: 'Add your name before joining.' });
  const room = await database.getRoom(id);
  if (!room) return response.status(404).json({ error: 'Room not found.' });
  // Ensure a room created before a crash still has a valid initial snapshot.
  await rooms.getRoomState(id);
  const user = { name, colour: cleanColour(body.colour) };
  return response.json({ room, user });
});

app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'API route not found.' });
});

// A production Node host can serve the built React app and the same-origin
// APIs/WebSocket endpoint from one process. Development still uses Vite on 5173.
if (hasStaticBuild) {
  app.use(express.static(distDirectory, { index: false }));
  app.use((request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    if (request.path.startsWith('/api/') || request.path.startsWith('/sync/')) return next();
    return response.sendFile(distIndex);
  });
}

app.use((_request, response) => {
  response.status(404).json({ error: 'Route not found.' });
});

app.use((error, _request, response, _next) => {
  if (error?.type === 'entity.too.large') {
    return response.status(413).json({ error: 'Request body is too large.' });
  }
  if (error instanceof SyntaxError) {
    return response.status(400).json({ error: 'Invalid JSON request.' });
  }
  console.error('API error:', error);
  return response.status(500).json({ error: 'The server could not complete that request.' });
});

function rejectUpgrade(socket, status, message) {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

server.on('upgrade', (request, socket, head) => {
  void (async () => {
    let url;
    try {
      url = new URL(request.url, 'http://internal');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    if (!url.pathname.startsWith('/sync/')) {
      socket.destroy();
      return;
    }

    let roomId;
    try {
      roomId = decodeURIComponent(url.pathname.slice('/sync/'.length));
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }
    if (!isValidRoomId(roomId)) {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    const room = await rooms.getRoomState(roomId);
    if (!room) {
      rejectUpgrade(socket, 404, 'Not Found');
      return;
    }
    wss.handleUpgrade(request, socket, head, (webSocket) => {
      rooms.attach(room, webSocket);
    });
  })().catch((error) => {
    console.error('WebSocket upgrade failed:', error.message);
    if (!socket.destroyed) rejectUpgrade(socket, 500, 'Internal Server Error');
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`CodeSync Phase 6 server listening on 0.0.0.0:${port}`);
  console.log(`Persistence: ${database.kind === 'postgresql' ? 'PostgreSQL' : 'local PGlite'} (${process.env.PGLITE_DATA_DIR || './data/codesync-pglite'})`);
  console.log(`Execution: OnlineCompiler.io (${execution.mode} mode; visitor code stays in the hosted sandbox)`);
  if (hasStaticBuild) console.log(`Static frontend: ${distDirectory}`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const socket of wss.clients) socket.close(1001, 'Server shutting down');
  wss.close();
  server.close();
  const watchdog = setTimeout(() => {
    console.error('Shutdown timed out');
    process.exit(1);
  }, 10_000);
  watchdog.unref();
  try {
    await rooms.close();
    clearTimeout(watchdog);
    process.exit(0);
  } catch (error) {
    console.error('Shutdown persistence error:', error);
    clearTimeout(watchdog);
    process.exit(1);
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
