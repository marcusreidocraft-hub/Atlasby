import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const OTHER = "200000000000000002";
const ADMIN = "100000000000000009";
const INFRA = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/antiga/providers/Microsoft.Compute/virtualMachines/velha";

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-unlink-"));
  const repo = openDatabase(dir);
  const powers = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    DATA_DIR: dir,
    CONFIRMATION_TTL_SECONDS: "60",
  });
  const now = Date.parse("2026-12-03T22:00:00.000Z");
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Velha",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: "203.0.113.10", rdpUser: "pc", rdpPasswordCipher: "cifra-rdp", pinCipher: "cifra-pin",
    planType: "mensal", startedAt: 10, expiresAt: 9_000_000_000_000, infraId: INFRA, powerStatus: "desligada", now,
  });
  repo.insertClient({
    id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", guildId: GUILD, userId: OTHER, clientName: "Bia", machineName: "Nova",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: null, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "semanal", startedAt: 10, expiresAt: 20, infraId: "", powerStatus: "desconhecida", now,
  });
  repo.insertPinSession({ id: "cccccccc-cccc-cccc-cccc-cccccccccccc", guildId: GUILD, userId: CLIENT, clientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", expiresAt: now + 1000, createdAt: now });
  repo.saveMonitorCard({ guildId: GUILD, clientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", channelId: "100000000000000077", messageId: "100000000000000088", updatedAt: now });
  repo.addLog({ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", guildId: GUILD, actorId: ADMIN, action: "adicionar_cliente", targetUserId: CLIENT, machineName: "Velha", detail: "Cliente salvo.", now });
  const app = createApp({
    config,
    repo,
    infra: { configured: true, async setPower(id, desired) { powers.push({ id, desired }); return { mode: "azure", status: desired }; } },
    now: () => now,
    deliverLog() { return true; },
  });
  return { app, repo, powers, dir, now, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const admin = { id: ADMIN, guildId: GUILD, permissions: 8n, roleIds: [], owner: true };
const stranger = { id: "100000000000000005", guildId: GUILD, permissions: 0n, roleIds: [], owner: false };

test("limpar máquinas tira o vínculo, guarda backup e não mexe na Azure", async () => {
  assert.equal(adminCommands().find((command) => command.name === "configurar").options.some((option) => option.name === "limpar-maquinas"), true);
  const env = world();
  const deleted = [];
  try {
    const blocked = env.app.unlink.ask(GUILD, stranger, false);
    assert.match(JSON.stringify(blocked), /administrador/);
    const asked = env.app.unlink.ask(GUILD, admin, true);
    const json = JSON.stringify(asked);
    assert.match(json, /1/);
    assert.match(json, /Confirmar/);
    assert.match(json, /Cancelar/);
    assert.match(json, /"style":4/);
    const id = json.match(/atlas:admin:machines:yes:([0-9a-f-]{36})/)[1];
    const done = await env.app.unlink.confirm(GUILD, admin, id, async (channelId, messageId) => {
      deleted.push({ channelId, messageId });
    });
    assert.match(JSON.stringify(done), /1 máquina/);
    assert.equal(env.powers.length, 0);
    assert.deepEqual(deleted, [{ channelId: "100000000000000077", messageId: "100000000000000088" }]);
    const kept = env.repo.getByOwner(GUILD, CLIENT);
    assert.equal(kept.clientName, "Ana");
    assert.equal(kept.planType, "mensal");
    assert.equal(kept.expiresAt, 9_000_000_000_000);
    assert.equal(kept.machineName, "");
    assert.equal(kept.publicIp, null);
    assert.equal(kept.infraId, null);
    assert.equal(kept.pinCipher, null);
    assert.equal(kept.powerStatus, "desconhecida");
    assert.equal(kept.rdpPasswordCipher, null);
    assert.equal(env.repo.pinSessionsForClient(GUILD, kept.id).length, 0);
    assert.equal(env.repo.monitorCard(GUILD, kept.id), null);
    assert.equal(env.repo.getByOwner(GUILD, OTHER).machineName, "Nova");
    assert.match(env.repo.recentLogs(GUILD, CLIENT, 5).map((row) => row.action).join(" "), /adicionar_cliente/);
    const backup = fs.readdirSync(env.dir).find((name) => name.startsWith("vm-unlink-"));
    const saved = JSON.parse(fs.readFileSync(path.join(env.dir, backup), "utf8"));
    assert.equal(saved.clients[0].infraId, INFRA);
    assert.equal(saved.clients[0].machineName, "Velha");
    const repeat = await env.app.unlink.confirm(GUILD, admin, id, async () => { throw new Error("não"); });
    assert.match(JSON.stringify(repeat), /já foi usada|expirou/);
  } finally {
    env.close();
  }
});

test("cancelar a limpeza não altera o cliente", () => {
  const env = world();
  try {
    const asked = env.app.unlink.ask(GUILD, admin, true);
    const id = JSON.stringify(asked).match(/atlas:admin:machines:no:([0-9a-f-]{36})/)[1];
    const cancelled = env.app.unlink.cancel(GUILD, admin, id);
    assert.match(JSON.stringify(cancelled), /cancelada/);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).infraId, INFRA);
    assert.equal(env.powers.length, 0);
  } finally {
    env.close();
  }
});
