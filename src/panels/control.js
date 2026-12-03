import { ActionRowBuilder, AttachmentBuilder, ButtonStyle, LabelBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import { PLAN_LABEL, formatStamp, planStatus, powerLabel, remainingLabel } from "../services/plans.js";
import { headlineOf } from "../services/vm-size.js";
import { CLIENT_ACCENT, attachmentGallery, container, heading, mark, press, separator, text } from "./ui.js";

const CARD_FILE = "vm-card.png";

export function cardFacts(client, now) {
  const status = powerLabel(client.powerStatus);
  const state = planStatus(now, client.expiresAt);
  return {
    status,
    headline: headlineOf(client.gpu, client.vcpus),
    ip: client.publicIp || "não informado",
    time: remainingLabel(now, client.expiresAt),
    plan: `${PLAN_LABEL[client.planType] || client.planType || "Plano"} · ${state}`,
    consulted: formatStamp(client.lastQueryAt),
  };
}

function fallbackLines(client, now, emojis) {
  const card = cardFacts(client, now);
  const status = client.powerStatus === "ligada" ? mark(emojis, "ligada", card.status) : card.status;
  return [
    "**Ignix**",
    "Seu poder em nuvem",
    `Status: **${status}**`,
    `**${card.headline}**`,
    `**IP público** · ${card.ip}`,
    `**Tempo do plano** · ${card.time}`,
    `**Plano** · ${card.plan}`,
    `**Última consulta da VM** · ${card.consulted}`,
    "Use os botões abaixo para controlar sua máquina.",
    "Instância Spot: se desligar inesperadamente, tente ligá-la novamente.",
  ].join("\n");
}

export function renderScreen(client, image, type = "image/jpeg", note = "") {
  const name = type === "image/png" ? "tela.png" : "tela.jpg";
  const payload = container(CLIENT_ACCENT, (root) => {
    root.addTextDisplayComponents(text(["## Tela", "**IGNIX CLOUD**", `${client.clientName} · ${client.machineName}`, note].filter(Boolean).join("\n")));
    root.addSeparatorComponents(separator());
    root.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription("Tela da máquina"),
    ));
  });
  payload.files = [new AttachmentBuilder(image, { name })];
  return payload;
}

export function renderMissing(accent) {
  return container(accent, (root) => {
    root.addTextDisplayComponents(text("Não há uma máquina vinculada à sua conta neste servidor."));
  });
}

function energyButton(id, label, style, emoji, disabled) {
  return press(id, label, disabled ? ButtonStyle.Secondary : style, disabled ? undefined : emoji, { disabled });
}

export function renderControl(client, { accent = CLIENT_ACCENT, emojis, now, notice, image, agentLabel = "", powerBusy = "" }) {
  const on = client.powerStatus === "ligada";
  const busy = Boolean(powerBusy);
  const payload = container(accent, (root) => {
    if (powerBusy) root.addTextDisplayComponents(text(`**Energia** · ${powerBusy}`));
    if (notice && notice !== powerBusy) root.addTextDisplayComponents(text(notice));
    root.addTextDisplayComponents(text(mark(emojis, "verified", `${client.clientName} autorizado com acesso completo.`)));
    if (image) root.addMediaGalleryComponents(attachmentGallery(CARD_FILE));
    else root.addTextDisplayComponents(text(fallbackLines(client, now, emojis)));
    if (agentLabel) root.addTextDisplayComponents(text(agentLabel));
    root.addSeparatorComponents(separator());
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      energyButton("atlas:vm:power:on", "Ligar", ButtonStyle.Success, emojis.power, busy || on),
      energyButton("atlas:vm:power:restart", "Reiniciar", ButtonStyle.Primary, emojis.engrenagem, busy || !on),
      energyButton("atlas:vm:power:off", "Desligar", ButtonStyle.Danger, emojis.desligar, busy || !on),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:vm:pin", "Liberar PIN", ButtonStyle.Secondary, emojis.moonlight),
      press("atlas:vm:rdp", "Acesso RDP", ButtonStyle.Secondary, emojis.rdp),
      press("atlas:vm:format", "Formatar VM", ButtonStyle.Danger, emojis.alerta),
    ));
    root.addTextDisplayComponents(text("**Segurança**"));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:vm:password", "Alterar senha", ButtonStyle.Secondary),
    ));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:vm:refresh", "Atualizar", ButtonStyle.Secondary, emojis.engrenagem),
      press("atlas:vm:unpair", "Desparear dispositivos", ButtonStyle.Secondary),
    ));
  });
  if (image) payload.files = [new AttachmentBuilder(image, { name: CARD_FILE })];
  return payload;
}

