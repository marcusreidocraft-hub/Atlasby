import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { routeInteraction } from "../src/bot.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const INFRA = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm1";

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-power-"));
  const repo = openDatabase(dir);
  const calls = [];
  let finish = null;
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
  });
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Mesa",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: "203.0.113.10", rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "mensal", startedAt: 1, expiresAt: 9_000_000_000_000, infraId: INFRA, powerStatus: "ligada", now: 1,
  });
  const infra = {
    configured: true,
    async setPower(_id, desired) {
      calls.push(["power", desired]);
      return new Promise((resolve) => {
        finish = () => resolve({ mode: "azure", status: desired });
      });
    },
    async restart(id) {
      calls.push(["restart", id]);
      return { mode: "azure", status: "ligada" };
    },
  };
  const app = createApp({
    config,
    repo,
    infra,
    deliverLog() { return true; },
  });
  return {
    app, repo, calls,
    release() { finish?.(); },
    close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

function powerButtons(payload) {
  return payload.components[0].toJSON().components
    .flatMap((row) => row.components ?? [])
    .filter((item) => String(item.custom_id || "").startsWith("atlas:vm:power:"));
}

function button(customId) {
  const edits = [];
  return {
    edits,
    customId,
    guildId: GUILD,
    user: { id: CLIENT },
    member: { permissions: { bitfield: 0n }, roles: { cache: new Map() } },
    guild: { ownerId: "100000000000000099" },
    deferred: false,
    replied: false,
    async deferUpdate() { this.deferred = true; },
    async deferReply() { this.deferred = true; },
    async editReply(body) { edits.push(body); },
    async reply(body) { edits.push(body); },
    isChatInputCommand: () => false,
    isButton: () => true,
    isModalSubmit: () => false,
  };
}

test("os botões de energia ficam cinza e a segunda ação é recusada", async () => {
  const env = world();
  try {
    const interaction = button("atlas:vm:power:off");
    const task = routeInteraction(interaction, env.app);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(env.calls.length, 1);
    assert.equal(interaction.edits.length, 1);
    assert.match(JSON.stringify(interaction.edits[0]), /Desligando/);
    const pending = powerButtons(interaction.edits[0]);
    assert.equal(pending.length, 3);
    assert.ok(pending.every((item) => item.disabled === true));
    assert.ok(pending.every((item) => item.style === 2));

    const second = await env.app.clients.changePower(GUILD, CLIENT, "restart");
    assert.match(JSON.stringify(second), /Já existe uma ação de energia nesta máquina/);
    assert.equal(env.calls.length, 1);
    assert.ok(powerButtons(second).every((item) => item.disabled === true));

    env.release();
    await task;
    assert.equal(interaction.edits.length, 2);
    assert.match(JSON.stringify(interaction.edits[1]), /A VM está desligada/);
    const done = powerButtons(interaction.edits[1]);
    assert.notEqual(done.find((item) => item.custom_id.endsWith(":on")).disabled, true);
    assert.equal(done.find((item) => item.custom_id.endsWith(":off")).disabled, true);
    assert.equal(done.find((item) => item.custom_id.endsWith(":restart")).disabled, true);
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).powerStatus, "desligada");

    const early = await env.app.clients.changePower(GUILD, CLIENT, "restart");
    assert.match(JSON.stringify(early), /Ligue a máquina antes de reiniciar/);
    assert.equal(env.calls.some((call) => call[0] === "restart"), false);

    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "ligada", 2);
    const restarted = await env.app.clients.changePower(GUILD, CLIENT, "restart");
    assert.match(JSON.stringify(restarted), /A VM foi reiniciada/);
    assert.equal(env.calls.at(-1)[0], "restart");
    assert.notEqual(powerButtons(restarted).find((item) => item.custom_id.endsWith(":restart")).disabled, true);
  } finally {
    env.close();
  }
});
