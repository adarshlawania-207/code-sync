# CodeSync — Phase 6

CodeSync is a real-time collaborative code editor built one phase at a time from the supplied brief. Phase 6 adds final motion polish, responsive validation, and production packaging while retaining Phases 4 and 5's sandboxed execution, chat, and command palette.

## Phase 6 status

- React + Vite, Tailwind CSS, Framer Motion, and CodeMirror 6
- Yjs collaboration with named remote cursors and selections
- Server-generated, hard-to-guess guest room IDs and validated create/join APIs
- PostgreSQL room metadata, CRDT snapshot persistence, and chat-history persistence
- Debounced autosave plus a shutdown flush for restart recovery
- Awareness-based participants, join/leave notices, and typing indicators
- Real room chat over the existing Yjs WebSocket control channel
- Separate shared JavaScript, Python, C, and C++ documents
- Language-specific execution through a hosted sandbox, called only from the Node server
- Real stdout, stderr/compiler errors, exit codes, run time, and total time
- Ctrl+K / Cmd+K command palette with search, arrow-key navigation, Enter, and Escape
- Palette actions for Run, language switching, chat, theme, sharing, download, output, reconnect, and editor focus
- Springing presence avatars, screen/editor transitions, and reduced-motion-aware motion
- Connection status, automatic reconnection, and responsive layouts from 360px
- Production Node entrypoint, static frontend serving, Dockerfile, and deployment notes

The local preview uses **PGlite**, a PostgreSQL-compatible embedded database, with a file-backed data directory. Set `DATABASE_URL` (or the standard `PG*` variables) to use a regular PostgreSQL server through `pg`. Presence and typing are ephemeral; code snapshots and chat messages are saved.

**Phase 6 delivery status:** local polish, mobile checks, and repository packaging are complete. A live deployment is still pending a suitable long-lived Node/WebSocket host and review of the connected Vercel token's permissions/team scope. See [DEPLOYMENT.md](./DEPLOYMENT.md). Visitor code is never evaluated or spawned on the app server.

## Run locally

```bash
npm install
npm run dev
```

This starts Vite on port `5173` and the Express/Yjs server on port `3001`. Open the Vite URL printed in the terminal. The browser uses same-origin `/api` and `/sync` URLs; Vite proxies them to the Node server.

You can also run the processes separately:

```bash
# Terminal 1
npm run server

# Terminal 2
npm run dev:web
```

## Production and containers

Build and start the same Node process for the frontend, APIs, and WebSocket endpoint:

```bash
npm ci
npm run build
npm start
```

The production server listens on `PORT` (default `3001`) and serves `dist/` plus `/api` and `/sync`. A Dockerfile is included for a Node host with WebSocket support. See [DEPLOYMENT.md](./DEPLOYMENT.md) for persistent database/volume requirements and the Vercel limitation.

### Database configuration

Without configuration, the server creates and reuses `./data/codesync-pglite`. To use PostgreSQL instead:

```bash
export DATABASE_URL="postgresql://user:password@localhost:5432/codesync"
npm run dev
```

