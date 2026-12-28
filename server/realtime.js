import { randomBytes } from 'node:crypto';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { starterCode } from '../shared/documents.js';
import { CHAT_HISTORY_LIMIT, CHAT_MAX_CHARACTERS, MESSAGE_CONTROL } from '../shared/protocol.js';

export { MESSAGE_CONTROL };
export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;
// y-websocket reserves 0, 1, 2, and 3. Type 4 is a small JSON control channel
// for presence, chat and autosave notices; document data always uses Yjs.
export const MAX_WEBSOCKET_MESSAGE_BYTES = 256 * 1024;
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_CHARACTERS = 200000;
export const MAX_WEBSOCKET_MESSAGES_PER_10_SECONDS = 600;
export const MAX_CHAT_MESSAGES_PER_10_SECONDS = 10;
export const MAX_ROOM_CHAT_MESSAGES_PER_10_SECONDS = 60;
const SAVE_DEBOUNCE_MS = 250;
const COLOUR_PATTERN = /^#[0-9a-f]{6}$/i;

export function isValidRoomId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{6,80}$/.test(value);
}

export function cleanName(value, fallback = 'Guest', maximum = 40) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maximum);
  return cleaned || fallback;
}

export function cleanColour(value) {
  return typeof value === 'string' && COLOUR_PATTERN.test(value) ? value : '#7C5CFF';
}

export function cleanChatText(value) {
  if (typeof value !== 'string') return '';
  const normalized = value
    .replace(/\r\n?/g, '\n')
    // Keep newlines and tabs, but remove other control characters.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  if (!normalized || Array.from(normalized).length > CHAT_MAX_CHARACTERS) return '';
  return normalized;
}

function colourWithAlpha(colour) {
  return `${colour}33`;
}

function userFromState(state) {
  if (!state?.user || typeof state.user !== 'object') return null;
  const name = cleanName(state.user.name, '', 40);
  if (!name) return null;
  const colour = cleanColour(state.user.color);
  return { name, colour };
}

function sanitizeAwarenessUpdate(update) {
  return awarenessProtocol.modifyAwarenessUpdate(update, (state) => {
    if (state == null) return null;
    const next = { ...state };
    const user = userFromState(state);
    if (user) {
      next.user = {
        name: user.name,
        color: user.colour,
        colorLight: colourWithAlpha(user.colour),
      };
    } else {
      delete next.user;
    }
    next.typing = state.typing === true;
    return next;
  });
}

function awarenessEntries(update) {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    const id = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const state = JSON.parse(decoding.readVarString(decoder));
    entries.push({ id, clock, state });
  }
  return entries;
}

function ownAwarenessId(update) {
  const entry = awarenessEntries(update).find((item) => item.state?.user?.name);
  return entry?.id ?? null;
}

function filterAwarenessUpdate(update, allowedId) {
  const entries = awarenessEntries(update).filter((item) => item.id === allowedId);
  if (!entries.length) return null;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, entries.length);
  entries.forEach(({ id, clock, state }) => {
    encoding.writeVarUint(encoder, id);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  });
  return encoding.toUint8Array(encoder);
}

function send(socket, data) {
  if (!socket || socket.readyState !== 1) return;
  try {
    socket.send(data, { binary: true });
  } catch {
    socket.close(1011, 'Send failed');
  }
}

function broadcast(room, data, except = null) {
  for (const socket of room.clients.keys()) {
    if (socket !== except) send(socket, data);
  }
}

function controlMessage(payload) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_CONTROL);
  encoding.writeVarString(encoder, JSON.stringify(payload));
  return encoding.toUint8Array(encoder);
}

function syncMessage(update) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

function awarenessMessage(room, clientIds) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(room.awareness, clientIds),
  );
  return encoding.toUint8Array(encoder);
}

function syncStepOne(room) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, room.doc);
  return encoding.toUint8Array(encoder);
}

function initialiseStarterDocuments(doc) {
  Object.entries(starterCode).forEach(([language, code]) => {
    const text = doc.getText(`codemirror:${language}`);
    if (text.length === 0) text.insert(0, code);
  });
}

function documentTooLarge(doc) {
  return Object.keys(starterCode).some(
    (language) => doc.getText(`codemirror:${language}`).length > MAX_DOCUMENT_CHARACTERS,
  );
}

/**
 * Owns loaded Y.Docs and their sockets. A room is loaded from PostgreSQL before
 * its first socket is attached, avoiding the initial-sync race in the simple
 * y-websocket persistence example.
 */
export class RoomManager {
  constructor(database) {
    this.database = database;
    this.rooms = new Map();
    this.loading = new Map();
  }

