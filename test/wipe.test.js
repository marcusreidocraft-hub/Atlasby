import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { routeAdminComponent } from "../src/commands/admin/router.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { routeMachineComponent } from "../src/maquina/router.js";

const GUILD = "100000000000000001";
const OTHER_GUILD = "100000000000000099";
const CLIENT = "200000000000000001";
const EMPTY = "200000000000000003";
const ADMIN = "100000000000000009";
const INFRA = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/antiga/providers/Microsoft.Compute/virtualMachines/velha";
const RESELLER = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-wipe-"));
  const repo = openDatabase(dir);
  const powers = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    DATA_DIR: dir,
    CONFIRMATION_TTL_SECONDS: "60",
    CREDENTIALS_KEY: "chave-de-teste-atlas",
  });
  const now = Date.parse("2026-12-04T16:40:00.000Z");
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Velha",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: "203.0.113.10", rdpUser: "pc", rdpPasswordCipher: "cifra-rdp", pinCipher: "cifra-pin",
    planType: "mensal", startedAt: 10, expiresAt: 9_000_000_000_000, infraId: INFRA, powerStatus: "desligada", now,
  });
  repo.insertClient({
    id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", guildId: GUILD, userId: EMPTY, clientName: "Sem VM", machineName: "",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: null, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "semanal", startedAt: 10, expiresAt: 20, infraId: "", powerStatus: "desconhecida", now,
  });
  repo.insertClient({
    id: "cccccccc-cccc-cccc-cccc-cccccccccccc", guildId: OTHER_GUILD, userId: CLIENT, clientName: "Fora", machineName: "Outra",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: "198.51.100.4", rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "mensal", startedAt: 10, expiresAt: 20, infraId: INFRA, powerStatus: "ligada", now,
  });
  repo.insertPinSession({ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", guildId: GUILD, userId: CLIENT, clientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", expiresAt: now + 1000, createdAt: now });
  repo.saveMonitorCard({ guildId: GUILD, clientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", channelId: "100000000000000077", messageId: "100000000000000088", updatedAt: now });
  repo.insertReseller({ id: RESELLER, guildId: GUILD, name: "Loja", keyHash: "ab".repeat(32), now });
  repo.insertResellerVm({ id: "ffffffff-ffff-ffff-ffff-ffffffffffff", guildId: GUILD, resellerId: RESELLER, infraId: INFRA, name: "Velha", now });
  repo.addLog({ id: "11111111-1111-1111-1111-111111111111", guildId: GUILD, actorId: ADMIN, action: "adicionar_cliente", targetUserId: CLIENT, machineName: "Velha", detail: "Cliente salvo.", now });
  repo.rememberPanel({ guildId: GUILD, channelId: "100000000000000055", messageId: "100000000000000066", now });
  repo.ensureStore(GUILD, now, { title: "IGNIX CLOUD", description: "loja", accent: 1, location: "brazilsouth", vnet: "vnet", subnet: "snet" });
  const reserved = repo.reserveOrder({
    guildId: GUILD, userId: CLIENT, sku: "t4-4", plan: "mensal", originalCents: 4990, discountCents: 0, totalCents: 4990,
    reserveExpiresAt: now + 10_000, clientName: "Ana", now,
  });
  const app = createApp({
    config,
    repo,
    infra: { configured: true, async setPower(id, desired) { powers.push({ id, desired }); return { mode: "azure", status: desired }; } },
    now: () => now,
    deliverLog() { return true; },
  });
  return { app, repo, powers, dir, now, orderId: reserved.order.id, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const admin = { id: ADMIN, guildId: GUILD, permissions: 8n, roleIds: [], owner: true };

function member(userId) {
  return {
    customId: "",
    guildId: GUILD,
    user: { id: userId },
    member: { permissions: { bitfield: userId === ADMIN ? 8n : 0n }, roles: { cache: new Map() } },
    guild: { ownerId: ADMIN },
    deferred: false,
    replied: false,
    values: [],
    client: { users: { async fetch() { throw new Error("sem discord"); } }, channels: { async fetch() { return { messages: { async delete() {} } }; } } },
    async deferUpdate() { this.deferred = true; },
    async deferReply() { this.deferred = true; },
    async editReply(body) { this.last = body; },
    async reply(body) { this.replied = true; this.last = body; },
  };
}

test("limpar clientes apaga os cadastros, guarda backup e não mexe na Azure", async () => {
  assert.equal(adminCommands().find((command) => command.name === "configurar").options.some((option) => option.name === "limpar-clientes"), true);
  const env = world();
  const deleted = [];
  try {
    const blocked = env.app.wipe.ask(GUILD, { id: "100000000000000005", guildId: GUILD, permissions: 0n, roleIds: [], owner: false }, false);
    assert.match(JSON.stringify(blocked), /administrador/);
    const asked = env.app.wipe.ask(GUILD, admin, true);
    const json = JSON.stringify(asked);
    assert.match(json, /Há \*\*2\*\*/);
    assert.match(json, /Confirmar/);
    assert.match(json, /Cancelar/);
    assert.match(json, /"style":4/);
    const id = json.match(/atlas:admin:clients:yes:([0-9a-f-]{36})/)[1];
    const stranger = await env.app.wipe.confirm(GUILD, { id: "100000000000000005", guildId: GUILD, permissions: 8n, roleIds: [], owner: true }, id);
    assert.match(JSON.stringify(stranger), /não é sua/);
    assert.equal(env.repo.countClients(GUILD), 2);
    const interaction = member(ADMIN);
    interaction.customId = `atlas:admin:clients:yes:${id}`;
    interaction.client.channels.fetch = async () => ({ messages: { async delete(messageId) { deleted.push(messageId); } } });
    await routeAdminComponent(interaction, env.app);
    assert.match(JSON.stringify(interaction.last), /2 cliente/);
    assert.equal(env.powers.length, 0);
    assert.deepEqual(deleted, ["100000000000000088"]);
    assert.equal(env.repo.countClients(GUILD), 0);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT), null);
    assert.equal(env.repo.getByOwner(GUILD, EMPTY), null);
    assert.equal(env.repo.pinSessionsForClient(GUILD, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa").length, 0);
    assert.equal(env.repo.monitorCard(GUILD, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"), null);
    assert.equal(env.repo.resellerVmsByGuild(GUILD).length, 0);
    assert.equal(env.repo.reseller(RESELLER).name, "Loja");
    assert.equal(env.repo.getByOwner(OTHER_GUILD, CLIENT).machineName, "Outra");
    assert.equal(env.repo.storeOrder(env.orderId).sku, "t4-4");
    assert.equal(env.repo.storeSettings(GUILD).title, "IGNIX CLOUD");
    assert.equal(env.repo.latestPanel(GUILD), "100000000000000055");
    assert.match(env.repo.recentActions(GUILD).map((row) => row.action).join(" "), /limpar_clientes/);
    assert.match(env.repo.recentLogs(GUILD, CLIENT, 5).map((row) => row.action).join(" "), /adicionar_cliente/);
    const backup = fs.readdirSync(env.dir).find((name) => name.startsWith("clients-wipe-"));
    const saved = JSON.parse(fs.readFileSync(path.join(env.dir, backup), "utf8"));
    assert.equal(saved.clients.find((client) => client.userId === CLIENT).infraId, INFRA);
    assert.equal(saved.clients.find((client) => client.userId === CLIENT).pinSessions.length, 1);
    assert.equal(saved.resellerVms[0].name, "Velha");
    const repeat = await env.app.wipe.confirm(GUILD, admin, id);
    assert.match(JSON.stringify(repeat), /já foi usada|expirou/);
    const again = env.app.wipe.ask(GUILD, admin, true);
    assert.match(JSON.stringify(again), /Nenhum cliente/);
  } finally {
    env.close();
  }
});

test("cancelar a limpeza de clientes não apaga ninguém", () => {
  const env = world();
  try {
    const asked = env.app.wipe.ask(GUILD, admin, true);
    const id = JSON.stringify(asked).match(/atlas:admin:clients:no:([0-9a-f-]{36})/)[1];
    const cancelled = env.app.wipe.cancel(GUILD, admin, id);
    assert.match(JSON.stringify(cancelled), /cancelada/);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).infraId, INFRA);
    assert.equal(env.powers.length, 0);
  } finally {
    env.close();
  }
});

test("cadastro sem VM é reaproveitado e cadastro com VM continua bloqueado", async () => {
  const env = world();
  try {
    const calls = [];
    env.app.provisioner = {
      async quota() { calls.push("quota"); return { ok: true }; },
      async ip() { return "/ip"; },
      async nic() { return "/nic"; },
      async vm() { return "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/Ignix/providers/Microsoft.Compute/virtualMachines/nova"; },
      async start() {},
      async readIp() { return "198.51.100.8"; },
    };
    const draftId = "12121212-1212-1212-1212-121212121212";
    env.repo.saveDraft({
      id: draftId, guildId: GUILD, actorId: ADMIN, kind: "maquina", expiresAt: Date.now() + 60_000,
      payload: { id: draftId, userId: EMPTY, username: "sem", sizeId: "t4-4", spot: true, diskMode: "premium", machineName: "ignix-sem" },
    });
    const pick = member(ADMIN);
    pick.customId = `atlas:maquina:user:${draftId}`;
    pick.values = [EMPTY];
    await routeMachineComponent(pick, env.app);
    assert.equal(JSON.stringify(pick.last).includes("já tem máquina"), false);
    const taken = member(ADMIN);
    taken.customId = `atlas:maquina:user:${draftId}`;
    taken.values = [CLIENT];
    await routeMachineComponent(taken, env.app);
    assert.match(JSON.stringify(taken.last), /já tem máquina/);
    const opened = env.app.admin.beginModal("add", GUILD, EMPTY);
    assert.equal(opened.error, undefined);
    const refused = env.app.admin.beginModal("add", GUILD, CLIENT);
    assert.match(JSON.stringify(refused.error), /já tem uma máquina/);
    const confirmationId = "13131313-1313-1313-1313-131313131313";
    env.repo.saveConfirmation({ id: confirmationId, guildId: GUILD, userId: ADMIN, clientId: ADMIN, action: "criar-maquina", expiresAt: Date.now() + 60_000 });
    env.repo.saveDraft({
      id: draftId, guildId: GUILD, actorId: ADMIN, kind: "maquina", expiresAt: Date.now() + 60_000,
      payload: { id: draftId, userId: EMPTY, username: "sem", sizeId: "t4-4", spot: true, diskMode: "premium", machineName: "ignix-sem", confirmationId },
    });
    const go = member(ADMIN);
    go.customId = `atlas:maquina:go:${draftId}`;
    await routeMachineComponent(go, env.app);
    const reused = env.repo.getByOwner(GUILD, EMPTY);
    assert.equal(reused.id, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    assert.equal(reused.machineName, "ignix-sem");
    assert.equal(reused.publicIp, "198.51.100.8");
    assert.equal(calls.includes("quota"), true);
    const blockedId = "14141414-1414-1414-1414-141414141414";
    env.repo.saveConfirmation({ id: blockedId, guildId: GUILD, userId: ADMIN, clientId: ADMIN, action: "criar-maquina", expiresAt: Date.now() + 60_000 });
    env.repo.saveDraft({
      id: "15151515-1515-1515-1515-151515151515", guildId: GUILD, actorId: ADMIN, kind: "maquina", expiresAt: Date.now() + 60_000,
      payload: { id: "15151515-1515-1515-1515-151515151515", userId: CLIENT, username: "ana", sizeId: "t4-4", spot: true, diskMode: "premium", machineName: "ignix-ana", confirmationId: blockedId },
    });
    const before = calls.length;
    const denied = member(ADMIN);
    denied.customId = "atlas:maquina:go:15151515-1515-1515-1515-151515151515";
    await routeMachineComponent(denied, env.app);
    assert.match(JSON.stringify(denied.last), /já tem máquina/);
    assert.equal(calls.length, before);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).machineName, "Velha");

    env.repo.insertClient({
      id: "16161616-1616-1616-1616-161616161616", guildId: GUILD, userId: "200000000000000004", clientName: "Casca", machineName: "",
      gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: null, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
      planType: "mensal", startedAt: 10, expiresAt: 20, infraId: null, powerStatus: "desconhecida", now: env.now,
    });
    const replaced = env.app.admin.applyStep1({
      guildId: GUILD, actor: admin, kind: "add", targetUserId: "200000000000000004",
      fields: { clientName: "Casca", machineName: "Mesa 02" },
    });
    assert.equal(JSON.stringify(replaced.payload).includes("já tem uma máquina"), false);
    const draftIdAdmin = JSON.stringify(replaced.payload).match(/atlas:admin:draft:2:([0-9a-f-]{36})/)[1];
    const saved = await env.app.admin.save(GUILD, admin, draftIdAdmin);
    assert.match(JSON.stringify(saved), /Cliente salvo/);
    assert.equal(env.repo.getByOwner(GUILD, "200000000000000004").id, "16161616-1616-1616-1616-161616161616");
    assert.equal(env.repo.getByOwner(GUILD, "200000000000000004").machineName, "Mesa 02");

    env.app.store.panel(GUILD);
    const openOrder = env.repo.reserveOrder({
      guildId: GUILD, userId: "200000000000000007", sku: "t4-4", plan: "mensal", originalCents: 4990, discountCents: 0, totalCents: 4990,
      reserveExpiresAt: env.now + 10_000, clientName: "Loja", now: env.now,
    });
    env.repo.insertClient({
      id: "17171717-1717-1717-1717-171717171717", guildId: GUILD, userId: "200000000000000007", clientName: "Loja", machineName: "",
      gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: null, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
      planType: "mensal", startedAt: 10, expiresAt: 20, infraId: "", powerStatus: "desconhecida", now: env.now,
    });
    const delivered = await env.app.store.deliver(openOrder.order.id, { vm: "ignix-loja" }, "203.0.113.50", INFRA);
    assert.equal(delivered.ok, true);
    assert.equal(env.repo.getByOwner(GUILD, "200000000000000007").id, "17171717-1717-1717-1717-171717171717");
    assert.equal(env.repo.getByOwner(GUILD, "200000000000000007").machineName, "ignix-loja");
    const busy = env.repo.reserveOrder({
      guildId: GUILD, userId: CLIENT, sku: "t4-8", plan: "mensal", originalCents: 6990, discountCents: 0, totalCents: 6990,
      reserveExpiresAt: env.now + 10_000, clientName: "Ana", now: env.now,
    });
    const kept = await env.app.store.deliver(busy.order.id, { vm: "outra" }, "203.0.113.51", INFRA);
    assert.equal(kept.ok, false);
    assert.match(kept.error, /já tem máquina/);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).machineName, "Velha");
  } finally {
    env.close();
  }
});
