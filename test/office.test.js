import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MessageFlags, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { inspectModal } from "../src/panels/admin.js";
import { createOffice } from "../src/office/service.js";
import { dayModal, messagesModal, renderOfficePanel } from "../src/office/panel.js";
import { clockMinutes, defaultOffice, desiredState, hoursLine, nextChange, officeOf, parseDayInput, scheduledOpen, ticketClosedNotice } from "../src/office/schedule.js";
import { DEFAULT_TICKET_HOURS, ticketHours } from "../src/tickets/catalog.js";
import { renderTicketDesk } from "../src/tickets/panel.js";
import { routeTicket } from "../src/tickets/router.js";
import { openPurchaseTicket } from "../src/tickets/purchase.js";
import { createApp } from "../src/app.js";

const GUILD = "100000000000000001";
const EVERYONE = GUILD;
const STAFF = "100000000000000008";
const CLIENT = "200000000000000001";
const BOT = "100000000000000003";
const OPEN_MONDAY = Date.parse("2026-12-07T15:00:00.000Z");
const CLOSED_MONDAY = Date.parse("2026-12-08T02:00:00.000Z");
const MONDAY_2200 = Date.parse("2026-12-08T01:00:00.000Z");
const TUESDAY_OPEN = Date.parse("2026-12-08T11:00:00.000Z");

function bits(value = 0n) {
  return new PermissionsBitField(value);
}

function channel(id, { fail = false, seed = [] } = {}) {
  const cache = new Map(seed);
  const item = {
    id,
    name: id === "100000000000000021" ? "geral" : "avisos",
    sent: [],
    permissionOverwrites: {
      cache,
      async edit(roleId, patch) {
        if (fail) {
          const error = new Error("Missing Permissions");
          error.code = 50013;
          throw error;
        }
        const current = cache.get(roleId) || { allow: bits(), deny: bits() };
        for (const [key, value] of Object.entries(patch)) {
          const flag = PermissionFlagsBits[key];
          if (value === true) {
            current.allow.add(flag);
            current.deny.remove(flag);
          } else if (value === false) {
            current.deny.add(flag);
            current.allow.remove(flag);
          } else {
            current.allow.remove(flag);
            current.deny.remove(flag);
          }
        }
        cache.set(roleId, current);
      },
      async delete(roleId) {
        cache.delete(roleId);
      },
    },
    async send(body) {
      item.sent.push(body);
    },
  };
  return item;
}