  async createRoom(name) {
    // 18 random bytes gives 144 bits of entropy; base64url is safe in a URL.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = randomBytes(18).toString('base64url');
      try {
        await this.database.createRoom(id, name);
      } catch (error) {
        if (error?.code === '23505') continue;
        throw error;
      }
      // Create the initial CRDT snapshot before reporting the room as ready.
      await this.getRoomState(id);
      return this.database.getRoom(id);
    }
    throw new Error('Could not allocate a room ID. Please try again.');
  }

  async getRoomState(id) {
    if (this.rooms.has(id)) return this.rooms.get(id);
    if (this.loading.has(id)) return this.loading.get(id);
    const loading = this.loadRoom(id).finally(() => this.loading.delete(id));
    this.loading.set(id, loading);
    return loading;
  }

  async loadRoom(id) {
    const metadata = await this.database.getRoom(id);
    if (!metadata) return null;

    const doc = new Y.Doc();
    const stored = await this.database.getDocument(id);
    const chatMessages = this.database.getChatMessages
      ? await this.database.getChatMessages(id)
      : [];
    if (stored?.state?.length) {
      Y.applyUpdate(doc, stored.state, 'persistence');
    } else {
      initialiseStarterDocuments(doc);
    }
    if (documentTooLarge(doc)) {
      doc.destroy();
      throw new Error(`Room ${id} exceeds the document size limit`);
    }

    const room = {
      ...metadata,
      doc,
      awareness: new awarenessProtocol.Awareness(doc),
      clients: new Map(),
      presence: new Map(),
      chatMessages,
      chatMessageTimes: [],
      chatWrite: Promise.resolve(),
      revision: stored?.revision || 0,
      dirty: false,
      saving: false,
      saveAgain: false,
      saveTimer: null,
      savePromise: null,
      closed: false,
    };
    room.awareness.setLocalState(null);
    doc.on('update', (update, origin) => this.handleDocumentUpdate(room, update, origin));
    room.awareness.on('update', (changes, origin) => this.handleAwarenessUpdate(room, changes, origin));
    this.rooms.set(id, room);

    if (!stored?.state?.length) {
      try {
        await this.persistRoom(room);
      } catch (error) {
        this.rooms.delete(id);
        room.awareness.destroy();
        doc.destroy();
        throw error;
      }
    }
    return room;
  }

  chatHistoryBatches(room) {
    const messages = (room.chatMessages || []).slice(-CHAT_HISTORY_LIMIT);
    if (!messages.length) return [[]];
    const batches = [];
    let batch = [];
    for (const message of messages) {
      const candidate = [...batch, message];
      const payload = { type: 'chat-history', messages: candidate };
      if (batch.length && controlMessage(payload).byteLength > MAX_WEBSOCKET_MESSAGE_BYTES) {
        batches.push(batch);
        batch = [message];
      } else {
        batch = candidate;
      }
    }
    if (batch.length) batches.push(batch);
    return batches;
  }

  attach(room, socket) {
    const controlledIds = new Set();
    socket.controlledIds = controlledIds;
    socket.awarenessClientId = null;
    socket.user = null;
    socket.messageTimes = [];
    socket.chatMessageTimes = [];
    room.clients.set(socket, controlledIds);

    socket.on('message', (data) => {
      try {
        this.handleMessage(room, socket, data);
      } catch (error) {
        console.error(`Invalid message for room ${room.id}:`, error.message);
        socket.close(1002, 'Invalid sync message');
      }
    });
    socket.on('close', () => this.detach(room, socket));
    socket.on('error', () => {
      // The close event performs awareness cleanup and persistence scheduling.
    });

    send(socket, syncStepOne(room));
    const awarenessStates = Array.from(room.awareness.getStates().keys());
    if (awarenessStates.length) send(socket, awarenessMessage(room, awarenessStates));
    this.sendSaveStatus(socket, room);
    // History is sent only to the newly attached socket, never broadcast to
    // existing clients. Chunk large histories to stay within the frame limit;
    // the client de-duplicates each batch with live messages.
    for (const batch of this.chatHistoryBatches(room)) {
      send(socket, controlMessage({ type: 'chat-history', messages: batch }));
    }
  }

  detach(room, socket) {
    room.clients.delete(socket);
    // Clients may relay other users' awareness states. Only the ID first
    // claimed by this socket is owned by it and may be removed on disconnect.
    if (socket.awarenessClientId != null) {
      awarenessProtocol.removeAwarenessStates(room.awareness, [socket.awarenessClientId], socket);
    }
    // Keep the loaded doc briefly so a reconnect does not need another database
    // read. The debounced snapshot is already the source of restart recovery.
    if (room.clients.size === 0) this.scheduleSave(room, 0);
  }

  handleMessage(room, socket, data) {
    const now = Date.now();
    const recentMessages = (socket.messageTimes || []).filter((time) => now - time < 10_000);
    if (recentMessages.length >= MAX_WEBSOCKET_MESSAGES_PER_10_SECONDS) {
      socket.close(1008, 'Too many messages');
      return;
    }
    recentMessages.push(now);
    socket.messageTimes = recentMessages;

    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.byteLength > MAX_WEBSOCKET_MESSAGE_BYTES) {
      socket.close(1009, 'Message too large');
      return;
    }
    const decoder = decoding.createDecoder(bytes);
    const messageType = decoding.readVarUint(decoder);

    if (messageType === MESSAGE_SYNC) {
      // Inspect update-bearing sync messages on a temporary doc before applying
      // them to the shared doc. This makes the character ceiling a hard limit,
      // rather than merely a persistence warning after an edit has arrived.
      const preview = decoding.createDecoder(bytes);
      decoding.readVarUint(preview); // outer sync message type
      const syncMessageType = decoding.readVarUint(preview);
      if (syncMessageType === syncProtocol.messageYjsSyncStep2 || syncMessageType === syncProtocol.messageYjsUpdate) {
        const update = decoding.readVarUint8Array(preview);
        if (!this.canApplyUpdate(room, update, socket)) return;
      }

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, room.doc, socket);
      if (encoding.length(encoder) > 1) send(socket, encoding.toUint8Array(encoder));
      return;
    }

    if (messageType === MESSAGE_AWARENESS) {
      const update = decoding.readVarUint8Array(decoder);
      if (socket.awarenessClientId == null) {
        socket.awarenessClientId = ownAwarenessId(update);
      }
      // A provider also rebroadcasts awareness states it received from other
      // clients. Filter those relayed entries out at ingress; otherwise a
      // disconnect could remove another user's presence.
      const ownUpdate = filterAwarenessUpdate(update, socket.awarenessClientId);
      if (!ownUpdate) return;
      const safeUpdate = sanitizeAwarenessUpdate(ownUpdate);
      awarenessProtocol.applyAwarenessUpdate(room.awareness, safeUpdate, socket);
      socket.user = userFromState(room.awareness.states.get(socket.awarenessClientId));
      return;
    }

    if (messageType === MESSAGE_CONTROL) {
      let payload;
      try {
        payload = JSON.parse(decoding.readVarString(decoder));
      } catch {
        return;
      }
      if (payload?.type === 'chat') {
        void this.handleChatMessage(room, socket, payload).catch((error) => {
          console.error(`Could not process chat for room ${room.id}:`, error.message);
          send(socket, controlMessage({
            type: 'chat-error',
            message: 'The message could not be sent. Please try again.',
          }));
        });
      }
      return;
    }

    // Unknown message types are ignored rather than being allowed to corrupt
    // the Yjs stream.
  }

  async handleChatMessage(room, socket, payload) {
    const text = cleanChatText(payload.text);
    if (!text) {
      send(socket, controlMessage({
        type: 'chat-error',
        message: `Chat messages must contain 1–${CHAT_MAX_CHARACTERS} characters.`,
      }));
      return;
    }

    const now = Date.now();
    const socketRecent = (socket.chatMessageTimes || []).filter((time) => now - time < 10_000);
    if (socketRecent.length >= MAX_CHAT_MESSAGES_PER_10_SECONDS) {
      send(socket, controlMessage({
        type: 'chat-error',
        message: 'You are sending messages too quickly. Please wait a moment.',
      }));
      return;
    }
    socket.chatMessageTimes = [...socketRecent, now];

    const roomRecent = (room.chatMessageTimes || []).filter((time) => now - time < 10_000);
    if (roomRecent.length >= MAX_ROOM_CHAT_MESSAGES_PER_10_SECONDS) {
      send(socket, controlMessage({
        type: 'chat-error',
        message: 'The room chat is busy. Please try again shortly.',
      }));
      return;
    }
    room.chatMessageTimes = [...roomRecent, now];

    const awarenessUser = socket.user || userFromState(room.awareness.states.get(socket.awarenessClientId));
    const suppliedName = cleanName(payload.name, '', 40);
    const author = awarenessUser || (suppliedName
      ? { name: suppliedName, colour: cleanColour(payload.colour) }
      : { name: 'Guest', colour: '#7C5CFF' });
    const message = {
      id: randomBytes(16).toString('hex'),
      roomId: room.id,
      name: author.name,
      colour: author.colour,
      text,
      at: new Date().toISOString(),
    };

    // Serialize writes per room so PGlite/PostgreSQL and live broadcasts retain
    // the same order even when two guests send at nearly the same time.
    const write = async () => {
      if (room.closed) return;
      try {
        await this.database.saveChatMessage(message);
        room.chatMessages = [...(room.chatMessages || []), message].slice(-CHAT_HISTORY_LIMIT);
        broadcast(room, controlMessage({ type: 'chat', ...message }));
      } catch (error) {
        console.error(`Could not save chat for room ${room.id}:`, error.message);
        send(socket, controlMessage({
          type: 'chat-error',
          message: 'The message could not be saved. Please try again.',
        }));
      }
    };
    room.chatWrite = (room.chatWrite || Promise.resolve()).then(write, write);
    return room.chatWrite;
  }

  canApplyUpdate(room, update, socket) {
    const candidate = new Y.Doc();
    try {
      Y.applyUpdate(candidate, Y.encodeStateAsUpdate(room.doc), 'validation');
      Y.applyUpdate(candidate, update, 'validation');
      if (documentTooLarge(candidate)) {
        socket.close(1009, 'Document size limit exceeded');
        return false;
      }
      return true;
    } catch {
      socket.close(1002, 'Invalid document update');
      return false;
    } finally {
      candidate.destroy();
    }
  }

  handleDocumentUpdate(room, update, origin) {
    if (room.closed || origin === 'persistence') return;
    // Every client update has passed canApplyUpdate before it reaches this
    // handler, so the shared document cannot cross the character ceiling.
    broadcast(room, syncMessage(update), origin);
    this.scheduleSave(room);
  }

  handleAwarenessUpdate(room, changes, origin) {
    if (room.closed) return;
    const changedIds = [...changes.added, ...changes.updated, ...changes.removed];
    if (changedIds.length) {
      broadcast(room, awarenessMessage(room, changedIds), origin);
    }

    const events = [];
    const consider = (id) => {
      const state = room.awareness.states.get(id);
      const user = userFromState(state);
      const previous = room.presence.get(id);
      if (user && !previous) {
        room.presence.set(id, user);
        events.push({ type: 'presence', event: 'joined', clientId: id, ...user, at: new Date().toISOString() });
      } else if (!user && previous) {
        room.presence.delete(id);
        events.push({ type: 'presence', event: 'left', clientId: id, ...previous, at: new Date().toISOString() });
      } else if (user && previous) {
        room.presence.set(id, user);
      }
    };
    changes.added.forEach(consider);
    changes.updated.forEach(consider);
    changes.removed.forEach(consider);

    events.forEach((event) => {
      // The joining socket already knows it joined; everyone else gets a notice.
      broadcast(room, controlMessage(event), event.event === 'joined' ? origin : null);
    });
  }

  scheduleSave(room, delay = SAVE_DEBOUNCE_MS) {
    if (room.closed) return;
    room.dirty = true;
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      void this.persistRoom(room);
    }, delay);
    if (room.saving) room.saveAgain = true;
  }

  async persistRoom(room) {
    if (room.closed) return false;
    if (room.saving) {
      room.saveAgain = true;
      return room.savePromise;
    }
    room.saving = true;
    room.savePromise = (async () => {
      const state = Y.encodeStateAsUpdate(room.doc);
      if (state.byteLength > MAX_SNAPSHOT_BYTES) {
        throw new Error('Document snapshot exceeds the 2 MB persistence limit');
      }
      const revision = room.revision + 1;
      await this.database.saveDocument(room.id, state, revision);
      room.revision = revision;
      room.dirty = false;
      const payload = { type: 'save', status: 'saved', revision, at: new Date().toISOString() };
      broadcast(room, controlMessage(payload));
      return true;
    })().catch((error) => {
      console.error(`Could not save room ${room.id}:`, error.message);
      broadcast(room, controlMessage({ type: 'save', status: 'error', at: new Date().toISOString() }));
      return false;
    }).finally(() => {
      room.saving = false;
      if (room.dirty || room.saveAgain) {
        room.saveAgain = false;
        this.scheduleSave(room, 0);
      }
    });
    return room.savePromise;
  }

  sendSaveStatus(socket, room) {
    send(socket, controlMessage({
      type: 'save',
      status: room.revision > 0 ? 'saved' : 'saving',
      revision: room.revision,
      at: new Date().toISOString(),
    }));
  }

  async flush() {
    const rooms = Array.from(this.rooms.values());
    for (const room of rooms) {
      // Chat writes and document snapshots are both part of shutdown recovery.
      if (room.chatWrite) await room.chatWrite;
      if (room.saveTimer) {
        clearTimeout(room.saveTimer);
        room.saveTimer = null;
      }
      room.dirty = true;
      // If a write is already running, its finally block queues another one.
      // Await twice so shutdown does not leave that queued write behind.
      await this.persistRoom(room);
      if (room.saving || room.dirty || room.saveAgain) await this.persistRoom(room);
    }
  }

  async close() {
    await this.flush();
    for (const room of this.rooms.values()) {
      room.closed = true;
      if (room.saveTimer) clearTimeout(room.saveTimer);
      room.awareness.destroy();
      room.doc.destroy();
    }
    this.rooms.clear();
    await this.database.close();
  }
}
