import { PermissionFlagsBits } from "discord.js";
import { attendanceOf } from "../loja/attendance.js";
import { dayModal, messagesModal, renderOfficeNotice, renderOfficePanel } from "./panel.js";
import {
  LOCK_PERMISSIONS,
  activeOverride,
  desiredState,
  isPermissionError,
  nextChange,
  officeOf,
  parseDayInput,
  permissionErrorText,
  ticketClosedNotice,
} from "./schedule.js";

const MASK = LOCK_PERMISSIONS.reduce((bits, name) => bits | PermissionFlagsBits[name], 0n);

function saveOffice(repo, guildId, office, now) {
  const current = repo.getSettings(guildId);
  repo.saveSettings(guildId, { ...current, ticket: { ...current.ticket, office } }, now);
  return office;
}

function expireOverride(office, now) {
  if (!office.override) return office;
  if (office.overrideUntil && now >= office.overrideUntil) return { ...office, override: "", overrideUntil: 0 };
  return office;
}

function bitfield(value) {
  return BigInt(value?.bitfield ?? value ?? 0);
}

function readBits(overwrite) {
  const allow = bitfield(overwrite?.allow);
  const deny = bitfield(overwrite?.deny);
  const bits = {};
  for (const name of LOCK_PERMISSIONS) {
    const flag = PermissionFlagsBits[name];
    if ((allow & flag) === flag) bits[name] = true;
    else if ((deny & flag) === flag) bits[name] = false;
    else bits[name] = null;
  }
  return bits;
}

function onlyLockBits(overwrite) {
  const allow = bitfield(overwrite?.allow);
  const deny = bitfield(overwrite?.deny);
  return (allow & ~MASK) === 0n && (deny & ~MASK) === 0n;
}

function snapshot(channel, roleId) {
  const overwrite = channel.permissionOverwrites?.cache?.get?.(roleId);
  if (!overwrite) return { existed: false, bits: {} };
  return { existed: true, bits: readBits(overwrite) };
}

async function editLock(channel, roleId, mode) {
  const patch = {};
  for (const name of LOCK_PERMISSIONS) patch[name] = mode === "allow";
  await channel.permissionOverwrites.edit(roleId, patch);
}

async function restoreLock(channel, roleId, previous) {
  const overwrite = channel.permissionOverwrites?.cache?.get?.(roleId);
  if (!previous?.existed) {
    if (!overwrite || onlyLockBits(overwrite)) {
      if (overwrite) await channel.permissionOverwrites.delete(roleId);
      return;
    }
    const patch = {};
    for (const name of LOCK_PERMISSIONS) patch[name] = null;
    await channel.permissionOverwrites.edit(roleId, patch);
    return;
  }
  await channel.permissionOverwrites.edit(roleId, previous.bits);
}

