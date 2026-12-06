import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { attachStore } from "../loja/db.js";
import { attachTickets } from "../tickets/db.js";
import { attachAnnouncements } from "../announce/db.js";
import { attachInvites } from "../invites/db.js";
import { attachResellers } from "../reseller/db.js";
import { attachMentions } from "../mention/db.js";
import { attachPins } from "../pin/db.js";
import { attachOffice } from "../office/db.js";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    client_name TEXT NOT NULL,
    machine_name TEXT NOT NULL,
    gpu TEXT NOT NULL,
    vcpus INTEGER NOT NULL,
    ram TEXT NOT NULL,
    public_ip TEXT,
    rdp_user TEXT,
    rdp_password_cipher TEXT,
    pin_cipher TEXT,
    pin_hash TEXT,
    plan_type TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    infra_id TEXT,
    power_status TEXT NOT NULL DEFAULT 'desconhecida',
    last_query_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (guild_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS action_logs (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_user_id TEXT,
    machine_name TEXT,
    detail TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    support_url TEXT,
    log_channel_id TEXT,
    alert_channel_id TEXT,
    monitor_channel_id TEXT,
    monitor_enabled INTEGER NOT NULL DEFAULT 0,
    emoji_json TEXT,
    support_role_id TEXT,
    ticket_category_id TEXT,
    ticket_json TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS confirmations (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    action TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS monitor_cards (
    guild_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, client_id)
  );
  CREATE TABLE IF NOT EXISTS panels (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, channel_id, message_id)
  );
`;

function mapClient(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    clientName: row.client_name,
    machineName: row.machine_name,
    gpu: row.gpu,
    vcpus: row.vcpus,
    ram: row.ram,
    publicIp: row.public_ip,
    rdpUser: row.rdp_user,
    rdpPasswordCipher: row.rdp_password_cipher,
    pinCipher: row.pin_cipher,
    pinHash: row.pin_hash ?? null,
    planType: row.plan_type,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    infraId: row.infra_id,
    powerStatus: row.power_status,
    lastQueryAt: row.last_query_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(path.resolve(dataDir), "atlas.sqlite");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  for (const [column, definition] of [["support_role_id", "TEXT"], ["ticket_category_id", "TEXT"], ["ticket_json", "TEXT"], ["alert_channel_id", "TEXT"], ["monitor_channel_id", "TEXT"], ["monitor_enabled", "INTEGER NOT NULL DEFAULT 0"]]) {
    const columns = db.prepare("PRAGMA table_info(guild_settings)").all();
    if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE guild_settings ADD COLUMN ${column} ${definition}`);
  }
  const clientColumns = db.prepare("PRAGMA table_info(clients)").all();
  if (!clientColumns.some((item) => item.name === "pin_hash")) db.exec("ALTER TABLE clients ADD COLUMN pin_hash TEXT");

  const statements = {
    byOwner: db.prepare("SELECT * FROM clients WHERE guild_id = ? AND user_id = ?"),
    byId: db.prepare("SELECT * FROM clients WHERE guild_id = ? AND id = ?"),
    byInfra: db.prepare("SELECT * FROM clients WHERE guild_id = ? AND infra_id IS NOT NULL AND lower(infra_id) = lower(?)"),
    clientsByGuild: db.prepare("SELECT * FROM clients WHERE guild_id = ?"),
    allClients: db.prepare("SELECT * FROM clients"),
    setInfra: db.prepare("UPDATE clients SET infra_id = ?, updated_at = ? WHERE guild_id = ? AND id = ?"),
    setPublicIp: db.prepare("UPDATE clients SET public_ip = ?, updated_at = ? WHERE guild_id = ? AND id = ?"),
    infraLinks: db.prepare("SELECT user_id, client_name, infra_id FROM clients WHERE guild_id = ? AND infra_id IS NOT NULL AND infra_id != ''"),
    insert: db.prepare(`INSERT INTO clients (
      id, guild_id, user_id, client_name, machine_name, gpu, vcpus, ram, public_ip, rdp_user,
      rdp_password_cipher, pin_cipher, plan_type, started_at, expires_at, infra_id, power_status,
      last_query_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`UPDATE clients SET
      client_name = ?, machine_name = ?, gpu = ?, vcpus = ?, ram = ?, public_ip = ?, rdp_user = ?,
      rdp_password_cipher = ?, pin_cipher = ?, plan_type = ?, started_at = ?, expires_at = ?, infra_id = ?,
      updated_at = ?
      WHERE guild_id = ? AND id = ?`),
    power: db.prepare("UPDATE clients SET power_status = ?, last_query_at = ?, updated_at = ? WHERE id = ?"),
    pinHash: db.prepare("UPDATE clients SET pin_hash = ?, updated_at = ? WHERE id = ?"),
    touch: db.prepare("UPDATE clients SET last_query_at = ?, updated_at = ? WHERE id = ?"),
    remove: db.prepare("DELETE FROM clients WHERE guild_id = ? AND user_id = ?"),
    removeGuildClients: db.prepare("DELETE FROM clients WHERE guild_id = ?"),
    search: db.prepare(`SELECT * FROM clients WHERE guild_id = ? AND (
      client_name LIKE ? OR machine_name LIKE ? OR user_id LIKE ? OR IFNULL(public_ip, '') LIKE ?
    ) ORDER BY client_name LIMIT 10`),
    page: db.prepare("SELECT * FROM clients WHERE guild_id = ? ORDER BY client_name LIMIT ? OFFSET ?"),
    count: db.prepare("SELECT COUNT(*) AS count FROM clients WHERE guild_id = ?"),
    log: db.prepare(`INSERT INTO action_logs (id, guild_id, actor_id, action, target_user_id, machine_name, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    recentLogs: db.prepare("SELECT * FROM action_logs WHERE guild_id = ? AND target_user_id = ? ORDER BY created_at DESC LIMIT ?"),
    recentActions: db.prepare("SELECT * FROM action_logs WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?"),
    settings: db.prepare("SELECT * FROM guild_settings WHERE guild_id = ?"),
    saveSettings: db.prepare(`INSERT INTO guild_settings (guild_id, support_url, log_channel_id, alert_channel_id, monitor_channel_id, monitor_enabled, emoji_json, support_role_id, ticket_category_id, ticket_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        support_url = excluded.support_url,
        log_channel_id = excluded.log_channel_id,
        alert_channel_id = excluded.alert_channel_id,
        monitor_channel_id = excluded.monitor_channel_id,
        monitor_enabled = excluded.monitor_enabled,
        emoji_json = excluded.emoji_json,
        support_role_id = excluded.support_role_id,
        ticket_category_id = excluded.ticket_category_id,
        ticket_json = excluded.ticket_json,
        updated_at = excluded.updated_at`),
    monitorCard: db.prepare("SELECT * FROM monitor_cards WHERE guild_id = ? AND client_id = ?"),
    monitorCards: db.prepare("SELECT * FROM monitor_cards WHERE guild_id = ?"),
    deleteMonitorCard: db.prepare("DELETE FROM monitor_cards WHERE guild_id = ? AND client_id = ?"),
    linkedClients: db.prepare(`SELECT * FROM clients WHERE guild_id = ? AND (
      IFNULL(infra_id, '') != ''
      OR IFNULL(public_ip, '') != ''
      OR IFNULL(pin_cipher, '') != ''
      OR IFNULL(pin_hash, '') != ''
      OR power_status IN ('ligada', 'desligada')
    )`),
    clearMachine: db.prepare(`UPDATE clients SET
      machine_name = '', public_ip = NULL, infra_id = NULL, pin_cipher = NULL, pin_hash = NULL,
      rdp_user = NULL, rdp_password_cipher = NULL, power_status = 'desconhecida', last_query_at = NULL, updated_at = ?
      WHERE guild_id = ? AND id = ?`),
    saveMonitorCard: db.prepare(`INSERT INTO monitor_cards (guild_id, client_id, channel_id, message_id, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, client_id) DO UPDATE SET
        channel_id = excluded.channel_id,
        message_id = excluded.message_id,
        updated_at = excluded.updated_at`),
    draft: db.prepare("SELECT * FROM drafts WHERE id = ?"),
    saveDraft: db.prepare(`INSERT INTO drafts (id, guild_id, actor_id, kind, payload, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, expires_at = excluded.expires_at, kind = excluded.kind`),
    deleteDraft: db.prepare("DELETE FROM drafts WHERE id = ?"),
    confirm: db.prepare("SELECT * FROM confirmations WHERE id = ?"),
    saveConfirm: db.prepare(`INSERT INTO confirmations (id, guild_id, user_id, client_id, action, expires_at, used_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)`),
    useConfirm: db.prepare("UPDATE confirmations SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?"),
    panel: db.prepare(`INSERT INTO panels (guild_id, channel_id, message_id, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id, channel_id, message_id) DO NOTHING`),
    panelLatest: db.prepare("SELECT channel_id FROM panels WHERE guild_id = ? ORDER BY created_at DESC LIMIT 1"),
  };

  const store = attachStore(db);
  const tickets = attachTickets(db);
  const announcements = attachAnnouncements(db);
  const invites = attachInvites(db);
  const resellers = attachResellers(db);
  const mentions = attachMentions(db);
  const pins = attachPins(db);
  const office = attachOffice(db);
  return {
    ...store,
    ...tickets,
    ...announcements,
    ...invites,
    ...resellers,
    ...mentions,
    ...pins,
    ...office,
    file,
    close() {
      db.close();
    },
    getByOwner(guildId, userId) {
      return mapClient(statements.byOwner.get(guildId, userId));
    },
    getById(guildId, id) {
      return mapClient(statements.byId.get(guildId, id));
    },
    findByInfra(guildId, infraId) {
      if (!infraId) return null;
      return mapClient(statements.byInfra.get(guildId, infraId));
    },
    listClients(guildId) {
      return statements.clientsByGuild.all(guildId).map(mapClient);
    },
    listAllClients() {
      return statements.allClients.all().map(mapClient);
    },
    setInfraId(guildId, id, infraId, now) {
      statements.setInfra.run(infraId, now, guildId, id);
    },
    setPublicIp(guildId, id, publicIp, now) {
      statements.setPublicIp.run(publicIp || null, now, guildId, id);
    },
    listInfraLinks(guildId) {
      return statements.infraLinks.all(guildId).map((row) => ({
        userId: row.user_id,
        clientName: row.client_name,
        infraId: row.infra_id,
      }));
    },
    insertClient(row) {
      statements.insert.run(
        row.id, row.guildId, row.userId, row.clientName, row.machineName, row.gpu, row.vcpus, row.ram,
        row.publicIp, row.rdpUser, row.rdpPasswordCipher, row.pinCipher, row.planType, row.startedAt,
        row.expiresAt, row.infraId, row.powerStatus ?? "desconhecida", row.lastQueryAt ?? null, row.now, row.now,
      );
    },
    updateClient(row) {
      statements.update.run(
        row.clientName, row.machineName, row.gpu, row.vcpus, row.ram, row.publicIp, row.rdpUser,
        row.rdpPasswordCipher, row.pinCipher, row.planType, row.startedAt, row.expiresAt, row.infraId,
        row.now, row.guildId, row.id,
      );
    },
    updatePower(id, status, now) {
      statements.power.run(status, now, now, id);
    },
    savePinHash(id, pinHash, now) {
      statements.pinHash.run(pinHash, now, id);
    },
    touchQuery(id, now) {
      statements.touch.run(now, now, id);
    },
    removeClient(guildId, userId) {
      return statements.remove.run(guildId, userId).changes;
    },
    removeClients(guildId) {
      return statements.removeGuildClients.run(guildId).changes;
    },
    searchClients(guildId, term) {
      const like = `%${term.replace(/[\\%_]/g, "")}%`;
      return statements.search.all(guildId, like, like, like, like).map(mapClient);
    },
    pageClients(guildId, limit, offset) {
      return statements.page.all(guildId, limit, offset).map(mapClient);
    },
    countClients(guildId) {
      return Number(statements.count.get(guildId).count);
    },
    addLog(row) {
      statements.log.run(row.id, row.guildId, row.actorId, row.action, row.targetUserId ?? null, row.machineName ?? null, row.detail, row.now);
    },
    monitorCard(guildId, clientId) {
      const row = statements.monitorCard.get(guildId, clientId);
      if (!row) return null;
      return { guildId: row.guild_id, clientId: row.client_id, channelId: row.channel_id, messageId: row.message_id, updatedAt: Number(row.updated_at) };
    },
    saveMonitorCard(row) {
      statements.saveMonitorCard.run(row.guildId, row.clientId, row.channelId, row.messageId, row.updatedAt);
    },
    listMonitorCards(guildId) {
      return statements.monitorCards.all(guildId).map((row) => ({
        guildId: row.guild_id, clientId: row.client_id, channelId: row.channel_id, messageId: row.message_id, updatedAt: Number(row.updated_at),
      }));
    },
    deleteMonitorCard(guildId, clientId) {
      statements.deleteMonitorCard.run(guildId, clientId);
    },
    linkedMachines(guildId) {
      return statements.linkedClients.all(guildId).map(mapClient);
    },
    clearMachineLink(guildId, clientId, now) {
      statements.clearMachine.run(now, guildId, clientId);
    },
    recentLogs(guildId, userId, limit = 8) {
      return statements.recentLogs.all(guildId, userId, limit).map((row) => ({
        action: row.action,
        detail: row.detail,
        machineName: row.machine_name,
        createdAt: Number(row.created_at),
      }));
    },
    recentActions(guildId, limit = 20) {
      return statements.recentActions.all(guildId, limit).map((row) => ({
        action: row.action,
        detail: row.detail,
        targetUserId: row.target_user_id,
        createdAt: Number(row.created_at),
      }));
    },
    getSettings(guildId) {
      const row = statements.settings.get(guildId);
      return {
        supportUrl: row?.support_url ?? "",
        logChannelId: row?.log_channel_id ?? "",
        alertChannelId: row?.alert_channel_id ?? "",
        monitorChannelId: row?.monitor_channel_id ?? "",
        monitorEnabled: Number(row?.monitor_enabled) === 1,
        supportRoleId: row?.support_role_id ?? "",
        ticketCategoryId: row?.ticket_category_id ?? "",
        emoji: row?.emoji_json ? JSON.parse(row.emoji_json) : {},
        ticket: row?.ticket_json ? JSON.parse(row.ticket_json) : {},
      };
    },
    saveSettings(guildId, settings, now) {
      statements.saveSettings.run(
        guildId, settings.supportUrl || null, settings.logChannelId || null, settings.alertChannelId || null, settings.monitorChannelId || null, settings.monitorEnabled ? 1 : 0, JSON.stringify(settings.emoji ?? {}),
        settings.supportRoleId || null, settings.ticketCategoryId || null, JSON.stringify(settings.ticket ?? {}), now,
      );
    },
    getDraft(id) {
      const row = statements.draft.get(id);
      if (!row) return null;
      return { id: row.id, guildId: row.guild_id, actorId: row.actor_id, kind: row.kind, payload: JSON.parse(row.payload), expiresAt: row.expires_at };
    },
    saveDraft(row) {
      statements.saveDraft.run(row.id, row.guildId, row.actorId, row.kind, JSON.stringify(row.payload), row.expiresAt);
    },
    deleteDraft(id) {
      statements.deleteDraft.run(id);
    },
    getConfirmation(id) {
      const row = statements.confirm.get(id);
      if (!row) return null;
      return {
        id: row.id,
        guildId: row.guild_id,
        userId: row.user_id,
        clientId: row.client_id,
        action: row.action,
        expiresAt: row.expires_at,
        usedAt: row.used_at,
      };
    },
    saveConfirmation(row) {
      statements.saveConfirm.run(row.id, row.guildId, row.userId, row.clientId, row.action, row.expiresAt);
    },
    consumeConfirmation(id, now) {
      return statements.useConfirm.run(now, id, now).changes === 1;
    },
    rememberPanel(row) {
      statements.panel.run(row.guildId, row.channelId, row.messageId, row.now);
    },
    latestPanel(guildId) {
      return statements.panelLatest.get(guildId)?.channel_id || "";
    },
  };
}
