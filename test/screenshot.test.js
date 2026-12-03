import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { createSunshineAgent, imageKind } from "../src/services/sunshine.js";
import { renderStatusPng, statusScreenSvg } from "../src/services/vm-card.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const ADMIN = "100000000000000009";
const IP = "203.0.113.10";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

function world(screenshot) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-shot-"));
  const repo = openDatabase(dir);
  const logs = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    AGENT_SECRET: "segredo-compartilhado",
    ADMIN_ROLE_IDS: "100000000000000061",
    ADMIN_LOG_CHANNEL_ID: "100000000000000008",
  });
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Mesa",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: IP, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "mensal", startedAt: 1, expiresAt: 9_000_000_000_000, infraId: "", powerStatus: "ligada", now: 1,
  });
  const app = createApp({
    config,
    repo,
    infra: { configured: false, async readPower() { return { mode: "manual", status: null, reason: "unconfigured" }; } },
    sunshine: screenshot,
    deliverLog(_channel, payload) {
      logs.push(JSON.stringify(payload));
      return true;
    },
  });
  return { app, repo, logs, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("o cliente pede o JPEG autenticado e recusa tela ausente", async () => {
  assert.equal(imageKind(JPEG), "image/jpeg");
  const calls = [];
  const agent = createSunshineAgent({
    secret: "segredo-compartilhado",
    fetchImpl: async (url, options) => {
      calls.push({ url, authorization: options.headers.authorization });
      if (url.endsWith("/screenshot") && calls.length === 1) {
        return {
          ok: true,
          headers: { get: (name) => (name === "content-type" ? "image/jpeg" : "") },
          async arrayBuffer() { return JPEG; },
        };
      }
      return {
        ok: false,
        headers: { get: () => "application/json" },
        async json() { return { ok: false, error: "sem tela" }; },
      };
    },
  });
  const shot = await agent.screenshot(IP);
  assert.equal(shot.ok, true);
  assert.equal(shot.type, "image/jpeg");
  assert.equal(calls[0].url, "http://203.0.113.10:7474/screenshot");
  assert.equal(calls[0].authorization, "Bearer segredo-compartilhado");
  const missing = await agent.screenshot(IP);
  assert.equal(missing.error, "noscreen");
  assert.equal((await createSunshineAgent({ secret: "" }).screenshot(IP)).error, "unconfigured");
});

test("o agente abre a captura na sessão e sempre devolve uma imagem", async () => {
  const root = process.cwd();
  const agent = fs.readFileSync(path.join(root, "agent/agent.ps1"), "utf8");
  const capture = fs.readFileSync(path.join(root, "agent/capture.ps1"), "utf8");
  const install = fs.readFileSync(path.join(root, "agent/install-agent.ps1"), "utf8");
  assert.match(agent, /WTSQueryUserToken/);
  assert.match(agent, /CreateProcessAsUser/);
  assert.match(agent, /winsta0\\default/);
  assert.match(agent, /winsta0\\Winlogon/);
  assert.match(agent, /X-Ignix-Screen/);
  assert.match(agent, /Nenhum usuário logado/);
  assert.match(agent, /Tela bloqueada/);
  assert.match(agent, /FromArgb\(124, 58, 237\)/);
  assert.match(agent, /\$state -ne 4/);
  assert.match(agent, /tscon\.exe/);
  assert.doesNotMatch(agent, /logoff|rwinsta/i);
  assert.doesNotMatch(agent, /CopyFromScreen/);
  assert.match(capture, /CopyFromScreen/);
  assert.match(capture, /\$Desktop/);
  assert.match(capture, /screenshot\.blank/);
  assert.match(install, /sessões já abertas/);
  assert.match(install, /-Desktop user/);
  const svg = statusScreenSvg({ hostname: "VM-1", reason: "Tela bloqueada", time: "2026-12-03 22:00:00", cpu: "3%", ram: "1024 MB de 16384 MB" });
  assert.match(svg, /IGNIX CLOUD/);
  assert.match(svg, /#7c3aed/);
  assert.match(svg, /VM-1/);
  assert.match(svg, /Tela bloqueada/);
  const png = await renderStatusPng({ hostname: "VM-1", reason: "Nenhum usuário logado", time: "2026-12-03 22:00:00", cpu: "3%", ram: "1024 MB de 16384 MB" });
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
});

test("só administrador recebe o print da VM", async () => {
  const calls = [];
  const sunshine = {
    configured: true,
    async screenshot(ip) {
      calls.push(ip);
      return { ok: true, bytes: JPEG, type: "image/jpeg" };
    },
  };
  const env = world(sunshine);
  try {
    assert.equal(adminCommands().some((command) => command.name === "tela"), true);
    const stranger = await env.app.admin.screen(GUILD, { id: "100000000000000077", guildId: GUILD, permissions: 0n, roleIds: [], owner: false }, CLIENT);
    assert.match(JSON.stringify(stranger), /administrador/);
    assert.equal(calls.length, 0);

    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "desligada", 2);
    const off = await env.app.admin.screen(GUILD, { id: ADMIN, guildId: GUILD, permissions: 8n, roleIds: [], owner: true }, CLIENT);
    assert.match(JSON.stringify(off), /desligada/);
    assert.equal(calls.length, 0);

    env.repo.updatePower("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "ligada", 3);
    const view = await env.app.admin.screen(GUILD, { id: ADMIN, guildId: GUILD, permissions: 8n, roleIds: [], owner: true }, CLIENT);
    assert.equal(calls[0], IP);
    assert.match(JSON.stringify(view), /IGNIX CLOUD/);
    assert.match(JSON.stringify(view), /attachment:\/\/tela\.jpg/);
    assert.equal(view.files[0].name, "tela.jpg");
    assert.equal(env.logs.some((line) => line.includes("tela")), true);
    assert.equal(env.logs.join("\n").includes(JPEG.toString("base64")), false);

    sunshine.screenshot = async () => ({ ok: false, error: "noscreen" });
    const none = await env.app.admin.screen(GUILD, { id: ADMIN, guildId: GUILD, permissions: 8n, roleIds: [], owner: true }, CLIENT);
    assert.match(JSON.stringify(none), /Sem área de trabalho/);
    assert.equal(none.files[0].name, "tela.png");
    assert.equal(none.files[0].attachment[0], 0x89);
    const guide = fs.readFileSync(path.join(process.cwd(), "agent/LEIA-ME.md"), "utf8");
    assert.match(guide, /GET \/screenshot/);
    assert.match(guide, /desconectar o RDP/i);
  } finally {
    env.close();
  }
});