The server creates the `rooms`, `documents`, and `chat_messages` tables automatically. `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, and `PGDATABASE` are also supported. Useful optional variables are `PORT`, `PGLITE_DATA_DIR`, and `PGPOOL_MAX`.

## Chat and command palette

### Room chat

- Open the collapsible **Room chat** panel and send a message with Enter or the send button.
- Messages are rendered as React text, never as raw HTML. Names and colours are sanitized on the server.
- Chat uses message type `4` on the existing `/sync/:roomId` WebSocket control channel. It does not require a separate HTTP endpoint or a second socket.
- The server validates message length and content, applies per-socket and per-room rate limits, saves each message, and then broadcasts it to the room.
- The latest 100 messages are restored for newly connected guests and after a server restart. Large history payloads are chunked to remain within the WebSocket frame limit.
- Static preview rooms remain socket-free; their chat composer only creates a local preview echo.

### Command palette

Press **Ctrl+K** (or **Cmd+K** on macOS), or use the command icon beside the editor tab. The palette supports:

- typing to filter commands
- **ArrowUp / ArrowDown** to move the active command
- **Enter** to run the active command
- **Escape** to close
- Run code, switch among all four languages, toggle chat, switch theme, copy the room link, download code, toggle/clear output, reconnect, and focus the editor

Panels use short transform/opacity transitions and respect `prefers-reduced-motion`.

## Sandboxed execution configuration

Execution uses [OnlineCompiler.io](https://onlinecompiler.io/docs/run-code), a hosted sandbox with no network access inside each run. The Node server is the only component that calls the provider; the browser calls same-origin `/api/execute`.

- **Preview/default mode:** the provider's guest endpoint is used when `ONLINECOMPILER_API_KEY` is unset. It currently allows 20 guest runs per hour per source address and a 5-second run limit. This quota is shared by the app server's IP, so it is intended for trying the preview, not high-traffic production use.
- **Keyed mode:** set `ONLINECOMPILER_API_KEY` in the server environment (for example, in `.env`). The server then calls `/api/run-code-sync/` with the key in its outbound `Authorization` header. The key is never included in browser code or API responses. A free account/key is required for this mode.
- The verified compiler mappings are JavaScript/Node.js 24, Python 3.14, C/GCC 15, and C++/G++ 15.
- Execution requests are limited to 10 per minute per client by default (`EXECUTION_RATE_LIMIT`), with at most 4 concurrent hosted runs (`EXECUTION_MAX_CONCURRENT`).
- Source is limited to 100 KB. Hosted output is capped at 64 KB per stream and marked as truncated when necessary.

No visitor code is run with `eval`, `exec`, or a local child process. A program failure is returned as a normal execution result; provider authentication, quota, connectivity, and timeout failures are returned as safe API errors.

## Phase 6 API and wire protocol

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server, phase, sync, database, and execution status |
| `POST` | `/api/rooms` | Create a room; optional JSON `name` |
| `GET` | `/api/rooms/:id` | Validate a room and fetch its public metadata |
| `POST` | `/api/rooms/:id/join` | Validate a guest name/colour before entering |
| `POST` | `/api/execute` | Run `{ "language": "Python", "code": "..." }` in the hosted sandbox |
| WebSocket | `/sync/:roomId` | Yjs documents, awareness, presence/save notices, and chat control messages |

Room IDs contain 144 random bits and are URL-safe. Names are length-checked and rendered as plain text by React. Unknown rooms return `404`; malformed input returns `400`.

A successful execution request returns a `result` object containing `status`, `output`, `error`, `exitCode`, `timeSeconds`, `totalSeconds`, `memoryKB`, `truncated`, `provider`, and `mode`. Program errors use `status: "error"` with the actual exit code. Service failures use appropriate HTTP statuses such as `429`, `502`, or `504`.

Chat control payloads have a `type` of `chat`, `chat-history`, or `chat-error`. Chat messages contain an ID, author name/colour, plain text, and an ISO timestamp. The server, rather than the browser, assigns the canonical message ID and timestamp.

## Phase 6 architecture

```text
Browser A (React + CodeMirror 6 + Yjs)       Browser B
                 |                                  |
                 +----------- same origin /sync -----+
                                 |
                                 v
                 Vite WebSocket proxy (development)
                                 |
                                 v
                 Node.js + Express + ws + Yjs protocols
                                 |
                 +---------------+----------------+
                 |                                |
                 v                                v
        Loaded Y.Doc per room          PostgreSQL / PGlite
        ├── codemirror:JavaScript     ├── rooms
        ├── codemirror:Python         ├── documents (Yjs BYTEA snapshot)
        ├── codemirror:C              └── chat_messages
        └── codemirror:C++

Run button
   |
   v
Same-origin POST /api/execute
   |
   v
