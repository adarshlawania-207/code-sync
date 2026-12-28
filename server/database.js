import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS documents (
    room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    state BYTEA NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    author_colour TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_messages_room_created
    ON chat_messages (room_id, created_at, id)`,
];

function isoDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function bytes(value) {
  if (value == null) return null;
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function roomFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    createdAt: isoDate(row.created_at),
  };
}

function chatMessageFromRow(row) {
  return {
    id: row.id,
    roomId: row.room_id,
    name: row.author_name,
    colour: row.author_colour,
    text: row.text,
    at: isoDate(row.created_at),
  };
}

/**
 * A small common interface for PostgreSQL and the local PGlite fallback.
 * PGlite uses the same SQL and parameter style; explicit insert column lists
 * are intentional because its prepared-statement parser handles them more
 * reliably than omitted-column inserts.
 */
class Database {
  constructor(kind, client) {
    this.kind = kind;
    this.client = client;
  }

  async init() {
    for (const statement of schemaStatements) {
      await this.client.query(statement);
    }
  }

  async createRoom(id, name) {
    await this.client.query(
      'INSERT INTO rooms (id, name, created_at) VALUES ($1, $2, NOW())',
      [id, name],
    );
  }

  async getRoom(id) {
    const result = await this.client.query(
      'SELECT id, name, created_at FROM rooms WHERE id = $1',
      [id],
    );
    return roomFromRow(result.rows[0]);
  }

  async getDocument(id) {
    const result = await this.client.query(
      'SELECT room_id, state, revision, updated_at FROM documents WHERE room_id = $1',
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      roomId: row.room_id,
      state: bytes(row.state),
      revision: Number(row.revision || 0),
      updatedAt: isoDate(row.updated_at),
    };
  }

  async saveDocument(id, state, revision) {
    const stateBytes = Buffer.from(state);
    await this.client.query(
      `INSERT INTO documents (room_id, state, revision, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (room_id) DO UPDATE
       SET state = $2, revision = $3, updated_at = NOW()`,
      [id, stateBytes, revision],
    );
  }

  async getChatMessages(id) {
    // Fetch the newest page first, then reverse it for chronological display.
    // Keeping the SQL simple also works with PGlite's prepared-statement parser.
    const result = await this.client.query(
      `SELECT id, room_id, author_name, author_colour, text, created_at
       FROM chat_messages
       WHERE room_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 100`,
      [id],
    );
    return result.rows.reverse().map(chatMessageFromRow);
  }

  async saveChatMessage(message) {
    await this.client.query(
      `INSERT INTO chat_messages
        (id, room_id, author_name, author_colour, text, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [message.id, message.roomId, message.name, message.colour, message.text, message.at],
    );
  }

  async close() {
    if (this.kind === 'postgresql') await this.client.end();
    else await this.client.close();
  }
}

export async function createDatabase() {
  const hasPgEnvironment = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']
    .some((key) => Boolean(process.env[key]));

  if (process.env.DATABASE_URL || hasPgEnvironment) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PGPOOL_MAX || 5),
    });
    const database = new Database('postgresql', pool);
    try {
      await database.init();
      return database;
    } catch (error) {
      await pool.end().catch(() => {});
      throw error;
    }
  }

  // PGlite is deliberately opt-out via DATABASE_URL in production. A file-backed
  // directory makes local restart recovery meaningful instead of an in-memory demo.
  const dataDir = path.resolve(process.env.PGLITE_DATA_DIR || './data/codesync-pglite');
  await fs.mkdir(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const database = new Database('pglite', client);
  try {
    await database.init();
    return database;
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
}
