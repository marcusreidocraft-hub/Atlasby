import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ButtonStyle } from "discord.js";
import { openDatabase } from "../src/db/database.js";
import { adminCommands } from "../src/commands/admin/commands.js";
import { purgeOpenTickets, renderPurgeConfirm } from "../src/tickets/purge.js";

const GUILD = "100000000000000001";

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-purge-"));
  const repo = openDatabase(dir);
  return {
    dir,
    repo,
    close() {
      repo.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("só administrador apaga todos os tickets, com confirmação e sem órfão", async () => {
  const command = adminCommands().find((item) => item.name === "tickets");
  assert.deepEqual(command.options.map((item) => item.name), ["limpar"]);
  const panel = renderPurgeConfirm(2, 0x111111);
  const raw = JSON.stringify(panel);
  assert.match(raw, /2/);
  assert.match(raw, /Apagar todos/);
  assert.match(raw, /atlas:ticket:purge:yes/);
  assert.match(raw, /"style":4/);
  assert.equal(ButtonStyle.Danger, 4);

  const env = world();
  const pending = env.repo.openSupportTicket({ guildId: GUILD, userId: "200000000000000002", category: "compra", reason: "Pedido", orderId: "order-pending", now: 1 });
  const done = env.repo.openSupportTicket({ guildId: GUILD, userId: "200000000000000003", category: "suporte", reason: "Ajuda", orderId: "order-done", now: 2 });
  env.repo.patchSupportTicket(pending.id, { channelId: "channel-pending", voiceId: "voice-pending" });
  env.repo.patchSupportTicket(done.id, { channelId: "channel-done" });
  const orders = {
    "order-pending": { id: "order-pending", status: "aguardando_pagamento" },
    "order-done": { id: "order-done", status: "entregue" },
  };
  const closed = [];
  const deleted = [];
  const transcripts = [];
  const store = {
    order(id) { return orders[id]; },
    async close(_guildId, _actorId, orderId) {
      closed.push(orderId);
      orders[orderId].status = "cancelado";
    },
  };
  const channel = (id) => ({
    id,
    messages: { async fetch() { return new Map([["1", { author: { username: "Ana" }, content: "oi" }]]); } },
    async delete() { deleted.push(id); },
  });
  const client = {
    channels: {
      async fetch(id) {
        return { async send(body) { transcripts.push({ id, body }); } };
      },
    },
  };
  const outsider = await purgeOpenTickets({
    guildId: GUILD,
    repo: env.repo,
    store,
    config: { adminRoleIds: [] },
    actor: { id: "9", permissions: 0n, roleIds: [], owner: false },
    client,
    logChannelId: "logs",
    accent: 1,
    fetchChannel: async (id) => channel(id),
  });
  assert.equal(outsider.denied, true);
  assert.equal(env.repo.listOpenSupportTickets(GUILD).length, 2);

  const result = await purgeOpenTickets({
    guildId: GUILD,
    repo: env.repo,
    store,
    config: { adminRoleIds: [] },
    actor: { id: "1", permissions: 8n, roleIds: [], owner: false },
    client,
    logChannelId: "logs",
    accent: 1,
    fetchChannel: async (id) => channel(id),
  });
  assert.equal(result.removed, 2);
  assert.equal(env.repo.listOpenSupportTickets(GUILD).length, 0);
  assert.equal(env.repo.supportTicket(pending.id), null);
  assert.deepEqual(closed, ["order-pending"]);
  assert.equal(orders["order-done"].status, "entregue");
  assert.deepEqual(deleted.sort(), ["channel-done", "channel-pending", "voice-pending"]);
  assert.equal(transcripts.length, 2);
  const html = transcripts[0].body.files[0].attachment.toString("utf8");
  assert.match(html, /Ana/);
  assert.match(html, /oi/);
  assert.match(html, /IGNIX CLOUD/);
  env.close();
});
