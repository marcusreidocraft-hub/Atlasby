const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pin_sessions (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    pin_hash TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`;

function mapSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    clientId: row.client_id,
    pinHash: row.pin_hash,
    attempts: Number(row.attempts),
    expiresAt: Number(row.expires_at),
    status: row.status,
    createdAt: Number(row.created_at),
  };
}

export function attachPins(db) {
  db.exec(SCHEMA);
  const get = db.prepare("SELECT * FROM pin_sessions WHERE id = ?");
  const latest = db.prepare("SELECT * FROM pin_sessions WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1");
  const open = db.prepare("SELECT * FROM pin_sessions WHERE guild_id = ? AND user_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 1");
  const insert = db.prepare(`INSERT INTO pin_sessions (
    id, guild_id, user_id, client_id, pin_hash, attempts, expires_at, status, created_at
  ) VALUES (?, ?, ?, ?, NULL, 0, ?, 'open', ?)`);
  const bump = db.prepare(`UPDATE pin_sessions
    SET attempts = attempts + 1, pin_hash = COALESCE(?, pin_hash)
    WHERE id = ? AND status = 'open' AND expires_at > ? AND attempts < ?`);
  const finish = db.prepare("UPDATE pin_sessions SET status = ? WHERE id = ? AND status = 'open'");
  const listClient = db.prepare("SELECT * FROM pin_sessions WHERE guild_id = ? AND client_id = ?");
  const removeClient = db.prepare("DELETE FROM pin_sessions WHERE guild_id = ? AND client_id = ?");
  const removeGuild = db.prepare("DELETE FROM pin_sessions WHERE guild_id = ?");
  return {
    getPinSession(id) {
      return mapSession(get.get(id));
    },
    latestPinSession(guildId, userId) {
      return mapSession(latest.get(guildId, userId));
    },
    openPinSession(guildId, userId) {
      return mapSession(open.get(guildId, userId));
    },
    insertPinSession(row) {
      insert.run(row.id, row.guildId, row.userId, row.clientId, row.expiresAt, row.createdAt);
    },
    bumpPinAttempt(id, hash, now, max) {
      return bump.run(hash, id, now, max).changes === 1;
    },
    finishPinSession(id, status) {
      return finish.run(status, id).changes === 1;
    },
    pinSessionsForClient(guildId, clientId) {
      return listClient.all(guildId, clientId).map(mapSession);
    },
    deletePinSessions(guildId, clientId) {
      return removeClient.run(guildId, clientId).changes;
    },
    deletePinSessionsByGuild(guildId) {
      return removeGuild.run(guildId).changes;
    },
  };
}
