import { ack, present } from "../components/reply.js";
import { notice } from "../panels/ui.js";

function idsOf(interaction) {
  const values = interaction.values || interaction.channels?.map?.((channel) => channel.id) || interaction.roles?.map?.((role) => role.id) || [];
  return [...new Set(values.map((id) => String(id)))].filter((id) => /^\d{17,20}$/.test(id)).slice(0, 25);
}

function botId(interaction) {
  return interaction.client?.user?.id || interaction.guild?.members?.me?.id || "";
}

function adminActor(interaction) {
  return {
    id: interaction.user?.id,
    permissions: interaction.member?.permissions?.bitfield ?? interaction.member?.permissions ?? 0n,
    roleIds: interaction.member?.roles?.cache ? [...interaction.member.roles.cache.keys()] : [],
    owner: interaction.guild?.ownerId === interaction.user?.id,
  };
}

export async function routeOfficeCommand(interaction, app) {
  await present(interaction, app.office.panel(interaction.guildId));
}

export async function routeOffice(interaction, app) {
  const id = interaction.customId ?? "";
  const dayModal = /^atlas:modal:office:day:(desk|chat):([0-6])$/.exec(id);
  const legacyDay = /^atlas:modal:office:day:([0-6])$/.exec(id);
  const textModal = id === "atlas:modal:office:text";
  const mine = id.startsWith("atlas:office:") || dayModal || legacyDay || textModal;
  if (!mine) return false;
  if (!app.admin.isAdmin(adminActor(interaction))) {
    await ack(interaction, false);
    await present(interaction, notice("Só um administrador do servidor, ou um cargo de ADMIN_ROLE_IDS, pode fazer isso.", app.config.panelColor));
    return true;
  }
  const dayPick = /^atlas:office:(desk|chat):day$/.exec(id);
  if (dayPick) {
    await interaction.showModal(app.office.dayModal(interaction.guildId, dayPick[1], interaction.values?.[0]));
    return true;
  }
  if (id === "atlas:office:chat:messages" || id === "atlas:office:messages") {
    await interaction.showModal(app.office.messagesModal(interaction.guildId));
    return true;
  }
  await ack(interaction, false);
  const guild = interaction.guild;
  const actorBot = botId(interaction);
  if (id === "atlas:office:page") {
    await present(interaction, (await app.office.setPage(guild, interaction.values?.[0], actorBot)).payload);
    return true;
  }
  const action = /^atlas:office:(desk|chat):(toggle|close|open|announce)$/.exec(id);
  if (action) {
    const kind = action[1];
    const name = action[2];
    if (name === "announce") {
      await present(interaction, (await app.office.toggleAnnounce(guild, actorBot)).payload);
      return true;
    }
    if (name === "toggle") {
      await present(interaction, (await app.office.toggle(guild, kind, actorBot)).payload);
      return true;
    }
    await present(interaction, (await app.office.override(guild, kind, name === "close" ? "closed" : "open", actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:chat:channels" || id === "atlas:office:channels") {
    await present(interaction, (await app.office.setChannels(guild, idsOf(interaction), actorBot)).payload);
    return true;
  }
  if (id === "atlas:office:chat:roles" || id === "atlas:office:roles") {
    await present(interaction, (await app.office.setRoles(guild, idsOf(interaction), actorBot)).payload);
    return true;
  }
  if (dayModal) {
    const result = await app.office.setDay(guild, dayModal[1], dayModal[2], interaction.fields.getTextInputValue("abre"), interaction.fields.getTextInputValue("fecha"), actorBot);
    await present(interaction, result.payload);
    return true;
  }
  if (legacyDay) {
    const result = await app.office.setDay(guild, "desk", legacyDay[1], interaction.fields.getTextInputValue("abre"), interaction.fields.getTextInputValue("fecha"), actorBot);
    await present(interaction, result.payload);
    return true;
  }
  if (textModal) {
    const result = await app.office.setMessages(guild, interaction.fields.getTextInputValue("fechar"), interaction.fields.getTextInputValue("abrir"), actorBot);
    await present(interaction, result.payload);
    return true;
  }
  await present(interaction, app.office.panel(interaction.guildId, ["Escolha Atendimento ou Chat. Cada um tem o próprio horário."]));
  return true;
}
