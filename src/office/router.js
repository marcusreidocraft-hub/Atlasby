import { ack, present } from "../components/reply.js";
import { notice } from "../panels/ui.js";

function idsOf(interaction) {
  const values = interaction.values || interaction.channels?.map?.((channel) => channel.id) || interaction.roles?.map?.((role) => role.id) || [];
  return [...new Set(values.map((id) => String(id)))].filter((id) => /^\d{17,20}$/.test(id)).slice(0, 25);
}

function botId(interaction) {
  return interaction.client?.user?.id || interaction.guild?.members?.me?.id || "";
}

export async function routeOfficeCommand(interaction, app) {
  await present(interaction, app.office.panel(interaction.guildId));
}

export async function routeOffice(interaction, app) {
  const id = interaction.customId ?? "";
  const dayModal = /^atlas:modal:office:day:([0-6])$/.exec(id);
  const textModal = id === "atlas:modal:office:text";
  const mine = id.startsWith("atlas:office:") || dayModal || textModal;
  if (!mine) return false;
  if (!app.admin.isAdmin({ id: interaction.user?.id, permissions: interaction.member?.permissions?.bitfield ?? interaction.member?.permissions ?? 0n, roleIds: interaction.member?.roles?.cache ? [...interaction.member.roles.cache.keys()] : [], owner: interaction.guild?.ownerId === interaction.user?.id })) {
    await ack(interaction, false);
    await present(interaction, notice("Só um administrador do servidor, ou um cargo de ADMIN_ROLE_IDS, pode fazer isso.", app.config.panelColor));
    return true;
  }
  if (id === "atlas:office:day") {
    await interaction.showModal(app.office.dayModal(interaction.guildId, interaction.values?.[0]));
    return true;
  }
  if (id === "atlas:office:messages") {
    await interaction.showModal(app.office.messagesModal(interaction.guildId));
    return true;
  }
  await ack(interaction, false);
  const guild = interaction.guild;
  const actorBot = botId(interaction);
  if (id === "atlas:office:toggle") {
    await present(interaction, (await app.office.toggle(guild, actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:tickets") {
    await present(interaction, app.office.panel(interaction.guildId, ["Fora do horário o ticket fica bloqueado para todo mundo. Isso só libera quando o horário está desligado."]));
    return true;
  }
  if (id === "atlas:office:announce") {
    await present(interaction, (await app.office.toggleAnnounce(guild, actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:close" || id === "atlas:office:open") {
    await present(interaction, (await app.office.override(guild, id.endsWith("close") ? "closed" : "open", actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:channels") {
    await present(interaction, (await app.office.setChannels(guild, idsOf(interaction), actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:roles") {
    await present(interaction, (await app.office.setRoles(guild, idsOf(interaction), actorBot)).payload);
    return true;
  }
  if (dayModal) {
    const result = await app.office.setDay(guild, dayModal[1], interaction.fields.getTextInputValue("abre"), interaction.fields.getTextInputValue("fecha"), actorBot);
    await present(interaction, result.payload);
    return true;
  }
  if (textModal) {
    const result = await app.office.setMessages(guild, interaction.fields.getTextInputValue("fechar"), interaction.fields.getTextInputValue("abrir"), actorBot);
    await present(interaction, result.payload);
    return true;
  }
  return true;
}
