import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { createStoreHttp } from "../src/loja/http.js";
import { readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { alertChannelId, renderBlockAlert } from "../src/block/alert.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { applyHostsBlock, blockAction, categoryFor, hostsBlockIntact, matchDomain, matchProcess, parseNameList, sniFromClientHello } from "../src/block/policy.js";

const GUILD = "100000000000000001";
const CLIENT = "200000000000000001";
const IP = "203.0.113.10";
const INFRA = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm1";

function world(action = "shutdown") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-block-"));
  const repo = openDatabase(dir);
  const logs = [];
  const powers = [];
  const config = readConfig({
    DISCORD_TOKEN: "token",
    DISCORD_CLIENT_ID: "100000000000000003",
    ALLOWED_GUILD_IDS: GUILD,
    AGENT_SECRET: "segredo-compartilhado",
    ADMIN_LOG_CHANNEL_ID: "100000000000000008",
    BLOCK_ACTION: action,
  });
  repo.insertClient({
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", guildId: GUILD, userId: CLIENT, clientName: "Ana", machineName: "Mesa",
    gpu: "Tesla T4", vcpus: 4, ram: "28 GB", publicIp: IP, rdpUser: null, rdpPasswordCipher: null, pinCipher: null,
    planType: "mensal", startedAt: 1, expiresAt: 9_000_000_000_000, infraId: INFRA, powerStatus: "ligada", now: 1,
  });
  const app = createApp({
    config,
    repo,
    infra: {
      configured: true,
      async setPower(id, desired) {
        powers.push({ id, desired });
        return { mode: "azure", status: desired };
      },
    },
    deliverLog(_channel, payload) {
      logs.push(JSON.stringify(payload));
      return true;
    },
  });
  return { app, repo, logs, powers, close() { repo.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

function hello(hostname) {
  const name = Buffer.from(hostname);
  const list = Buffer.concat([
    Buffer.alloc(2),
    Buffer.from([0x00, (name.length >> 8) & 0xff, name.length & 0xff]),
    name,
  ]);
  list.writeUInt16BE(list.length - 2, 0);
  const ext = Buffer.concat([
    Buffer.from([0x00, 0x00, (list.length >> 8) & 0xff, list.length & 0xff]),
    list,
  ]);
  const body = Buffer.concat([
    Buffer.from([0x03, 0x03]),
    Buffer.alloc(32, 7),
    Buffer.from([0x00]),
    Buffer.from([0x00, 0x02, 0x00, 0x2f]),
    Buffer.from([0x01, 0x00]),
    Buffer.from([(ext.length >> 8) & 0xff, ext.length & 0xff]),
    ext,
  ]);
  const handshake = Buffer.alloc(4 + body.length);
  handshake[0] = 0x01;
  handshake.writeUIntBE(body.length, 1, 3);
  body.copy(handshake, 4);
  const record = Buffer.alloc(5 + handshake.length);
  record[0] = 0x16;
  record[1] = 0x03;
  record[2] = 0x01;
  record.writeUInt16BE(handshake.length, 3);
  handshake.copy(record, 5);
  return record;
}

test("a lista bloqueia site e processo e o hosts é reaplicado", () => {
  const domains = parseNameList("pornhub.com\n# comentario\n\n1337x.to");
  assert.equal(matchDomain("www.pornhub.com", domains), "pornhub.com");
  assert.equal(matchDomain("evilpornhub.com", domains), "");
  assert.equal(matchDomain("1337x.to.exemplo.com", domains), "");
  assert.equal(matchProcess("QBittorrent.exe", ["qbittorrent"]), "qbittorrent");
  assert.equal(matchProcess("steam", ["qbittorrent"]), "");
  const hosts = applyHostsBlock("127.0.0.1 localhost\r\n", domains);
  assert.equal(hostsBlockIntact(hosts, domains), true);
  const tampered = hosts.replace("127.0.0.1 pornhub.com", "127.0.0.1 liberado.exemplo");
  assert.equal(hostsBlockIntact(tampered, domains), false);
  assert.equal(hostsBlockIntact(applyHostsBlock(tampered, domains), domains), true);
  assert.equal(blockAction(""), "shutdown");
  assert.equal(blockAction("warn"), "warn");
  assert.equal(sniFromClientHello(hello("www.pornhub.com")), "www.pornhub.com");
  const shipped = fs.readFileSync(path.join(process.cwd(), "agent/blocklists/domains.txt"), "utf8");
  const processes = fs.readFileSync(path.join(process.cwd(), "agent/blocklists/processes.txt"), "utf8");
  assert.match(shipped, /^pornhub\.com$/m);
  assert.match(shipped, /^1337x\.to$/m);
  assert.match(shipped, /^fitgirl-repacks\.site$/m);
  assert.match(processes, /^qbittorrent$/m);
  assert.match(processes, /^utorrent$/m);
  assert.match(processes, /^transmission-qt$/m);
  assert.doesNotMatch(processes, /^steam$/m);
  const guard = fs.readFileSync(path.join(process.cwd(), "agent/guard.ps1"), "utf8");
  const install = fs.readFileSync(path.join(process.cwd(), "agent/install-agent.ps1"), "utf8");
  assert.match(guard, /IGNIX CLOUD BLOCK START/);
  assert.match(guard, /icacls/);
  assert.match(guard, /Stop-Process/);
  assert.match(guard, /\/agent\/v1\/violation/);
  assert.match(guard, /cpuPercent/);
  assert.match(guard, /ExecutablePath/);
  assert.match(guard, /category/);
  assert.match(install, /S-1-5-32-545:\(OI\)\(CI\)RX/);
  assert.match(install, /Ignix Cloud PC Guard/);
});

test("o aviso proibido desliga a VM e o modo de teste só avisa", async () => {
  const env = world("shutdown");
  try {
    const denied = await env.app.blocks.receive(JSON.stringify({ type: "processo", target: "qbittorrent", ip: IP }), { authorization: "Bearer outro" });
    assert.equal(denied.status, 401);
    assert.equal(env.powers.length, 0);
    const shot = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString("base64");
    const done = await env.app.blocks.receive(JSON.stringify({ type: "processo", target: "qbittorrent", ip: IP, screenshot: shot }), { authorization: "Bearer segredo-compartilhado" });
    assert.equal(done.status, 200);
    assert.equal(done.events[0].shut, true);
    assert.match(done.events[0].text, /IGNIX CLOUD desligou/);
    assert.equal(env.powers[0].desired, "desligada");
    assert.equal(env.repo.getByOwner(GUILD, CLIENT).powerStatus, "desligada");
    assert.match(env.logs.join("\n"), /bloqueio/);
    assert.equal(env.logs.join("\n").includes(shot), false);
    const again = await env.app.blocks.receive(JSON.stringify({ type: "processo", target: "qbittorrent", ip: IP }), { authorization: "Bearer segredo-compartilhado" });
    assert.equal(again.events.length, 0);
    assert.equal(env.powers.length, 1);
    const missing = await env.app.blocks.receive(JSON.stringify({ type: "dominio", target: "pornhub.com", ip: "198.51.100.9" }), { authorization: "Bearer segredo-compartilhado" });
    assert.equal(missing.status, 404);
  } finally {
    env.close();
  }

  const testMode = world("warn");
  try {
    const warned = await testMode.app.blocks.receive(JSON.stringify({ type: "dominio", target: "1337x.to", ip: IP }), { authorization: "Bearer segredo-compartilhado" });
    assert.equal(warned.events[0].shut, false);
    assert.match(warned.events[0].text, /continua ligada/);
    assert.equal(testMode.powers.length, 0);
    assert.equal(testMode.repo.getByOwner(GUILD, CLIENT).powerStatus, "ligada");
  } finally {
    testMode.close();
  }

  const server = createStoreHttp(async () => 200, {
    blocks: async (raw, headers) => {
      const result = await world("warn").app.blocks.receive(raw, headers, IP);
      return result.status;
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/agent/v1/violation`, {
      method: "POST",
      headers: { authorization: "Bearer segredo-compartilhado", "content-type": "application/json" },
      body: JSON.stringify({ type: "dominio", target: "pornhub.com", ip: IP }),
    });
    assert.equal(response.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("o alerta mostra a máquina, a categoria e os botões de admin", async () => {
  assert.equal(categoryFor("www.pornhub.com", "dominio"), "porn");
  assert.equal(categoryFor("1337x.to", "dominio"), "torrent");
  assert.equal(categoryFor("fitgirl-repacks.site", "dominio"), "piracy");
  assert.equal(categoryFor("qbittorrent", "processo"), "torrent");
  assert.equal(categoryFor("hydralauncher", "processo"), "piracy");
  assert.equal(adminCommands().find((command) => command.name === "configurar").options.some((option) => option.name === "canal-alertas"), true);
  const env = world("shutdown");
  try {
    const actor = { id: "100000000000000009", guildId: GUILD, permissions: 8n, roleIds: [], owner: true };
    env.app.admin.updateSettings(GUILD, actor, { alertChannelId: "100000000000000021" });
    env.app.admin.updateSettings(GUILD, actor, { logChannelId: "100000000000000022" });
    assert.equal(env.repo.getSettings(GUILD).alertChannelId, "100000000000000021");
    assert.equal(alertChannelId(env.repo.getSettings(GUILD), env.app.config), "100000000000000021");
    assert.equal(alertChannelId({ alertChannelId: "" }, { alertChannelId: "100000000000000033" }), "100000000000000033");
    const shot = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const done = await env.app.blocks.receive(JSON.stringify({
      type: "processo",
      target: "qbittorrent",
      path: "C:\\Program Files\\qBittorrent\\qbittorrent.exe",
      category: "torrent",
      at: "2026-12-03T19:22:00.000Z",
      ip: IP,
      machine: { cpu: "Xeon", cpuPercent: 81, ramTotalMb: 32768, ramUsedMb: 12000, diskTotalGb: 512, diskFreeGb: 200, gpu: "Tesla T4", os: "Windows 11", hostname: "mesa", uptimeSeconds: 90000, region: "brazilsouth", size: "Standard_NC4as_T4_v3" },
    }), { authorization: "Bearer segredo-compartilhado" });
    const view = renderBlockAlert({ ...done.events[0], image: shot });
    const json = JSON.stringify(view);
    assert.match(json, /<@200000000000000001>/);
    assert.match(json, /brazilsouth/);
    assert.match(json, /81%/);
    assert.match(json, /torrent/);
    assert.match(json, /qbittorrent\.exe/);
    assert.match(json, /VM desligada/);
    assert.match(json, /atlas:alert:on:/);
    assert.match(json, /atlas:alert:history:/);
    assert.match(json, /atlas:alert:ban:/);
    assert.match(json, /Ligar de novo/);
    assert.equal(view.files[0].name, "tela.jpg");
    const history = env.app.admin.history(GUILD, actor, env.repo.getByOwner(GUILD, CLIENT).id);
    assert.match(JSON.stringify(history), /bloqueio/);
  } finally {
    env.close();
  }
});
