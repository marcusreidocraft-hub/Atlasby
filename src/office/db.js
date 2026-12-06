const SCHEMA = `
  CREATE TABLE IF NOT EXISTS office_locks (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    previous_json TEXT NOT NULL,
    PRIMARY KEY (guild_id, channel_id, role_id)
  );
`;

function mapLock(row) {
  if (!row) return null;
  return {
    guildId: row.guild_id,
    channelId: row.channel_id,
    roleId: row.role_id,
    previous: JSON.parse(row.previous_json),
  };
}

export function attachOffice(db) {
  db.exec(SCHEMA);
  const list = db.prepare("SELECT * FROM office_locks WHERE guild_id = ?");
  const one = db.prepare("SELECT * FROM office_locks WHERE guild_id = ? AND channel_id = ? AND role_id = ?");
  const save = db.prepare(`INSERT INTO office_locks (guild_id, channel_id, role_id, previous_json)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, channel_id, role_id) DO NOTHING`);
  const remove = db.prepare("DELETE FROM office_locks WHERE guild_id = ? AND channel_id = ? AND role_id = ?");
  return {
    officeLocks(guildId) {
      return list.all(guildId).map(mapLock);
    },
    officeLock(guildId, channelId, roleId) {
      return mapLock(one.get(guildId, channelId, roleId));
    },
    saveOfficeLock(row) {
      save.run(row.guildId, row.channelId, row.roleId, JSON.stringify(row.previous));
    },
    deleteOfficeLock(guildId, channelId, roleId) {
      remove.run(guildId, channelId, roleId);
    },
  };
}
