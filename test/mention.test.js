import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openDatabase } from "../src/db/database.js";
import { readConfig } from "../src/config.js";
import { handleProtectedMention, mentionedProtected, mentionExempt, nextMentionStrike, ownerIdFromApplication, protectedIdsOf, MENTION_MUTE_MS, MENTION_FALLBACK_MS } from "../src/mention/guard.js";

const GUILD = "100000000000000001";
const OWNER = "100000000000000009";
const USER = "100000000000000002";
const STAFF = "100000000000000061";

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mention-"));
  const repo = openDatabase(dir);
  const logs = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    ADMIN_ROLE_IDS: STAFF,
    PANEL_COLOR: "5865F2",
    PROTECTED_USER_IDS: OWNER,
    PROTECTED_MENTION_WINDOW_HOURS: "24",
  });
  return {
    repo,
    config,
    logs,
    app: { repo, config, audit: { async record(entry) { logs.push(entry); } } },
    close() {
      repo.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function message({ authorId = USER, bot = false, mentions = [OWNER], repliedUser = null, permissions = 0n, roleIds = [], reference = null, deleteError = null, timeoutError = null, dmError = null }) {
  const sent = [];
  const dms = [];
  const timeouts = [];
  return {
    sent,
    dms,
    timeouts,
    deleted: false,
    guildId: GUILD,
    guild: { ownerId: "100000000000000099" },
    author: {
      id: authorId,
      bot,
      async send(body) {
        if (dmError) throw dmError;
        dms.push(body);
      },
    },
    member: {
      permissions: { bitfield: permissions },
      roles: { cache: new Map(roleIds.map((id) => [id, {}])) },
      async timeout(ms, reason) {
        if (timeoutError) throw timeoutError;
        timeouts.push({ ms, reason });
      },
    },
    mentions: { users: new Map(mentions.map((id) => [id, { id }])), repliedUser },
    reference,
    channel: { async send(body) { const row = { body, async delete() { row.removed = true; } }; sent.push(row); return row; } },
    async delete() {
      if (deleteError) throw deleteError;
      this.deleted = true;
    },
  };
}

test("só menção real conta, e a equipe fica de fora", () => {
  assert.equal(ownerIdFromApplication({ owner: { id: OWNER } }), OWNER);
  assert.equal(ownerIdFromApplication({ owner: { id: "team", ownerId: OWNER } }), OWNER);
  const ids = protectedIdsOf({ config: { protectedUserIds: [OWNER] }, settings: { ticket: { protectedUserIds: [USER] } }, applicationOwnerId: "100000000000000077" });
  assert.ok(ids.includes("1555142762628649011"));
  assert.ok(ids.includes(OWNER));
  assert.ok(ids.includes(USER));
  assert.ok(ids.includes("100000000000000077"));
  assert.equal(readConfig({}).protectedUserIds.includes("1555142762628649011"), true);
  const ping = { mentions: { users: new Map([[OWNER, {}]]) }, reference: { messageId: "1" } };
  const silent = { mentions: { users: new Map() }, reference: { messageId: "1" } };
  assert.deepEqual(mentionedProtected(ping, [OWNER]), [OWNER]);
  assert.deepEqual(mentionedProtected(silent, [OWNER]), []);
  assert.equal(mentionExempt({ authorId: USER, bot: true, protectedIds: [OWNER], permissions: 0n, roleIds: [], staffRoleIds: [] }), true);
  assert.equal(mentionExempt({ authorId: OWNER, bot: false, protectedIds: [OWNER], permissions: 0n, roleIds: [], staffRoleIds: [] }), true);
  assert.equal(mentionExempt({ authorId: USER, bot: false, protectedIds: [OWNER], permissions: 8n, roleIds: [], staffRoleIds: [] }), true);
  assert.equal(mentionExempt({ authorId: USER, bot: false, protectedIds: [OWNER], permissions: 0n, roleIds: [STAFF], staffRoleIds: [STAFF] }), true);
  assert.equal(mentionExempt({ authorId: USER, bot: false, protectedIds: [OWNER], permissions: 0n, roleIds: [], staffRoleIds: [STAFF] }), false);
  const hour = 60 * 60 * 1000;
  assert.equal(nextMentionStrike(null, 10, 24 * hour).action, "warn");
  assert.equal(nextMentionStrike({ count: 1, updatedAt: 10 }, 20, 24 * hour).action, "mute");
  assert.equal(nextMentionStrike({ count: 1, updatedAt: 10 }, 10 + 25 * hour, 24 * hour).action, "warn");
  assert.equal(MENTION_MUTE_MS, 30 * 60 * 1000);
  assert.equal(MENTION_FALLBACK_MS, 5_000);
});

test("a primeira menção avisa e a segunda cala por 30 minutos", async () => {
  const env = world();
  const timers = [];
  const first = message({});
  const warned = await handleProtectedMention(first, env.app, { now: 1_000, schedule: (fn, ms) => timers.push(ms) });
  assert.equal(warned.action, "warn");
  assert.equal(warned.where, "dm");
  assert.equal(first.deleted, true);
  assert.equal(first.sent.length, 0);
  assert.match(JSON.stringify(first.dms[0]), /Não marque o dono da Ignix Cloud PC/);
  assert.deepEqual(timers, []);
  assert.equal(env.repo.mentionStrike(GUILD, USER).count, 1);

  const second = message({});
  const muted = await handleProtectedMention(second, env.app, { now: 2_000, schedule: () => {} });
  assert.equal(muted.action, "mute");
  assert.equal(muted.where, "dm");
  assert.equal(second.sent.length, 0);
  assert.equal(second.timeouts[0].ms, MENTION_MUTE_MS);
  assert.match(JSON.stringify(second.dms[0]), /30 minutos/);
  assert.equal(env.repo.mentionStrike(GUILD, USER).count, 0);

  const reply = message({ mentions: [] });
  const ignored = await handleProtectedMention(reply, env.app, { now: 3_000 });
  assert.equal(ignored.action, "ignore");
  assert.equal(reply.deleted, false);

  const staff = message({ roleIds: [STAFF] });
  assert.equal((await handleProtectedMention(staff, env.app, { now: 4_000 })).action, "ignore");

  const blocked = message({ deleteError: Object.assign(new Error("nope"), { code: 50013 }), timeoutError: Object.assign(new Error("nope"), { code: 50013 }) });
  const failed = await handleProtectedMention(blocked, env.app, { now: 5_000, schedule: () => {} });
  assert.equal(failed.action, "warn");
  assert.match(env.logs.map((item) => item.detail).join("\n"), /Gerenciar mensagens/);
  const again = message({ timeoutError: Object.assign(new Error("nope"), { code: 50013 }) });
  const muteFailed = await handleProtectedMention(again, env.app, { now: 6_000, schedule: () => {} });
  assert.equal(muteFailed.action, "mute-failed");
  assert.match(env.logs.map((item) => item.detail).join("\n"), /Moderar membros/);
  assert.equal(env.repo.mentionStrike(GUILD, USER).count, 1);
  env.close();
});

test("resposta com ping ligado conta e com ping desligado não conta", async () => {
  const env = world();
  const reference = { messageId: "900000000000000001" };
  const owner = { id: OWNER };
  const pingOn = { mentions: { users: new Map([[OWNER, owner]]), repliedUser: owner }, reference };
  const pingOff = { mentions: { users: new Map(), repliedUser: null }, reference };
  assert.deepEqual(mentionedProtected(pingOn, [OWNER]), [OWNER]);
  assert.deepEqual(mentionedProtected(pingOff, [OWNER]), []);

  const first = message({ mentions: [OWNER], repliedUser: owner, reference });
  const warned = await handleProtectedMention(first, env.app, { now: 1_000, schedule: () => {} });
  assert.equal(warned.action, "warn");
  assert.equal(first.deleted, true);
  assert.equal(first.sent.length, 0);
  assert.match(JSON.stringify(first.dms[0]), /Não marque o dono da Ignix Cloud PC/);

  const quiet = message({ mentions: [], repliedUser: null, reference });
  const ignored = await handleProtectedMention(quiet, env.app, { now: 1_500, schedule: () => {} });
  assert.equal(ignored.action, "ignore");
  assert.equal(quiet.deleted, false);
  assert.equal(quiet.sent.length, 0);
  assert.equal(env.repo.mentionStrike(GUILD, USER).count, 1);

  const second = message({ mentions: [OWNER], repliedUser: owner, reference });
  const muted = await handleProtectedMention(second, env.app, { now: 2_000, schedule: () => {} });
  assert.equal(muted.action, "mute");
  assert.equal(second.deleted, true);
  assert.equal(second.timeouts[0].ms, MENTION_MUTE_MS);
  assert.equal(second.sent.length, 0);
  assert.equal(env.repo.mentionStrike(GUILD, USER).count, 0);

  const closed = world();
  const fallbackTimers = [];
  const hidden = message({ dmError: Object.assign(new Error("closed"), { code: 50007 }) });
  const fallback = await handleProtectedMention(hidden, closed.app, { now: 3_000, schedule: (fn, ms) => fallbackTimers.push(ms) });
  assert.equal(fallback.where, "channel");
  assert.equal(hidden.dms.length, 0);
  assert.equal(hidden.sent.length, 1);
  assert.match(JSON.stringify(hidden.sent[0].body), new RegExp(`<@${USER}>`));
  assert.deepEqual(fallbackTimers, [5_000]);
  closed.close();
  env.close();
});
