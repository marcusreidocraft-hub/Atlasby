import { AttachmentBuilder, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder } from "discord.js";
import { PLAN_LABEL } from "../services/plans.js";
import { separator, text, V2 } from "../panels/ui.js";

const PURPLE = 0x7c3aed;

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

export function monitorChannelId(settings, config) {
  return settings?.monitorChannelId || config?.monitorChannelId || "";
}

export function renderMonitorCard({ client, machine = {}, offline = false, noScreen = false, at = Date.now(), image = null, imageType = "image/jpeg" }) {
  const when = `<t:${Math.floor(at / 1000)}:T>`;
  const plan = PLAN_LABEL[client.planType] || client.planType || "não informado";
  const fileName = imageType === "image/png" ? "tela.png" : "tela.jpg";
  const statusLine = offline ? "Status: **offline**" : noScreen ? "Status: **online, sem tela**" : "Status: **online**";
  const usage = offline
    ? "Offline. A VM está desligada ou o agente não respondeu."
    : [
      noScreen ? "O agente respondeu. A área de trabalho não está disponível." : "",
      `CPU: ${machine.cpuPercent == null ? "não informado" : `${machine.cpuPercent}%`}${machine.cpu ? ` · ${machine.cpu}` : ""}`,
      `RAM: ${mb(machine.ramUsedMb)} em uso de ${mb(machine.ramTotalMb)}`,
      `Disco: ${machine.diskFreeGb == null ? "não informado" : `${machine.diskFreeGb} GB livres de ${machine.diskTotalGb ?? "?"} GB`}`,
      `Ligada há: ${uptime(machine.uptimeSeconds)}`,
    ].filter(Boolean).join("\n");
  const root = new ContainerBuilder().setAccentColor(PURPLE);
  root.addTextDisplayComponents(text([
    `## ${client.machineName}`,
    "**IGNIX CLOUD**",
    statusLine,
  ].join("\n")));
  root.addSeparatorComponents(separator());
  root.addTextDisplayComponents(text([
    `Cliente: <@${client.userId}> · \`${client.userId}\``,
    `Plano: ${plan}`,
    `IP: ${client.publicIp || "não informado"}`,
    usage,
    `Print: ${when}`,
  ].join("\n")));
  if (image) {
    root.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${fileName}`).setDescription("Tela da máquina"),
    ));
  }
  const payload = { components: [root], flags: V2, allowedMentions: { parse: [] } };
  if (image) payload.files = [new AttachmentBuilder(image, { name: fileName })];
  else payload.attachments = [];
  return payload;
}
