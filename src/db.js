import { createClient } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS readings (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month      TEXT NOT NULL,
    kwh        REAL NOT NULL DEFAULT 0,
    m3         REAL NOT NULL DEFAULT 0,
    note       TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, month)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_readings_user ON readings(user_id)',
];

const now = () => new Date().toISOString();

export async function openDb({ url, authToken } = {}) {
  const target = url ?? process.env.TURSO_DATABASE_URL ?? 'file:data/hesab.db';
  if (target.startsWith('file:')) {
    const path = target.slice('file:'.length);
    if (path && !path.startsWith(':memory:')) mkdirSync(dirname(path), { recursive: true });
  }
  const client = createClient({ url: target, authToken: authToken ?? process.env.TURSO_AUTH_TOKEN });
  for (const statement of SCHEMA) await client.execute(statement);
  return client;
}

async function rows(client, sql, args = []) {
  const result = await client.execute({ sql, args });
  return result.rows.map((row) => ({ ...row }));
}

async function row(client, sql, args = []) {
  const [first] = await rows(client, sql, args);
  return first ?? null;
}

// المستخدمين والجلسات ---------------------------------------------------

export async function createUser(client, { email, passwordHash }) {
  const result = await client.execute({
    sql: 'INSERT INTO users (email, password_hash, created_at) VALUES (?, ?, ?)',
    args: [email.trim().toLowerCase(), passwordHash, now()],
  });
  return Number(result.lastInsertRowid);
}

export const findUserByEmail = (client, email) =>
  row(client, 'SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);

export async function createSession(client, userId, token, ttlDays = 30) {
  const expires = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  await client.execute({
    sql: 'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    args: [token, userId, now(), expires],
  });
  return expires;
}

export const findSessionUser = (client, token) =>
  row(
    client,
    `SELECT users.* FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token = ? AND sessions.expires_at > ?`,
    [token, now()]
  );

export const deleteSession = (client, token) =>
  client.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [token] });

export const deleteExpiredSessions = (client) =>
  client.execute({ sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [now()] });

export async function deleteUser(client, userId) {
  await client.execute({ sql: 'DELETE FROM readings WHERE user_id = ?', args: [userId] });
  await client.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] });
  await client.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [userId] });
}

// الشهور المحفوظة -------------------------------------------------------

export async function saveReading(client, userId, { month, kwh = 0, m3 = 0, note = '' }) {
  await client.execute({
    sql: `INSERT INTO readings (user_id, month, kwh, m3, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, month) DO UPDATE SET
            kwh = excluded.kwh, m3 = excluded.m3, note = excluded.note`,
    args: [userId, month, kwh, m3, note.trim().slice(0, 280), now()],
  });
  return row(client, 'SELECT * FROM readings WHERE user_id = ? AND month = ?', [userId, month]);
}

export const listReadings = (client, userId) =>
  rows(client, 'SELECT * FROM readings WHERE user_id = ? ORDER BY month DESC', [userId]);

export const getReading = (client, userId, id) =>
  row(client, 'SELECT * FROM readings WHERE id = ? AND user_id = ?', [id, userId]);

export async function deleteReading(client, userId, id) {
  const owned = await getReading(client, userId, id);
  if (!owned) return false;
  await client.execute({ sql: 'DELETE FROM readings WHERE id = ?', args: [id] });
  return true;
}

export const countUsers = async (client) => {
  const result = await row(client, 'SELECT COUNT(*) AS total FROM users');
  return Number(result.total);
};
