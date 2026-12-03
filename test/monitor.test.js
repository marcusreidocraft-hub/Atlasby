import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { renderMonitorCard } from "../src/monitor/panel.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const CHANNEL = "100000000000000077";
const IP = "203.0.113.10";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mon-"));
  const repo = openDatabase(dir);
  const calls = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    AGENT_SECRET: "segredo",
    MONITOR_CHANNEL_ID: CHANNEL,
    MONITOR_INTERVAL_SECONDS: "120",
  });
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Mesa",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: IP, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "mensal", startedAt: 1, expiresAt: 9_000_000_000_000, infraId: "", powerStatus: "ligada", now: 1,
  });
  const sunshine = {
    configured: true,
    async stats() {
      calls.push("stats");
      return { ok: true, machine: { cpu: "Xeon", cpuPercent: 12, ramUsedMb: 4096, ramTotalMb: 16384, diskFreeGb: 180, diskTotalGb: 512, uptimeSeconds: 7200 } };
    },
    async screenshot() {
      calls.push("shot");
      return { ok: true, bytes: JPEG, type: "image/jpeg" };
    },
  };
  const app = createApp({ config, repo, infra: { configured: false }, sunshine, deliverLog() { return true; } });
  return { app, repo, calls, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function discord() {
  const sent = [];
  const edited = [];
  return {
    sent,
    edited,
    async edit(channelId, messageId, payload) {
      if (messageId === "apagada") {
        const error = new Error("unknown");
        error.code = 10008;
        throw error;
      }
      edited.push({ channelId, messageId, payload });
      return true;
    },
    async send(channelId, payload) {
      sent.push({ channelId, payload });
      return { id: `m-${sent.length}` };
    },
  };
}

test("o cartão do monitoramento é roxo e a VM offline não pede print", () => {
  assert.equal(readConfig({}).monitorIntervalMs, 120_000);
  assert.equal(readConfig({ MONITOR_INTERVAL_SECONDS: "15" }).monitorIntervalMs, 30_000);
  const card = renderMonitorCard({
    client: { userId: CLIENT, machineName: "Mesa", planType: "mensal", publicIp: IP },
    machine: { cpuPercent: 12, ramUsedMb: 4096, ramTotalMb: 16384, diskFreeGb: 180, diskTotalGb: 512, uptimeSeconds: 7200 },
    at: Date.parse("2026-12-03T19:26:00.000Z"),
    image: JPEG,
  });
  const json = JSON.stringify(card);
  assert.equal(card.components[0].toJSON().accent_color, 0x7c3aed);
  assert.match(json, /IGNIX CLOUD/);
  assert.match(json, new RegExp(`<@${CLIENT}>`));
  assert.match(json, /Mensal/);
  assert.match(json, /12%/);
  assert.match(json, /attachment:\/\/tela\.jpg/);
  const offline = renderMonitorCard({
    client: { userId: CLIENT, machineName: "Mesa", planType: "mensal", publicIp: IP },
    offline: true,
    at: Date.now(),
  });
  assert.match(JSON.stringify(offline), /offline/i);
  assert.equal(offline.files, undefined);
  const quiet = renderMonitorCard({
    client: { userId: CLIENT, machineName: "Mesa", planType: "mensal", publicIp: IP },
    machine: { cpuPercent: 4, ramUsedMb: 1024, ramTotalMb: 16384 },
    noScreen: true,
    at: Date.now(),
    image: JPEG,
  });
  const quietJson = JSON.stringify(quiet);
  assert.match(quietJson, /online, sem tela/);
  assert.doesNotMatch(quietJson, /offline/i);
  assert.match(quietJson, /attachment:\/\/tela\.jpg/);
  assert.match(fs.readFileSync(path.join(process.cwd(), "agent/agent.ps1"), "utf8"), /\/stats/);
  assert.equal(adminCommands().find((command) => command.name === "configurar").options.some((option) => option.name === "monitoramento"), true);
});

test("o ciclo edita a mensagem da VM e espera entre uma e outra", async () => {
  const env = world();
  const actor = { id: "100000000000000009", guildId: GUILD, permissions: 8n, roleIds: [], owner: true };
  const channel = discord();
  try {
    const idle = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(idle.updated, 0);
    assert.equal(env.calls.length, 0);
    env.app.admin.updateSettings(GUILD, actor, { monitorEnabled: true });
    const first = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(first.updated, 1);
    assert.deepEqual(env.calls, ["stats", "shot"]);
    assert.equal(channel.sent.length, 1);
    assert.equal(channel.edited.length, 0);
    const second = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(second.updated, 1);
    assert.equal(channel.sent.length, 1);
    assert.equal(channel.edited.length, 1);
    assert.equal(channel.edited[0].messageId, "m-1");
    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "desligada", 2);
    const off = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(off.updated, 1);
    assert.equal(env.calls.length, 4);
    assert.match(JSON.stringify(channel.edited.at(-1).payload), /offline/i);
    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "ligada", 3);
    const quietAgent = {
      configured: true,
      async stats() {
        env.calls.push("stats");
        return { ok: true, machine: { hostname: "mesa", cpuPercent: 4, ramUsedMb: 1024, ramTotalMb: 16384, diskFreeGb: 10, diskTotalGb: 512, uptimeSeconds: 60 } };
      },
      async screenshot() {
        env.calls.push("shot");
        return { ok: true, bytes: JPEG, type: "image/jpeg", screen: "status" };
      },
    };
    const { createMonitor } = await import("../src/monitor/cycle.js");
    const monitor = createMonitor({ config: { monitorChannelId: CHANNEL }, repo: env.repo, sunshine: quietAgent, now: () => Date.parse("2026-12-03T22:00:00.000Z") });
    const quiet = await monitor.cycle(channel, async () => {});
    assert.equal(quiet.updated, 1);
    const quietPayload = JSON.stringify(channel.edited.at(-1).payload);
    assert.match(quietPayload, /online, sem tela/);
    assert.match(quietPayload, /attachment:\/\/tela\.jpg/);
    quietAgent.screenshot = async () => ({ ok: false, error: "noscreen" });
    const missing = await monitor.cycle(channel, async () => {});
    assert.equal(missing.updated, 1);
    const missingPayload = channel.edited.at(-1).payload;
    assert.match(JSON.stringify(missingPayload), /online, sem tela/);
    assert.equal(missingPayload.files[0].name, "tela.png");
    env.repo.saveMonitorCard({ guildId: GUILD, clientId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", channelId: CHANNEL, messageId: "apagada", updatedAt: 1 });
    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "ligada", 3);
    const replaced = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(replaced.updated, 1);
    assert.equal(channel.sent.length, 2);
    let release;
    const held = env.app.monitor.cycle(channel, () => new Promise((resolve) => { release = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const skipped = await env.app.monitor.cycle(channel, async () => {});
    assert.equal(skipped.skipped, true);
    release();
    await held;
  } finally {
    env.close();
  }
});
