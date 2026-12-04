import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { openDatabase } from "../src/db/database.js";
import { attendanceOf, canAttend, renderAttendance, ticketOverwrites } from "../src/loja/attendance.js";
import { renderTicketWelcome } from "../src/tickets/panel.js";

const GUILD = "100000000000000001";
const STAFF = "111111111111111111";
const EXTRA = "222222222222222222";
const ADMIN_ROLE = "333333333333333333";

test("os cargos da equipe veem o ticket e o administrador continua entrando", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-staff-"));
  const repo = openDatabase(dir);
  try {
    repo.saveSettings(GUILD, {
      supportUrl: "",
      logChannelId: "",
      supportRoleId: STAFF,
      ticketCategoryId: "",
      emoji: {},
      ticket: { staffRoleIds: [STAFF, EXTRA] },
    }, 1);
    const desk = attendanceOf(repo, { adminRoleIds: [ADMIN_ROLE], adminLogChannelId: "" }, GUILD);
    assert.deepEqual(desk.ticketRoleIds, [STAFF, EXTRA]);
    assert.deepEqual(desk.staffRoleIds, [STAFF, EXTRA, ADMIN_ROLE]);
    const overwrites = ticketOverwrites({
      everyoneId: "100000000000000010",
      userId: "100000000000000011",
      botId: "100000000000000012",
      staffRoleIds: desk.staffRoleIds,
    });
    for (const roleId of [STAFF, EXTRA]) {
      const row = overwrites.find((item) => item.id === roleId);
      assert.ok(row.allow.includes(PermissionFlagsBits.ViewChannel));
      assert.ok(row.allow.includes(PermissionFlagsBits.SendMessages));
      assert.ok(row.allow.includes(PermissionFlagsBits.ReadMessageHistory));
    }
    const config = { adminRoleIds: [] };
    assert.equal(canAttend({ id: "1", owner: false, permissions: 0n, roleIds: [EXTRA] }, config, desk), true);
    assert.equal(canAttend({ id: "2", owner: false, permissions: 0n, roleIds: ["100000000000000099"] }, config, desk), false);
    assert.equal(canAttend({ id: "3", owner: false, permissions: 8n, roleIds: [] }, config, desk), true);
    const welcome = JSON.stringify(renderTicketWelcome({
      userId: "100000000000000011",
      category: "compra",
      number: 4,
      reason: "Pedido",
    }, {}, desk.ticketRoleIds));
    assert.equal((welcome.match(new RegExp(STAFF, "g")) || []).length, 1);
    assert.equal((welcome.match(new RegExp(EXTRA, "g")) || []).length, 1);
    const panel = JSON.stringify(renderAttendance(repo.getSettings(GUILD), 1));
    assert.match(panel, /"max_values":10/);
    assert.match(panel, new RegExp(`<@&${STAFF}>`));
    assert.match(panel, new RegExp(`<@&${EXTRA}>`));
  } finally {
    repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
