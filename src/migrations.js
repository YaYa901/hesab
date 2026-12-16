// ترحيلات قاعدة البيانات: كل تعديل على الشكل بيتسجل بمعرّف وبيتطبق مرة واحدة،
// واللي اتطبق بيتسجل في جدول schema_migrations. أي تعديل جديد بيتضاف في الآخر.

export const MIGRATIONS = [
  {
    id: '001-core',
    statements: [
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
    ],
  },
];

export async function migrate(client, { log = () => {} } = {}) {
  await client.execute(
    'CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
  );
  const done = await client.execute('SELECT id FROM schema_migrations');
  const applied = new Set(done.rows.map((row) => row.id));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    await client.batch(
      [
        ...migration.statements.map((sql) => ({ sql, args: [] })),
        {
          sql: 'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
          args: [migration.id, new Date().toISOString()],
        },
      ],
      'write'
    );
    log(`applied migration ${migration.id}`);
  }
}

export async function appliedMigrations(client) {
  const result = await client.execute('SELECT id, applied_at FROM schema_migrations ORDER BY id');
  return result.rows;
}