Node ExecutionService (validation, limits, server-only key)
   |
   v
OnlineCompiler.io hosted sandbox (no network inside the run)
   |
   v
Normalized output, errors, exit code, and timing

Chat composer
   |
   v
Control message type 4 -> server validation/rate limit/save/broadcast
   |
   v
Room chat + saved history

Ctrl+K / Cmd+K
   |
   v
CommandPalette (search, keyboard navigation, accessible dialog)
   |
   v
EditorRoom actions (language, chat, theme, share, download, Run, ...)

Awareness: ephemeral names, colours, cursors, and typing state
Control channel: join/leave, autosave status, and chat messages
```

A room is loaded from its saved CRDT snapshot and chat history before its first socket is attached. Client updates are validated, broadcast through the Yjs sync protocol, and saved after a short debounce. Saves are serialized per room; shutdown flushes pending snapshots and chat writes. The current deployment model is single-node; multiple replicas would need shared pub/sub for live rooms.

### Limits

- API JSON bodies for rooms: 16 KB; API requests: 300 per minute per client by default
- Execution JSON bodies: 128 KB; source: 100 KB; execution requests: 10 per minute per client by default
- WebSocket frames: 256 KB; 600 messages per socket per 10 seconds
- Chat text: 1–1,000 characters; 10 messages per socket and 60 per room per 10 seconds
- Restored chat history: latest 100 messages, chunked for frame-size safety
- Saved CRDT snapshot: 2 MB
- Each language document: 200,000 characters; oversized collaborative updates are rejected before applying

## Test Phase 6

```bash
npm run build
```

For chat, palette, execution, and collaboration tests:

1. Create a room and enter the editor. Open a second browser profile and join with another name.
2. Send a message from each guest. Confirm both panels show the same plain text, author, colour, and timestamp; markup-like text must remain text.
3. Open a third guest or restart the API server. Confirm the saved chat history is restored without duplicates.
4. Try empty and over-1,000-character chat messages through a raw WebSocket client. Confirm validation errors and the chat rate limit without a socket disconnect.
5. Press **Ctrl+K** / **Cmd+K**. Filter for a language, use **ArrowDown**, press **Enter**, and confirm the workspace changes. Test **Escape**, theme switching, chat toggling, sharing, and download.
6. Select each of JavaScript, Python, C, and C++. Replace the starter code with a small `Hello` program and choose **Run**.
7. Confirm the output panel shows actual output, `Exit code 0`, and run/total timing. Run a program that writes to stderr or exits non-zero and confirm the error text and nonzero exit code.
8. Check `GET /api/health`; it should report `phase: 6` and the current execution mode.
9. Repeat simultaneous-edit, presence, typing, reconnect, persistence, animation/reduced-motion, and responsive checks from 360px upward to ensure Phase 6 did not regress earlier phases.
10. Run `npm start` after building and verify the production UI, `/api/health`, and WebSocket connection on the same origin. See `DEPLOYMENT.md` before choosing a host.

Useful static preview URLs:

- `/` — landing page
- `/?state=not-found` — room-not-found state
- `/?state=offline` — connection-lost state in the editor
- `/?state=execution-error` — execution-failed output state

## How Yjs resolves concurrent edits

Yjs represents edits as CRDT operations rather than replacing the whole document with a last-write-wins value. Each client applies the shared updates, and `y-codemirror.next` translates those updates into CodeMirror transactions. Simultaneous inserts and deletes therefore converge to the same document state. Awareness carries ephemeral cursor positions, selections, names, colours, and typing state separately from the saved document text. Chat uses a separate validated control channel so chat text cannot corrupt the Yjs document stream.

## Execution provider references

- [OnlineCompiler.io run-code API](https://onlinecompiler.io/docs/run-code)
- [OnlineCompiler.io compiler catalogue](https://api.onlinecompiler.io/api/compilers/)
- [OnlineCompiler.io limits](https://onlinecompiler.io/docs/limits)