export function renderPasswordModal() {
  const next = new TextInputBuilder().setCustomId("nova").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(12).setMaxLength(72).setPlaceholder("12 a 72 caracteres");
  const again = new TextInputBuilder().setCustomId("confirmar").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(12).setMaxLength(72).setPlaceholder("Repita a senha");
  return new ModalBuilder()
    .setCustomId("atlas:modal:password")
    .setTitle("Alterar senha")
    .addLabelComponents(
      new LabelBuilder().setLabel("Nova senha").setDescription("De 12 a 72 caracteres, com 3 tipos diferentes.").setTextInputComponent(next),
      new LabelBuilder().setLabel("Confirmar senha").setTextInputComponent(again),
    );
}

export function renderPasswordConfirm(confirmation) {
  return container(0xed4245, (root) => {
    root.addTextDisplayComponents(text([
      "## Alterar senha",
      "A nova senha será aplicada na máquina. Ela não aparece aqui.",
      `A confirmação expira <t:${Math.floor(confirmation.expiresAt / 1000)}:R>.`,
    ].join("\n")));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press(`atlas:vm:password:yes:${confirmation.id}`, "Confirmar", ButtonStyle.Danger),
      press(`atlas:vm:password:no:${confirmation.id}`, "Cancelar", ButtonStyle.Secondary),
    ));
  });
}

export function renderPasswordStatus(message) {
  return container(0x5865f2, (root) => {
    root.addTextDisplayComponents(text(`## Alterar senha\n${message}`));
  });
}

export function renderPinModal(sessionId) {
  const field = new TextInputBuilder().setCustomId("pin").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(4).setMaxLength(4).setPlaceholder("4 dígitos");
  return new ModalBuilder()
    .setCustomId(`atlas:modal:pin:${sessionId}`)
    .setTitle("Liberar PIN")
    .addLabelComponents(new LabelBuilder().setLabel("PIN do Moonlight").setDescription("Os 4 dígitos mostrados na tela do Moonlight.").setTextInputComponent(field));
}

export function renderPinBoard({ accent = CLIENT_ACCENT, status, detail, remaining = null, expiresAt = 0, sessionId = "", emoji }) {
  return container(accent, (root) => {
    root.addTextDisplayComponents(text("## Liberar PIN\n**IGNIX CLOUD**"));
    root.addSeparatorComponents(separator());
    const lines = [`Status: **${status}**`, detail];
    if (remaining != null) lines.push(`Tentativas restantes: **${remaining}**`);
    if (expiresAt) lines.push(`Expira <t:${Math.floor(expiresAt / 1000)}:R>.`);
    root.addTextDisplayComponents(text(lines.filter(Boolean).join("\n")));
    if (sessionId) {
      root.addSeparatorComponents(separator());
      root.addActionRowComponents(new ActionRowBuilder().addComponents(
        press(`atlas:vm:pin:enter:${sessionId}`, "Informar PIN", ButtonStyle.Primary, emoji),
        press(`atlas:vm:pin:cancel:${sessionId}`, "Cancelar", ButtonStyle.Secondary),
      ));
    }
  });
}

export function renderPinResult(accent, message) {
  return renderPinBoard({ accent, status: "Aviso", detail: message });
}

export function renderUnpairConfirm(client, confirmation, accent) {
  return container(0xed4245, (root) => {
    root.addTextDisplayComponents(text([
      "## Desparear dispositivos",
      `Isso remove os aparelhos pareados no Sunshine de **${client.machineName}**.`,
      `A confirmação expira <t:${Math.floor(confirmation.expiresAt / 1000)}:R>.`,
    ].join("\n")));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press(`atlas:vm:unpair:yes:${confirmation.id}`, "Confirmar", ButtonStyle.Danger),
      press(`atlas:vm:unpair:no:${confirmation.id}`, "Cancelar", ButtonStyle.Secondary),
    ));
  });
}

export function renderPlan(client, { accent, now, emojis = {} }) {
  const state = planStatus(now, client.expiresAt);
  return container(accent, (root) => {
    root.addTextDisplayComponents(text([
      heading(emojis, "star", "Seu plano"),
      mark(emojis, "member", `Cliente: ${client.clientName}`),
      mark(emojis, "monitor", `Máquina: ${client.machineName}`),
      mark(emojis, "vip", `Plano: ${PLAN_LABEL[client.planType] || client.planType}`),
      `Início: ${formatStamp(client.startedAt)}`,
      mark(emojis, "cash", `Vencimento: ${formatStamp(client.expiresAt)}`),
      mark(emojis, "calendario", `Tempo restante: ${remainingLabel(now, client.expiresAt)}`),
      mark(emojis, state === "Ativo" ? "verified" : "alerta", `Status: ${state}`),
    ].join("\n")));
  });
}

export function renderSecret(title, lines, accent, emoji) {
  const heading = emoji ? `${emoji} ${title}` : title;
  return container(accent, (root) => {
    root.addTextDisplayComponents(text(`## ${heading}\n${lines.join("\n")}\n\n-# Esta resposta é só sua e não fica no canal.`));
  });
}
