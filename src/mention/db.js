const SCHEMA = `
  CREATE TABLE IF NOT EXISTS mention_strikes (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    count INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
`;

export function attachMentions(db) {
  db.exec(SCHEMA);
  const get = db.prepare("SELECT * FROM mention_strikes WHERE guild_id = ? AND user_id = ?");
  const save = db.prepare(`INSERT INTO mention_strikes (guild_id, user_id, count, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET count = excluded.count, updated_at = excluded.updated_at`);
  return {
    mentionStrike(guildId, userId) {
      const row = get.get(guildId, userId);
      if (!row) return null;
      return { guildId: row.guild_id, userId: row.user_id, count: Number(row.count), updatedAt: Number(row.updated_at) };
    },
    saveMentionStrike(row) {
      save.run(row.guildId, row.userId, row.count, row.updatedAt);
    },
  };
}
