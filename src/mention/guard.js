import { ContainerBuilder, TextDisplayBuilder } from "discord.js";
import { V2 } from "../panels/ui.js";
import { DEFAULT_PROTECTED_USER_ID } from "../config.js";
import { attendanceOf } from "../loja/attendance.js";

export const MENTION_MUTE_MS = 30 * 60 * 1000;
export const MENTION_WARN_MS = 10_000;
const SNOWFLAKE = /^\d{17,20}$/;

export function ownerIdFromApplication(application) {
  const owner = application?.owner;
  if (!owner) return "";
  if (owner.ownerId && SNOWFLAKE.test(String(owner.ownerId))) return String(owner.ownerId);
  if (owner.id && SNOWFLAKE.test(String(owner.id))) return String(owner.id);
  return "";
}

export function protectedIdsOf({ config, settings, applicationOwnerId = "" }) {
  const stored = Array.isArray(settings?.ticket?.protectedUserIds) ? settings.ticket.protectedUserIds : [];
  return [...new Set([DEFAULT_PROTECTED_USER_ID, applicationOwnerId, ...(config?.protectedUserIds || []), ...stored].map((id) => String(id || "").trim()).filter((id) => SNOWFLAKE.test(id)))];
}

export function mentionedProtected(message, protectedIds) {
  const users = message?.mentions?.users;
  const repliedId = String(message?.mentions?.repliedUser?.id || "");
  return protectedIds.filter((id) => {
    const inUsers = Boolean(users && (typeof users.has === "function" ? users.has(id) : users[id]));
    return inUsers || repliedId === id;
  });
}

export function mentionExempt({ authorId, bot, protectedIds, permissions, roleIds, staffRoleIds, guildOwnerId }) {
  if (bot) return true;
  if (guildOwnerId && authorId === guildOwnerId) return true;
  if (protectedIds.includes(authorId)) return true;
  try {
    if ((BigInt(permissions ?? 0) & 8n) === 8n) return true;
  } catch { /* permissão ilegível */ }
  return (roleIds || []).some((id) => (staffRoleIds || []).includes(id));
}

export function nextMentionStrike(previous, now, windowMs) {
  const active = previous && now - previous.updatedAt <= windowMs ? previous.count : 0;
  if (active >= 1) return { action: "mute", next: { count: 0, updatedAt: now } };
  return { action: "warn", next: { count: 1, updatedAt: now } };
}

function panel(content, accent, userId = "") {
  const root = new ContainerBuilder().setAccentColor(accent || 0x5865f2);
  root.addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
  return {
    components: [root],
    flags: V2,
    allowedMentions: userId ? { parse: [], users: [userId] } : { parse: [] },
  };
}

function missingPermission(error) {
  return error?.code === 50013 || error?.status === 403;
}

export async function handleProtectedMention(message, app, { applicationOwnerId = "", now = Date.now(), schedule = setTimeout } = {}) {
  if (!message?.guildId || !message.author || message.author.bot || message.system) return { action: "ignore" };
  const settings = app.repo.getSettings(message.guildId);
  const desk = attendanceOf(app.repo, app.config, message.guildId);
  const protectedIds = protectedIdsOf({ config: app.config, settings, applicationOwnerId });
  const hits = mentionedProtected(message, protectedIds);
  if (!hits.length) return { action: "ignore" };
  const roleIds = message.member?.roles?.cache ? [...message.member.roles.cache.keys()] : [];
  if (mentionExempt({
    authorId: message.author.id,
    bot: message.author.bot,
    protectedIds,
    permissions: message.member?.permissions?.bitfield ?? message.member?.permissions ?? 0n,
    roleIds,
    staffRoleIds: desk.staffRoleIds,
    guildOwnerId: message.guild?.ownerId,
  })) return { action: "ignore" };

  let deleted = false;
  try {
    await message.delete();
    deleted = true;
  } catch (error) {
    await app.audit?.record?.({
      guildId: message.guildId,
      actorId: message.author.id,
      action: "menção_dono",
      detail: missingPermission(error)
        ? "Não apaguei a mensagem. Falta a permissão Gerenciar mensagens."
        : "Não apaguei a mensagem.",
    }).catch(() => {});
  }

  const previous = app.repo.mentionStrike(message.guildId, message.author.id);
  const decision = nextMentionStrike(previous, now, app.config.mentionWindowMs || 24 * 60 * 60 * 1000);
  const accent = app.config.panelColor;
  if (decision.action === "warn") {
    app.repo.saveMentionStrike({ guildId: message.guildId, userId: message.author.id, ...decision.next });
    const body = panel(`<@${message.author.id}>, não marque o dono da Ignix Cloud PC. Se repetir, você fica 30 minutos sem falar.`, accent, message.author.id);
    const sent = await message.channel?.send?.(body).catch(() => null);
    if (sent?.delete) schedule(() => sent.delete().catch(() => {}), MENTION_WARN_MS);
    await message.author.send?.(panel("Não marque o dono da Ignix Cloud PC. Se repetir, você fica 30 minutos sem falar.", accent)).catch(() => {});
    await app.audit?.record?.({
      guildId: message.guildId,
      actorId: message.author.id,
      action: "menção_dono",
      detail: deleted ? "Mensagem apagada. Aviso enviado." : "Aviso enviado. A mensagem não saiu do canal.",
    }).catch(() => {});
    return { action: "warn", deleted };
  }

  try {
    await message.member.timeout(MENTION_MUTE_MS, "Menção repetida ao dono da Ignix Cloud PC");
  } catch (error) {
    await app.audit?.record?.({
      guildId: message.guildId,
      actorId: message.author.id,
      action: "menção_dono",
      detail: missingPermission(error)
        ? "Não apliquei os 30 minutos. Falta a permissão Moderar membros."
        : "Não apliquei os 30 minutos.",
    }).catch(() => {});
    return { action: "mute-failed", deleted };
  }
  app.repo.saveMentionStrike({ guildId: message.guildId, userId: message.author.id, ...decision.next });
  const muted = panel(`<@${message.author.id}>, você marcou o dono da Ignix Cloud PC de novo. Ficou 30 minutos sem falar.`, accent, message.author.id);
  const sent = await message.channel?.send?.(muted).catch(() => null);
  if (sent?.delete) schedule(() => sent.delete().catch(() => {}), MENTION_WARN_MS);
  await message.author.send?.(panel("Você marcou o dono da Ignix Cloud PC de novo. Ficou 30 minutos sem falar.", accent)).catch(() => {});
  await app.audit?.record?.({
    guildId: message.guildId,
    actorId: message.author.id,
    action: "menção_dono",
    detail: "Mensagem apagada. 30 minutos sem falar.",
  }).catch(() => {});
  return { action: "mute", deleted };
}
