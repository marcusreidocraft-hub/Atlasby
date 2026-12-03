import { ActionRowBuilder, AttachmentBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder } from "discord.js";
import { press, separator, text, V2 } from "../panels/ui.js";

function mb(value) {
  if (value == null) return "não informado";
  if (value >= 1024) return `${(value / 1024).toFixed(1)} GB`;
  return `${value} MB`;
}

function uptime(seconds) {
  if (seconds == null) return "não informado";
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return `${days}d ${hours}h ${minutes % 60}min`;
}

export function alertChannelId(settings, config) {
  return settings?.alertChannelId || config?.alertChannelId || "";
}

export function renderBlockAlert(event) {
  const client = event.client;
  const machine = event.machine || {};
  const size = machine.size || [client.gpu, client.vcpus ? `${client.vcpus} vCPU` : "", client.ram].filter(Boolean).join(" · ") || "não informado";
  const when = Number.isFinite(Date.parse(event.at)) ? `<t:${Math.floor(Date.parse(event.at) / 1000)}:F>` : "agora";
  const tried = event.type === "processo"
    ? `Processo: ${event.target}${event.path ? `\nCaminho: ${event.path}` : ""}`
    : `Site: ${event.target}`;
  const disk = machine.diskTotalGb == null
    ? "não informado"
    : `${machine.diskTotalGb} GB, ${machine.diskFreeGb == null ? "livre não informado" : `${machine.diskFreeGb} GB livres`}`;
  const root = new ContainerBuilder().setAccentColor(0x7c3aed);
  root.addTextDisplayComponents(text([
    "## Alerta · IGNIX CLOUD",
    `Cliente: <@${client.userId}> · \`${client.userId}\``,
    `VM: **${client.machineName}**`,
    `ID: \`${client.infraId || "não informado"}\``,
    `IP: ${event.ip || client.publicIp || "não informado"}`,
    `Região: ${machine.region || "não informada"}`,
    `Tamanho: ${size}`,
  ].join("\n")));
  root.addSeparatorComponents(separator());
  root.addTextDisplayComponents(text([
    "**Máquina**",
    `CPU: ${machine.cpu || "não informado"} · uso ${machine.cpuPercent == null ? "não informado" : `${machine.cpuPercent}%`}`,
    `RAM: ${mb(machine.ramUsedMb)} em uso de ${mb(machine.ramTotalMb)}`,
    `Disco: ${disk}`,
    `GPU: ${machine.gpu || client.gpu || "não informada"}`,
    `Sistema: ${machine.os || "não informado"}`,
    `Hostname: ${machine.hostname || "não informado"}`,
    `Ligada há: ${uptime(machine.uptimeSeconds)}`,
  ].join("\n")));
  root.addSeparatorComponents(separator());
  root.addTextDisplayComponents(text([
    "**Tentativa**",
    tried,
    `Categoria: **${event.categoryLabel || "pornô"}**`,
    `Quando: ${when}`,
    `Ação: **${event.shut ? "VM desligada" : "só aviso"}**`,
  ].join("\n")));
  if (event.image) {
    root.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL("attachment://tela.jpg").setDescription("Print da tela"),
    ));
  }
  root.addActionRowComponents(new ActionRowBuilder().addComponents(
    press(`atlas:alert:on:${client.id}`, "Ligar de novo", ButtonStyle.Success),
    press(`atlas:alert:history:${client.id}`, "Ver histórico", ButtonStyle.Secondary),
    press(`atlas:alert:ban:${client.id}`, "Banir cliente", ButtonStyle.Danger),
  ));
  const payload = { components: [root], flags: V2 };
  if (event.image) payload.files = [new AttachmentBuilder(event.image, { name: "tela.jpg" })];
  return payload;
}
