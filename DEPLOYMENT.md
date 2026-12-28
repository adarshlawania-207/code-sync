# CodeSync deployment notes

## Full-stack runtime requirement

CodeSync is not a static-only app. It needs one long-lived Node.js process for:

- Express room and execution APIs
- the Yjs WebSocket endpoint at `/sync/:roomId`
- the built React app in `dist/`

Use a Node host with WebSocket support. For production data, configure a managed PostgreSQL database with `DATABASE_URL`, or mount a persistent volume for the default PGlite directory (`./data/codesync-pglite`). Do not rely on an ephemeral container filesystem for room or chat recovery.

Set `ONLINECOMPILER_API_KEY` in the server environment for keyed sandboxed execution. Keep it server-side; never put it in a `VITE_*` variable. `PORT` defaults to `3001`.

## Production build on a Node host

```bash
npm ci
npm run build
npm start
```

Open the host's port `3001`. The Express process serves `dist/`, `/api`, and `/sync` from the same origin, so no separate frontend proxy is required.

## Container

```bash
docker build -t codesync .
docker run --rm \
  -p 3001:3001 \
  -v codesync-data:/app/data \
  -e ONLINECOMPILER_API_KEY="your-server-key" \
  codesync
```

For a managed PostgreSQL deployment, omit the PGlite volume and provide `DATABASE_URL` instead. The container's default PGlite data directory is `/app/data/codesync-pglite` when no database URL is supplied.

## Vercel note

Vercel static hosting is not a drop-in target for this full-stack application: a static `dist/` deployment cannot provide the required long-lived Yjs WebSocket server or persistent PGlite storage. Do not deploy only the frontend files and leave `/api` or `/sync` pointing at a non-existent service.

A Vercel frontend would need a separately hosted Node/WebSocket backend and an explicitly designed same-origin proxy or backend URL configuration first. The connected Vercel token must also have project-list/deployment permissions and an appropriate team scope before any deployment write is attempted.

## Final checklist

- [ ] Build passes with `npm run build`.
- [ ] `npm start` serves the production UI and health endpoint.
- [ ] PostgreSQL or a persistent PGlite volume is configured.
- [ ] A server-side execution key is configured if guest quota is insufficient.
- [ ] Two browsers can edit, chat, reconnect, and recover a room.
- [ ] The host supports WebSocket upgrades and HTTPS/WSS.