function world(clock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-office-"));
  const repo = openDatabase(dir);
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: BOT,
    ALLOWED_GUILD_IDS: GUILD,
    DATA_DIR: dir,
    ADMIN_ROLE_IDS: STAFF,
  });
  const logs = [];
  const office = createOffice({
    repo,
    config,
    audit: { async record(row) { logs.push(row); } },
    now: () => clock.value,
  });
  return { repo, office, logs, dir, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("o horário padrão, a virada da meia-noite e o rodapé", () => {
  const clock = defaultOffice().desk;
  assert.equal(scheduledOpen(clock, new Date("2026-12-07T10:59:00.000Z")), false);
  assert.equal(scheduledOpen(clock, new Date(OPEN_MONDAY)), true);
  assert.equal(scheduledOpen(clock, new Date("2026-12-08T00:59:00.000Z")), true);
  assert.equal(scheduledOpen(clock, new Date(MONDAY_2200)), false);
  assert.equal(scheduledOpen(clock, new Date("2026-12-05T06:00:00.000Z")), true);
  const office = defaultOffice();
  assert.equal(hoursLine(office, new Date(OPEN_MONDAY)), DEFAULT_TICKET_HOURS);
  office.desk.enabled = true;
  assert.match(hoursLine(office, new Date(OPEN_MONDAY)), /Aberto agora/);
  assert.match(hoursLine(office, new Date(CLOSED_MONDAY)), /Fechado agora/);
  assert.match(hoursLine(office, new Date(CLOSED_MONDAY)), /terça às 08:00/);
  assert.equal(ticketHours({ ticket: {} }), DEFAULT_TICKET_HOURS);
  const overnight = defaultOffice().desk;
  overnight.days[5] = { mode: "range", open: "22:00", close: "06:00" };
  overnight.days[6] = { mode: "all-closed" };
  assert.equal(clockMinutes("22:00") > clockMinutes("06:00"), true);
  assert.equal(scheduledOpen(overnight, new Date("2026-12-05T00:59:00.000Z")), false);
  assert.equal(scheduledOpen(overnight, new Date("2026-12-05T01:00:00.000Z")), true);
  assert.equal(scheduledOpen(overnight, new Date("2026-12-05T08:59:00.000Z")), true);
  assert.equal(scheduledOpen(overnight, new Date("2026-12-05T09:00:00.000Z")), false);
  assert.equal(parseDayInput("22:00", "06:00").rule.close, "06:00");
  assert.equal(parseDayInput("aberto", "").rule.mode, "all-open");
  assert.match(parseDayInput("8h", "").error, /HH:MM/);
  assert.equal(nextChange(office.desk, new Date(OPEN_MONDAY)), MONDAY_2200);
  const view = renderOfficePanel({ ticket: { office } }, 1, OPEN_MONDAY);
  const raw = JSON.stringify(view);
  assert.match(raw, /IGNIX CLOUD/);
  assert.match(raw, /Atendimento/);
  assert.match(raw, /Fechar agora/);
  assert.match(raw, /Abrir agora/);
  assert.match(raw, /ninguém abre ticket/);
  assert.equal(raw.includes("atlas:office:chat:channels"), false);
  office.view = "chat";
  office.chat.channelIds = [GUILD];
  office.chat.roleIds = [EVERYONE];
  const chatView = JSON.stringify(renderOfficePanel({ ticket: { office } }, 1, OPEN_MONDAY));
  assert.match(chatView, /Chat/);
  assert.match(chatView, /Gerenciar Canais/);
  assert.match(chatView, /atlas:office:chat:channels/);
  assert.equal(inspectModal(dayModal("desk", 1, office.desk)).length, 0);
  assert.equal(inspectModal(messagesModal(office.chat)).length, 0);
  assert.match(JSON.stringify(renderTicketDesk({ ticket: { office } })), /Aberto agora|Fechado agora/);
  assert.equal(adminCommands().some((command) => command.name === "configurar-horario"), true);
  const horario = adminCommands().find((command) => command.name === "configurar").options.find((option) => option.name === "horario");
  assert.equal(horario.options?.length || 0, 0);
});

test("fechar guarda o overwrite anterior e abrir devolve só o que mudou", async () => {
  const clock = { value: CLOSED_MONDAY };
  const env = world(clock);
  const geral = channel("100000000000000021", {
    seed: [
      [EVERYONE, { allow: bits(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages), deny: bits() }],
      [STAFF, { allow: bits(PermissionFlagsBits.ViewChannel), deny: bits() }],
    ],
  });
  const avisos = channel("100000000000000022", { fail: true });
  const guest = "100000000000000009";
  try {
    env.repo.saveSettings(GUILD, {
      ticket: {
        office: {
          ...defaultOffice(),
          chat: {
            ...defaultOffice().chat,
            enabled: true,
            channelIds: [geral.id, avisos.id],
            roleIds: [EVERYONE, STAFF, guest],
            announce: true,
          },
        },
      },
    }, clock.value);
    const guild = { id: GUILD, channels: { async fetch(id) { return id === geral.id ? geral : avisos; } } };
    const closed = await env.office.syncGuild(guild, { botId: BOT });
    assert.match(closed.errors.join(" "), /Gerenciar Canais/);
    assert.equal(closed.skipped.includes(STAFF), true);
    const everyone = geral.permissionOverwrites.cache.get(EVERYONE);
    assert.equal(everyone.allow.has(PermissionFlagsBits.ViewChannel), true);
    assert.equal(everyone.allow.has(PermissionFlagsBits.SendMessages), false);
    assert.equal(everyone.deny.has(PermissionFlagsBits.SendMessages), true);
    assert.equal(everyone.deny.has(PermissionFlagsBits.AddReactions), true);
    assert.equal(geral.permissionOverwrites.cache.get(guest).deny.has(PermissionFlagsBits.CreatePublicThreads), true);
    assert.equal(geral.permissionOverwrites.cache.get(STAFF).allow.has(PermissionFlagsBits.SendMessages), true);
    assert.equal(geral.permissionOverwrites.cache.get(STAFF).allow.has(PermissionFlagsBits.ViewChannel), true);
    assert.equal(geral.sent.length, 1);
    assert.match(JSON.stringify(geral.sent[0]), /encerrou/);
    const stored = env.repo.officeLock(GUILD, geral.id, EVERYONE);
    assert.equal(stored.previous.existed, true);
    assert.equal(stored.previous.bits.SendMessages, true);
    assert.equal(env.repo.officeLock(GUILD, geral.id, guest).previous.existed, false);

    clock.value = OPEN_MONDAY + 7 * 24 * 60 * 60 * 1000;
    const opened = await env.office.syncGuild(guild, { botId: BOT });
    assert.equal(opened.office.chat.applied, "open");
    const restored = geral.permissionOverwrites.cache.get(EVERYONE);
    assert.equal(restored.allow.has(PermissionFlagsBits.ViewChannel), true);
    assert.equal(restored.allow.has(PermissionFlagsBits.SendMessages), true);
    assert.equal(restored.deny.has(PermissionFlagsBits.SendMessages), false);
    assert.equal(restored.deny.has(PermissionFlagsBits.AddReactions), false);
    assert.equal(geral.permissionOverwrites.cache.has(guest), false);
    assert.equal(geral.permissionOverwrites.cache.get(STAFF).allow.has(PermissionFlagsBits.ViewChannel), true);
    assert.equal(geral.permissionOverwrites.cache.get(STAFF).allow.has(PermissionFlagsBits.SendMessages), false);
    assert.equal(env.repo.officeLocks(GUILD).length, 0);
    assert.equal(geral.sent.length, 2);
    assert.match(env.logs.map((row) => row.detail).join(" "), /Canais fechados/);
    assert.match(env.logs.map((row) => row.detail).join(" "), /Canais abertos/);
  } finally {
    env.close();
  }
});

test("fechar agora vale até a próxima virada e depois o horário volta", async () => {
  const clock = { value: OPEN_MONDAY };
  const env = world(clock);
  const geral = channel("100000000000000021", {
    seed: [[EVERYONE, { allow: bits(PermissionFlagsBits.SendMessages), deny: bits() }]],
  });
  const guild = { id: GUILD, channels: { async fetch() { return geral; } } };
  try {
    env.repo.saveSettings(GUILD, {
      ticket: {
        office: {
          ...defaultOffice(),
          chat: { ...defaultOffice().chat, enabled: true, channelIds: [geral.id], roleIds: [EVERYONE], announce: false },
        },
      },
    }, clock.value);
    const forced = await env.office.override(guild, "chat", "closed", BOT);
    assert.match(JSON.stringify(forced.payload), /Fechado/);
    assert.match(JSON.stringify(forced.payload), /fechado na mão/);
    const saved = officeOf(env.repo.getSettings(GUILD));
    assert.equal(saved.chat.override, "closed");
    assert.equal(saved.chat.overrideUntil, MONDAY_2200);
    assert.equal(saved.desk.override, "");
    assert.equal(ticketClosedNotice(saved, new Date(OPEN_MONDAY)), "");
    assert.equal(desiredState(saved.chat, new Date(OPEN_MONDAY)), "closed");
    assert.equal(scheduledOpen(saved.chat, new Date(OPEN_MONDAY)), true);
    assert.equal(geral.permissionOverwrites.cache.get(EVERYONE).deny.has(PermissionFlagsBits.SendMessages), true);
    clock.value = Date.parse("2026-12-08T00:00:00.000Z");
    await env.office.syncGuild(guild, { botId: BOT });
    assert.equal(officeOf(env.repo.getSettings(GUILD)).chat.override, "closed");
    assert.equal(geral.permissionOverwrites.cache.get(EVERYONE).deny.has(PermissionFlagsBits.SendMessages), true);
    clock.value = MONDAY_2200;
    await env.office.syncGuild(guild, { botId: BOT });
    const after = officeOf(env.repo.getSettings(GUILD));
    assert.equal(after.chat.override, "");
    assert.equal(after.chat.applied, "closed");
    clock.value = TUESDAY_OPEN;
    await env.office.syncGuild(guild, { botId: BOT });
    assert.equal(geral.permissionOverwrites.cache.get(EVERYONE).allow.has(PermissionFlagsBits.SendMessages), true);
    assert.equal(officeOf(env.repo.getSettings(GUILD)).chat.applied, "open");
  } finally {
    env.close();
  }
});

function ticketInteraction(customId, { admin = false } = {}) {
  return {
    customId,
    guildId: GUILD,
    values: ["t4-4:mensal"],
    user: { id: admin ? "100000000000000009" : CLIENT, username: "ana" },
    member: { permissions: { bitfield: admin ? 8n : 0n }, roles: { cache: new Map([[STAFF, {}]]) } },
    guild: { ownerId: admin ? "100000000000000009" : "9" },
    deferred: false,
    replied: false,
    async deferReply() { this.deferred = true; },
    async editReply(body) { this.last = body; },
    async reply(body) { this.last = body; },
    async showModal() { this.opened = true; },
  };
}

test("ticket fora do horário fica bloqueado para todo mundo, inclusive a compra", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-office-ticket-"));
  const repo = openDatabase(dir);
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: BOT,
    ALLOWED_GUILD_IDS: GUILD,
    DATA_DIR: dir,
    ADMIN_ROLE_IDS: STAFF,
  });
  const weekday = defaultOffice();
  weekday.desk.enabled = true;
  assert.match(ticketClosedNotice(weekday, new Date(CLOSED_MONDAY)), /terça às 08:00/);
  const closed = defaultOffice();
  closed.desk.enabled = true;
  for (const day of Object.keys(closed.desk.days)) closed.desk.days[day] = { mode: "all-closed" };
  repo.saveSettings(GUILD, { ticket: { office: closed } }, 1);
  const app = createApp({ config, repo, infra: { configured: false }, now: () => CLOSED_MONDAY });
  let purchases = 0;
  app.store.choose = () => {
    purchases += 1;
    return { ok: false, error: "não devia chegar aqui" };
  };
  try {
    const noticeText = ticketClosedNotice(officeOf(repo.getSettings(GUILD)), new Date());
    assert.match(noticeText, /IGNIX CLOUD/);
    assert.match(noticeText, /Não é possível abrir um ticket agora/);
    const forced = defaultOffice();
    forced.desk.enabled = true;
    forced.desk.override = "closed";
    forced.desk.overrideUntil = MONDAY_2200;
    assert.match(ticketClosedNotice(forced, new Date(OPEN_MONDAY)), /terça às 08:00/);
    const off = defaultOffice();
    assert.equal(ticketClosedNotice(off, new Date(CLOSED_MONDAY)), "");

    const client = ticketInteraction("atlas:ticket:open:suporte");
    assert.equal(await routeTicket(client, app), true);
    assert.equal(client.opened, undefined);
    const clientBody = JSON.stringify(client.last);
    assert.match(clientBody, /IGNIX CLOUD/);
    assert.match(clientBody, /fechado/);
    assert.equal((client.last.flags & MessageFlags.IsComponentsV2) === MessageFlags.IsComponentsV2, true);
    assert.equal((client.last.flags & MessageFlags.Ephemeral) === MessageFlags.Ephemeral, true);

    const admin = ticketInteraction("atlas:ticket:open:suporte", { admin: true });
    assert.equal(await routeTicket(admin, app), true);
    assert.equal(admin.opened, undefined);
    assert.match(JSON.stringify(admin.last), /fechado/);

    const buyer = ticketInteraction("atlas:store:pick:t4-4", { admin: true });
    buyer.deferred = true;
    await openPurchaseTicket(buyer, app, "t4-4:mensal");
    assert.equal(purchases, 0);
    assert.match(JSON.stringify(buyer.last), /Não é possível abrir um ticket agora/);

    repo.saveSettings(GUILD, { ticket: { office: defaultOffice() } }, 2);
    const open = ticketInteraction("atlas:ticket:open:suporte", { admin: true });
    assert.equal(await routeTicket(open, app), true);
    assert.equal(open.opened, true);
  } finally {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("atendimento e chat fecham em horários diferentes", async () => {
  const clock = { value: OPEN_MONDAY };
  const env = world(clock);
  const geral = channel("100000000000000021", {
    seed: [[EVERYONE, { allow: bits(PermissionFlagsBits.SendMessages), deny: bits() }]],
  });
  const guild = { id: GUILD, channels: { async fetch() { return geral; } } };
  try {
    const office = defaultOffice();
    office.desk.enabled = true;
    office.desk.days[1] = { mode: "all-closed" };
    office.chat.enabled = true;
    office.chat.channelIds = [geral.id];
    office.chat.roleIds = [EVERYONE];
    office.chat.announce = false;
    office.chat.days[1] = { mode: "all-open" };
    env.repo.saveSettings(GUILD, { ticket: { office } }, clock.value);
    await env.office.syncGuild(guild, { botId: BOT });
    assert.equal(geral.permissionOverwrites.cache.get(EVERYONE).deny.has(PermissionFlagsBits.SendMessages), false);
    assert.match(ticketClosedNotice(officeOf(env.repo.getSettings(GUILD)), new Date(OPEN_MONDAY)), /fechado/);
    await env.office.override(guild, "chat", "closed", BOT);
    assert.equal(geral.permissionOverwrites.cache.get(EVERYONE).deny.has(PermissionFlagsBits.SendMessages), true);
    const saved = officeOf(env.repo.getSettings(GUILD));
    assert.equal(saved.chat.override, "closed");
    assert.equal(saved.desk.override, "");
    assert.equal(saved.desk.days[1].mode, "all-closed");
    const legacy = officeOf({ ticket: { office: { enabled: true, days: office.desk.days, channelIds: [geral.id], roleIds: [EVERYONE], announce: false } } });
    assert.equal(legacy.desk.enabled, true);
    assert.equal(legacy.chat.enabled, true);
    assert.deepEqual(legacy.chat.channelIds, [geral.id]);
  } finally {
    env.close();
  }
});
