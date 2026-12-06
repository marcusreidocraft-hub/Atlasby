import { ActionRowBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, LabelBuilder, ModalBuilder, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { ContainerBuilder } from "discord.js";
import { container, press, separator, text, V2 } from "../panels/ui.js";
import { DEFAULT_CLOSE_MESSAGE, DEFAULT_OPEN_MESSAGE, WEEKDAYS, activeOverride, desiredState, formatWhen, nextChange, officeOf, ruleText, weekdayName } from "./schedule.js";

export function renderOfficePanel(settings, accent, now = Date.now(), notes = []) {
  const office = officeOf(settings);
  const date = new Date(now);
  const state = desiredState(office, date);
  const manual = activeOverride(office, date);
  const boundary = manual ? office.overrideUntil : nextChange(office, date);
    const days = WEEKDAYS.map((day) => `${day.short}: ${ruleText(office.days[day.id])}`).join("\n");
  const channels = office.channelIds.length ? office.channelIds.map((id) => `<#${id}>`).join(" ") : "nenhum";
  const roles = office.roleIds.length ? office.roleIds.map((id) => `<@&${id}>`).join(" ") : "nenhum";
  return container(accent, (root) => {
    root.addTextDisplayComponents(text([
      "## Horário de atendimento",
      "**IGNIX CLOUD**",
      `Status: **${state === "open" ? "Aberto" : "Fechado"}** · próxima mudança ${formatWhen(new Date(boundary))}`,
      `Sistema: ${office.enabled ? "ligado" : "desligado"}${manual ? ` · ${manual === "closed" ? "fechado na mão" : "aberto na mão"} até lá` : ""}`,
      days,
      `Canais: ${channels}`,
      `Cargos sem fala quando fechado: ${roles}`,
      `Tickets fora do horário: ${office.blockTickets ? "bloqueados" : "liberados"}`,
      `Aviso no canal: ${office.announce ? "ligado" : "desligado"}`,
      "Cargos da equipe e de administrador não são bloqueados. O bot precisa de Gerenciar Canais e Gerenciar Permissões nos canais escolhidos.",
      ...notes,
    ].join("\n")));
    root.addSeparatorComponents(separator());
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:office:toggle", office.enabled ? "Desligar horário" : "Ligar horário", office.enabled ? ButtonStyle.Secondary : ButtonStyle.Success),
      press("atlas:office:tickets", office.blockTickets ? "Liberar tickets" : "Bloquear tickets", ButtonStyle.Secondary),
      press("atlas:office:announce", office.announce ? "Desligar avisos" : "Ligar avisos", ButtonStyle.Secondary),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:office:close", "Fechar agora", ButtonStyle.Danger),
      press("atlas:office:open", "Abrir agora", ButtonStyle.Success),
      press("atlas:office:messages", "Editar avisos", ButtonStyle.Secondary),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("atlas:office:day")
        .setPlaceholder("Editar um dia")
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(WEEKDAYS.map((day) => ({ label: day.name, value: String(day.id), description: ruleText(office.days[day.id]).slice(0, 100) }))),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId("atlas:office:channels")
        .setPlaceholder("Canais que fecham fora do horário")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setMinValues(0)
        .setMaxValues(25),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId("atlas:office:roles")
        .setPlaceholder("Cargos sem fala quando fechado")
        .setMinValues(0)
        .setMaxValues(25),
    ));
  });
}

export function dayModal(dayId, office) {
  const rule = office.days[Number(dayId)] || { mode: "all-open" };
  const openValue = rule.mode === "all-open" ? "aberto" : rule.mode === "all-closed" ? "fechado" : rule.open;
  const closeValue = rule.mode === "range" ? rule.close : "";
  const open = new TextInputBuilder().setCustomId("abre").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(16).setValue(openValue).setPlaceholder("08:00, aberto ou fechado");
  const close = new TextInputBuilder().setCustomId("fecha").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setPlaceholder("22:00");
  if (closeValue) close.setValue(closeValue);
  return new ModalBuilder()
    .setCustomId(`atlas:modal:office:day:${dayId}`)
    .setTitle(`Horário de ${weekdayName(dayId)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Abertura").setDescription("HH:MM, aberto ou fechado.").setTextInputComponent(open),
      new LabelBuilder().setLabel("Fechamento").setDescription("HH:MM. Se for menor, vira a meia-noite.").setTextInputComponent(close),
    );
}

export function messagesModal(office) {
  const close = new TextInputBuilder().setCustomId("fechar").setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(1).setMaxLength(500).setValue(String(office.closeMessage || DEFAULT_CLOSE_MESSAGE).slice(0, 500));
  const open = new TextInputBuilder().setCustomId("abrir").setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(1).setMaxLength(500).setValue(String(office.openMessage || DEFAULT_OPEN_MESSAGE).slice(0, 500));
  return new ModalBuilder()
    .setCustomId("atlas:modal:office:text")
    .setTitle("Avisos do horário")
    .addLabelComponents(
      new LabelBuilder().setLabel("Ao fechar").setDescription("Mensagem enviada nos canais.").setTextInputComponent(close),
      new LabelBuilder().setLabel("Ao abrir").setDescription("Mensagem enviada nos canais.").setTextInputComponent(open),
    );
}

export function renderOfficeNotice(message) {
  const root = new ContainerBuilder().setAccentColor(0x7c3aed);
  root.addTextDisplayComponents(text(message));
  return { components: [root], flags: V2 };
}
