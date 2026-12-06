import { ActionRowBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, LabelBuilder, ModalBuilder, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { ContainerBuilder } from "discord.js";
import { container, press, separator, text, V2 } from "../panels/ui.js";
import { DEFAULT_CLOSE_MESSAGE, DEFAULT_OPEN_MESSAGE, WEEKDAYS, activeOverride, chatClock, desiredState, formatWhen, nextChange, officeOf, ruleText, weekdayName } from "./schedule.js";

function pageMenu(view) {
  return new StringSelectMenuBuilder()
    .setCustomId("atlas:office:page")
    .setPlaceholder("Seção")
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      { label: "Atendimento", value: "desk", description: "Quando dá para abrir ticket", ...(view === "desk" ? { default: true } : {}) },
      { label: "Chat", value: "chat", description: "Quando os canais fecham", ...(view === "chat" ? { default: true } : {}) },
    );
}

function dayMenu(kind, clock) {
  return new StringSelectMenuBuilder()
    .setCustomId(`atlas:office:${kind}:day`)
    .setPlaceholder("Editar um dia")
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(WEEKDAYS.map((day) => ({
      label: day.name,
      value: String(day.id),
      description: ruleText(clock.days[day.id]).slice(0, 100),
    })));
}

function statusLines(title, clock, date) {
  const state = desiredState(clock, date);
  const manual = activeOverride(clock, date);
  const boundary = manual ? clock.overrideUntil : nextChange(clock, date);
  const days = WEEKDAYS.map((day) => `${day.short}: ${ruleText(clock.days[day.id])}`).join("\n");
  return [
    `## ${title}`,
    "**IGNIX CLOUD**",
    `Status: **${state === "open" ? "Aberto" : "Fechado"}** · próxima mudança ${formatWhen(new Date(boundary))}`,
    `Sistema: ${clock.enabled ? "ligado" : "desligado"}${manual ? ` · ${manual === "closed" ? "fechado na mão" : "aberto na mão"} até lá` : ""}`,
    days,
  ];
}

export function renderOfficePanel(settings, accent, now = Date.now(), notes = []) {
  const office = officeOf(settings);
  const date = new Date(now);
  const view = office.view === "chat" ? "chat" : "desk";
  return container(accent, (root) => {
    if (view === "chat") {
      const chat = chatClock(office);
      const channels = chat.channelIds.length ? chat.channelIds.map((id) => `<#${id}>`).join(" ") : "nenhum";
      const roles = chat.roleIds.length ? chat.roleIds.map((id) => `<@&${id}>`).join(" ") : "nenhum";
      root.addTextDisplayComponents(text([
        ...statusLines("Chat", chat, date),
        `Canais: ${channels}`,
        `Cargos sem fala quando fechado: ${roles}`,
        `Aviso no canal: ${chat.announce ? "ligado" : "desligado"}`,
        "Cargos da equipe e de administrador continuam podendo falar. O bot precisa de Gerenciar Canais e Gerenciar Permissões nos canais escolhidos.",
        ...notes,
      ].join("\n")));
    } else {
      root.addTextDisplayComponents(text([
        ...statusLines("Atendimento", office.desk, date),
        "Fora deste horário ninguém abre ticket, nem pela central nem pela compra.",
        "Este horário não fecha canal. O fechamento fica na seção Chat.",
        ...notes,
      ].join("\n")));
    }
    root.addSeparatorComponents(separator());
    root.addActionRowComponents(new ActionRowBuilder().addComponents(pageMenu(view)));
    if (view === "chat") {
      const chat = chatClock(office);
      root.addActionRowComponents(new ActionRowBuilder().addComponents(
        press("atlas:office:chat:toggle", chat.enabled ? "Desligar chat" : "Ligar chat", chat.enabled ? ButtonStyle.Secondary : ButtonStyle.Success),
        press("atlas:office:chat:announce", chat.announce ? "Desligar avisos" : "Ligar avisos", ButtonStyle.Secondary),
        press("atlas:office:chat:close", "Fechar agora", ButtonStyle.Danger),
        press("atlas:office:chat:open", "Abrir agora", ButtonStyle.Success),
        press("atlas:office:chat:messages", "Editar avisos", ButtonStyle.Secondary),
      ));
      root.addActionRowComponents(new ActionRowBuilder().addComponents(dayMenu("chat", chat)));
      root.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId("atlas:office:chat:channels")
          .setPlaceholder("Canais que fecham fora do horário")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setMinValues(0)
          .setMaxValues(25),
      ));
      root.addActionRowComponents(new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId("atlas:office:chat:roles")
          .setPlaceholder("Cargos sem fala quando fechado")
          .setMinValues(0)
          .setMaxValues(25),
      ));
      return;
    }
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:office:desk:toggle", office.desk.enabled ? "Desligar atendimento" : "Ligar atendimento", office.desk.enabled ? ButtonStyle.Secondary : ButtonStyle.Success),
      press("atlas:office:desk:close", "Fechar agora", ButtonStyle.Danger),
      press("atlas:office:desk:open", "Abrir agora", ButtonStyle.Success),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(dayMenu("desk", office.desk)));
  });
}

export function dayModal(kind, dayId, clock) {
  const rule = clock.days[Number(dayId)] || { mode: "all-open" };
  const openValue = rule.mode === "all-open" ? "aberto" : rule.mode === "all-closed" ? "fechado" : rule.open;
  const closeValue = rule.mode === "range" ? rule.close : "";
  const open = new TextInputBuilder().setCustomId("abre").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(16).setValue(openValue).setPlaceholder("08:00, aberto ou fechado");
  const close = new TextInputBuilder().setCustomId("fecha").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(5).setPlaceholder("22:00");
  if (closeValue) close.setValue(closeValue);
  const title = kind === "chat" ? "Chat" : "Atendimento";
  return new ModalBuilder()
    .setCustomId(`atlas:modal:office:day:${kind}:${dayId}`)
    .setTitle(`${title} · ${weekdayName(dayId)}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Abertura").setDescription("HH:MM, aberto ou fechado.").setTextInputComponent(open),
      new LabelBuilder().setLabel("Fechamento").setDescription("HH:MM. Se for menor, vira a meia-noite.").setTextInputComponent(close),
    );
}

export function messagesModal(chat) {
  const close = new TextInputBuilder().setCustomId("fechar").setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(1).setMaxLength(500).setValue(String(chat.closeMessage || DEFAULT_CLOSE_MESSAGE).slice(0, 500));
  const open = new TextInputBuilder().setCustomId("abrir").setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(1).setMaxLength(500).setValue(String(chat.openMessage || DEFAULT_OPEN_MESSAGE).slice(0, 500));
  return new ModalBuilder()
    .setCustomId("atlas:modal:office:text")
    .setTitle("Avisos do chat")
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