export function createOffice({ repo, config, audit, now = () => Date.now() }) {
  function current(guildId) {
    const office = officeOf(repo.getSettings(guildId));
    return { ...office, desk: expireOverride(office.desk, now()), chat: expireOverride(office.chat, now()) };
  }

  function staffIds(guildId) {
    return attendanceOf(repo, config, guildId).staffRoleIds || [];
  }

  async function note(guildId, detail) {
    await audit?.record?.({ guildId, actorId: "sistema", action: "horario", detail: String(detail).slice(0, 500) }).catch(() => {});
  }

  async function sendNotice(channel, message) {
    const payload = renderOfficeNotice(message);
    await channel.send({ components: payload.components, flags: payload.flags, allowedMentions: { parse: [] } });
  }

  async function syncGuild(guild, { botId = "", send = sendNotice } = {}) {
    const guildId = guild.id;
    let office = current(guildId);
    const chat = office.chat;
    const want = desiredState(chat, new Date(now()));
    const previous = chat.applied;
    const staff = new Set(staffIds(guildId));
    const blocks = chat.roleIds.filter((id) => !staff.has(id));
    const skipped = chat.roleIds.filter((id) => staff.has(id));
    const targets = new Map();
    if (want === "closed") {
      for (const channelId of chat.channelIds) {
        for (const roleId of blocks) targets.set(`${channelId}:${roleId}`, { channelId, roleId, mode: "deny" });
        for (const roleId of staff) targets.set(`${channelId}:${roleId}`, { channelId, roleId, mode: "allow" });
        if (botId) targets.set(`${channelId}:${botId}`, { channelId, roleId: botId, mode: "allow" });
      }
    }
    const errors = [];
    const locks = repo.officeLocks(guildId);
    for (const lock of locks) {
      if (targets.has(`${lock.channelId}:${lock.roleId}`)) continue;
      let missingPermission = false;
      const channel = await guild.channels.fetch(lock.channelId).catch((error) => {
        missingPermission = isPermissionError(error);
        if (missingPermission) errors.push(permissionErrorText(lock.channelId));
        return null;
      });
      if (!channel?.permissionOverwrites) {
        if (!missingPermission) repo.deleteOfficeLock(guildId, lock.channelId, lock.roleId);
        continue;
      }
      try {
        await restoreLock(channel, lock.roleId, lock.previous);
      } catch (error) {
        if (isPermissionError(error)) errors.push(permissionErrorText(channel.name || lock.channelId));
        else errors.push(`Não consegui restaurar #${channel.name || lock.channelId}.`);
        continue;
      }
      repo.deleteOfficeLock(guildId, lock.channelId, lock.roleId);
    }
    const reapply = previous !== want;
    for (const target of targets.values()) {
      const channel = await guild.channels.fetch(target.channelId).catch((error) => {
        if (isPermissionError(error)) errors.push(permissionErrorText(target.channelId));
        return null;
      });
      if (!channel?.permissionOverwrites) continue;
      const existing = repo.officeLock(guildId, target.channelId, target.roleId);
      if (!existing) {
        repo.saveOfficeLock({
          guildId,
          channelId: target.channelId,
          roleId: target.roleId,
          previous: { ...snapshot(channel, target.roleId), mode: target.mode },
        });
      }
      if (existing && !reapply) continue;
      try {
        await editLock(channel, target.roleId, target.mode);
      } catch (error) {
        if (!existing) repo.deleteOfficeLock(guildId, target.channelId, target.roleId);
        if (isPermissionError(error)) errors.push(permissionErrorText(channel.name || target.channelId));
        else errors.push(`Não consegui alterar #${channel.name || target.channelId}.`);
      }
    }
    if (chat.announce && previous !== want) {
      const message = want === "closed" ? chat.closeMessage : previous === "closed" ? chat.openMessage : "";
      if (message) {
        for (const channelId of chat.channelIds) {
          const channel = await guild.channels.fetch(channelId).catch(() => null);
          if (!channel?.send) continue;
          try {
            await send(channel, message);
          } catch (error) {
            if (isPermissionError(error)) errors.push(permissionErrorText(channel.name || channelId));
          }
        }
      }
    }
    office = { ...office, chat: { ...chat, applied: want } };
    saveOffice(repo, guildId, office, now());
    if (previous !== want || errors.length || skipped.length) {
      const state = want === "closed" ? "Canais fechados." : "Canais abertos.";
      const staffNote = skipped.length ? " Cargos da equipe não foram bloqueados." : "";
      const problem = errors.length ? ` ${[...new Set(errors)].join(" ")}` : "";
      if (previous !== want || errors.length) await note(guildId, `${state}${staffNote}${problem}`);
    }
    return { office, errors: [...new Set(errors)], skipped };
  }

  function panel(guildId, notes = []) {
    return renderOfficePanel(repo.getSettings(guildId), config.panelColor, now(), notes);
  }

  async function mutate(guild, recipe, botId) {
    const office = recipe(current(guild?.id));
    saveOffice(repo, guild.id, office, now());
    if (!guild?.channels) return { payload: panel(guild.id) };
    const result = await syncGuild(guild, { botId });
    return { payload: panel(guild.id, result.errors) };
  }

  return {
    panel,
    dayModal(guildId, kind, dayId) {
      const office = current(guildId);
      return dayModal(kind, dayId, kind === "chat" ? office.chat : office.desk);
    },
    messagesModal(guildId) {
      return messagesModal(current(guildId).chat);
    },
    closedTicketNotice(guildId) {
      return ticketClosedNotice(current(guildId), new Date(now()));
    },
    async setPage(guild, view, botId) {
      return mutate(guild, (office) => ({ ...office, view: view === "chat" ? "chat" : "desk" }), botId);
    },
    async toggle(guild, kind, botId) {
      return mutate(guild, (office) => {
        const clock = office[kind];
        const next = clock.enabled
          ? { ...clock, enabled: false, override: "", overrideUntil: 0 }
          : { ...clock, enabled: true };
        return { ...office, view: kind, [kind]: next };
      }, botId);
    },
    async toggleAnnounce(guild, botId) {
      return mutate(guild, (office) => ({ ...office, view: "chat", chat: { ...office.chat, announce: !office.chat.announce } }), botId);
    },
    async setChannels(guild, channelIds, botId) {
      return mutate(guild, (office) => ({ ...office, view: "chat", chat: { ...office.chat, channelIds } }), botId);
    },
    async setRoles(guild, roleIds, botId) {
      return mutate(guild, (office) => ({ ...office, view: "chat", chat: { ...office.chat, roleIds } }), botId);
    },
    async setDay(guild, kind, dayId, openRaw, closeRaw, botId) {
      const parsed = parseDayInput(openRaw, closeRaw);
      if (!parsed.ok) return { payload: panel(guild.id, [parsed.error]) };
      return mutate(guild, (office) => {
        const clock = office[kind];
        return { ...office, view: kind, [kind]: { ...clock, days: { ...clock.days, [Number(dayId)]: parsed.rule } } };
      }, botId);
    },
    async setMessages(guild, closeMessage, openMessage, botId) {
      return mutate(guild, (office) => ({
        ...office,
        view: "chat",
        chat: {
          ...office.chat,
          closeMessage: String(closeMessage || office.chat.closeMessage).slice(0, 500),
          openMessage: String(openMessage || office.chat.openMessage).slice(0, 500),
        },
      }), botId);
    },
    async override(guild, kind, mode, botId) {
      return mutate(guild, (office) => {
        const clock = office[kind];
        const until = nextChange({ ...clock, override: "", overrideUntil: 0 }, new Date(now()));
        return { ...office, view: kind, [kind]: { ...clock, enabled: true, override: mode, overrideUntil: until } };
      }, botId);
    },
    syncGuild,
    async tick(client) {
      for (const guildId of config.allowedGuildIds || []) {
        const guild = await client.guilds?.fetch?.(guildId).catch(() => null);
        if (!guild) continue;
        await syncGuild(guild, { botId: client.user?.id || "" }).catch((error) => {
          console.warn(`Horário: ${error?.code || "erro"}`);
        });
      }
    },
  };
}
