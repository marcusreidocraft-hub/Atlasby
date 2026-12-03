import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { hashPin, PIN_MAX_ATTEMPTS, PIN_TTL_MS } from "../src/pin/session.js";
import { CLIENT_ACCENT } from "../src/panels/ui.js";
import { createSunshineAgent } from "../src/services/sunshine.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const IP = "203.0.113.10";

function world(fetchImpl, clock = 1_700_000_000_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pin-"));
  const repo = openDatabase(dir);
  let now = clock;
  const calls = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    AGENT_SECRET: "segredo-compartilhado",
  });
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Mesa",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: IP, rdpUser: null, rdpPasswordCipher: null, pinCipher: "cipher-antigo",
    planType: "mensal", startedAt: 1, expiresAt: clock + 86_400_000, infraId: "", powerStatus: "ligada", now: 1,
  });
  const sunshine = createSunshineAgent({
    secret: "segredo-compartilhado",
    fetchImpl: async (url, options) => {
      calls.push({ url, body: options.body });
      return fetchImpl(url, options);
    },
  });
  const app = createApp({
    config,
    repo,
    infra: { configured: false, async readPower() { return { mode: "manual", status: null, reason: "unconfigured" }; } },
    sunshine,
    now: () => now,
    deliverLog() { return true; },
  });
  return {
    app, repo, calls, dir,
    setNow(value) { now = value; },
    close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test("o PIN da Ignix expira, limita tentativas e só guarda o hash", async () => {
  const env = world(async () => ({ ok: true, async json() { return { ok: true, result: "aceito" }; } }));
  try {
    const opened = env.app.clients.pinStart(GUILD, CLIENT);
    const panel = JSON.stringify(opened.payload);
    assert.match(panel, /Liberar PIN/);
    assert.match(panel, /IGNIX CLOUD/);
    assert.match(panel, /Aguardando o PIN/);
    assert.match(panel, /Tentativas restantes: \*\*3\*\*/);
    assert.match(panel, new RegExp(`atlas:vm:pin:enter:${opened.sessionId}`));
    assert.match(panel, new RegExp(`atlas:vm:pin:cancel:${opened.sessionId}`));
    assert.equal(opened.payload.components[0].toJSON().accent_color, CLIENT_ACCENT);
    assert.equal(env.app.clients.pinStart(GUILD, CLIENT).sessionId, opened.sessionId);

    const bad = await env.app.clients.submitPin(GUILD, CLIENT, "12", opened.sessionId);
    assert.match(JSON.stringify(bad), /4 dígitos/);
    assert.equal(env.calls.length, 0);
    assert.equal(env.repo.getPinSession(opened.sessionId).pinHash, null);
    assert.equal(env.repo.getPinSession(opened.sessionId).attempts, 1);

    const done = await env.app.clients.submitPin(GUILD, CLIENT, "2468", opened.sessionId);
    assert.match(JSON.stringify(done), /Moonlight autorizado com acesso completo/);
    assert.match(JSON.stringify(done), /hash/);
    assert.equal(env.calls[0].body, JSON.stringify({ pin: "2468" }));
    const hash = hashPin("2468");
    const saved = env.repo.getByOwner(GUILD, CLIENT);
    assert.equal(saved.pinHash, hash);
    assert.equal(saved.pinCipher, "cipher-antigo");
    assert.equal(env.repo.getPinSession(opened.sessionId).status, "ok");
    const raw = fs.readFileSync(env.repo.file).toString("latin1").split(hash).join("");
    assert.equal(raw.includes("2468"), false);

    const waiting = env.app.clients.pinStart(GUILD, CLIENT);
    env.setNow(1_700_000_000_000 + PIN_TTL_MS + 1);
    const expired = await env.app.clients.submitPin(GUILD, CLIENT, "1357", waiting.sessionId);
    assert.match(JSON.stringify(expired), /expirou/);
    assert.equal(env.calls.length, 1);

    const fresh = env.app.clients.pinStart(GUILD, CLIENT);
    let last = null;
    for (let attempt = 0; attempt < PIN_MAX_ATTEMPTS; attempt += 1) {
      last = await env.app.clients.submitPin(GUILD, CLIENT, "99", fresh.sessionId);
    }
    assert.match(JSON.stringify(last), /tentativas acabaram/i);
    assert.equal(env.calls.length, 1);
    const denied = env.app.clients.pinStart(GUILD, CLIENT);
    assert.equal(denied.sessionId, undefined);
    assert.match(JSON.stringify(denied.payload), /Bloqueado/);

    env.setNow(1_700_000_000_000 + PIN_TTL_MS + PIN_TTL_MS + 2);
    const reopened = env.app.clients.pinStart(GUILD, CLIENT);
    assert.ok(reopened.sessionId);
    assert.notEqual(reopened.sessionId, fresh.sessionId);
  } finally {
    env.close();
  }
});

test("a migração do banco conserva o PIN antigo", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pin-old-"));
  const db = new DatabaseSync(path.join(dir, "atlas.sqlite"));
  db.exec(`CREATE TABLE clients (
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
    plan_type TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    infra_id TEXT,
    power_status TEXT NOT NULL DEFAULT 'desconhecida',
    last_query_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.prepare(`INSERT INTO clients (
    id, guild_id, user_id, client_name, machine_name, gpu, vcpus, ram, public_ip, rdp_user,
    rdp_password_cipher, pin_cipher, plan_type, started_at, expires_at, infra_id, power_status,
    last_query_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", GUILD, CLIENT, "Ana", "Mesa", "Tesla T4", 4, "28 GB", IP, null,
    null, "cipher-antigo", "mensal", 1, 2, "", "ligada", null, 1, 1,
  );
  db.close();
  const repo = openDatabase(dir);
  try {
    const client = repo.getByOwner(GUILD, CLIENT);
    assert.equal(client.pinCipher, "cipher-antigo");
    assert.equal(client.pinHash, null);
    assert.equal(repo.openPinSession(GUILD, CLIENT), null);
    assert.equal(PIN_MAX_ATTEMPTS, 3);
  } finally {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
