import { ActionRowBuilder, ChannelSelectMenuBuilder, ChannelType, PermissionFlagsBits, RoleSelectMenuBuilder, UserSelectMenuBuilder } from "discord.js";
import { isAdmin } from "../services/admin.js";
import { container, text } from "../panels/ui.js";
import { emojiText } from "./emojis.js";

export function ticketRoleIdsOf(settings) {
  const stored = Array.isArray(settings?.ticket?.staffRoleIds) ? settings.ticket.staffRoleIds : [];
  const roles = [...new Set(stored.map((id) => String(id || "").trim()).filter((id) => /^\d{17,20}$/.test(id)))].slice(0, 10);
  if (roles.length) return roles;
  return settings?.supportRoleId ? [settings.supportRoleId] : [];
}

export function attendanceOf(repo, config, guildId) {
  const settings = repo.getSettings(guildId);
  const store = repo.storeSettings?.(guildId);
  const ticketRoleIds = ticketRoleIdsOf(settings);
  return {
    supportRoleId: ticketRoleIds[0] || "",
    ticketRoleIds,
    categoryId: settings.ticketCategoryId || store?.ticketCategoryId || "",
    logChannelId: settings.logChannelId || config.adminLogChannelId || "",
    staffRoleIds: [...new Set([...ticketRoleIds, ...(config.adminRoleIds || [])])],
  };
}

export function canAttend(actor, config, attendance) {
  if (isAdmin(actor, config)) return true;
  const roles = attendance?.ticketRoleIds || (attendance?.supportRoleId ? [attendance.supportRoleId] : []);
  return roles.some((id) => (actor.roleIds || []).includes(id));
}

export function ticketOverwrites({ everyoneId, userId, botId, staffRoleIds }) {
  return [
    { id: everyoneId, deny: [PermissionFlagsBits.ViewChannel] },
    { id: userId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
    { id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
    ...staffRoleIds.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
  ];
}

export function renderAttendance(settings, accent) {
  const roles = ticketRoleIdsOf(settings);
  return container(accent, (root) => {
    root.addTextDisplayComponents(text([
      `## ${emojiText("staff")} Atendimento`,
      `Cargos da equipe: ${roles.length ? roles.map((id) => `<@&${id}>`).join(" ") : "não definidos"}`,
      `Categoria dos tickets: ${settings.ticketCategoryId ? `<#${settings.ticketCategoryId}>` : "não definida"}`,
      `Canal de logs: ${settings.logChannelId ? `<#${settings.logChannelId}>` : "não definido"}`,
      `Protegidos contra menção: <@1555142762628649011>${(settings.ticket?.protectedUserIds || []).length ? ` ${settings.ticket.protectedUserIds.map((id) => `<@${id}>`).join(" ")}` : ""}. O dono do aplicativo também entra.`,
      "Esses cargos veem, respondem e fecham os tickets. O aviso de abertura menciona cada um uma vez. Administradores continuam com acesso.",
      "Os logs recebem transações, transcrições e alertas de provisionamento.",
      "Se os cargos ficarem vazios, vale `ADMIN_ROLE_IDS`. Sem canal de logs, vale `ADMIN_LOG_CHANNEL_ID`.",
    ].join("\n")));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder().setCustomId("atlas:attend:role").setPlaceholder("Cargos da equipe").setMinValues(1).setMaxValues(10),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder().setCustomId("atlas:attend:protected").setPlaceholder("Pessoas protegidas contra menção").setMinValues(1).setMaxValues(5),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId("atlas:attend:category").setPlaceholder("Categoria dos tickets").addChannelTypes(ChannelType.GuildCategory).setMinValues(1).setMaxValues(1),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder().setCustomId("atlas:attend:logs").setPlaceholder("Canal de logs").addChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1),
    ));
  });
}
