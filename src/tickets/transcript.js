import { notice, V2 } from "../panels/ui.js";
import { formatStamp } from "../services/plans.js";
import { ticketCategory } from "./catalog.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch { /* ignora */ }
  return "";
}

function durationLabel(start, end) {
  const minutes = Math.max(0, Math.floor((Number(end) - Number(start)) / 60000));
  if (!Number.isFinite(minutes) || minutes < 1) return "menos de 1 minuto";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 48) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} d ${hours % 24} h`;
}

function componentLines(components) {
  const lines = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const raw = typeof node.toJSON === "function" ? node.toJSON() : node;
    if (typeof raw.content === "string" && raw.content.trim()) lines.push(raw.content);
    for (const child of raw.components || []) walk(child);
  };
  for (const item of components || []) walk(item);
  return lines;
}

function embedBlocks(embeds) {
  return (embeds || []).map((embed) => {
    const data = embed?.data || embed || {};
    const fields = (data.fields || []).map((field) => `<div class="field"><strong>${escapeHtml(field.name)}</strong><p>${escapeHtml(field.value)}</p></div>`).join("");
    const image = safeUrl(data.image?.url || data.image);
    return `<article class="embed">
      ${data.title ? `<h4>${escapeHtml(data.title)}</h4>` : ""}
      ${data.description ? `<p>${escapeHtml(data.description)}</p>` : ""}
      ${fields}
      ${image ? `<img src="${escapeHtml(image)}" alt="">` : ""}
    </article>`;
  }).join("");
}

function attachmentBlocks(attachments) {
  const list = attachments?.values ? [...attachments.values()] : [...(attachments || [])];
  return list.map((file) => {
    const url = safeUrl(file.url || file.proxyURL);
    const name = escapeHtml(file.name || "arquivo");
    if (!url) return `<p class="file">${name}</p>`;
    if (String(file.contentType || "").startsWith("image/")) return `<a href="${escapeHtml(url)}"><img src="${escapeHtml(url)}" alt="${name}"></a>`;
    return `<a class="file" href="${escapeHtml(url)}">${name}</a>`;
  }).join("");
}

function personBlock(person, fallback) {
  const name = escapeHtml(person?.name || fallback);
  const avatar = safeUrl(person?.avatarUrl);
  const face = avatar
    ? `<img class="avatar" src="${escapeHtml(avatar)}" alt="">`
    : `<span class="avatar placeholder"></span>`;
  return `${face}<strong>${name}</strong>`;
}

export function transcriptFileName(ticket) {
  const kind = String(ticket?.category || "atendimento").toLowerCase().replace(/[^a-z0-9-]/g, "") || "atendimento";
  return `ignix-${kind}-${Number(ticket?.number) || 0}.html`;
}

export function renderTranscriptHtml({ ticket, messages = [], reason = "", opener, closer, closedAt = Date.now() }) {
  const category = ticketCategory(ticket?.category);
  const opened = formatStamp(ticket?.createdAt);
  const closed = formatStamp(closedAt);
  const rows = messages.map((message) => {
    const author = message.author || {};
    const avatar = safeUrl(typeof author.displayAvatarURL === "function" ? author.displayAvatarURL({ size: 128 }) : author.avatarUrl);
    const name = escapeHtml(author.username || author.globalName || "sistema");
    const when = formatStamp(message.createdTimestamp || message.createdAt);
    const lines = [message.content, ...componentLines(message.components)].filter((line) => String(line || "").trim());
    return `<article class="message">
      ${avatar ? `<img class="avatar" src="${escapeHtml(avatar)}" alt="">` : `<span class="avatar placeholder"></span>`}
      <div>
        <header><strong>${name}</strong><time>${escapeHtml(when)}</time></header>
        ${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("") || "<p class=\"muted\">Painel sem texto.</p>"}
        ${embedBlocks(message.embeds)}
        ${attachmentBlocks(message.attachments)}
      </div>
    </article>`;
  }).join("");
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>IGNIX CLOUD · ${escapeHtml(category.title)} #${escapeHtml(ticket?.number)}</title>
<style>
  body { margin: 0; background: #f4f5f7; color: #1f2328; font: 15px/1.5 "Segoe UI", sans-serif; }
  main { max-width: 820px; margin: 0 auto; padding: 32px 16px 64px; }
  header.top { background: #2b2d31; color: #f4f5f7; border-radius: 16px; padding: 24px; }
  header.top p { margin: 4px 0; color: #d6d8dc; }
  header.top h1 { margin: 0 0 8px; font-size: 22px; }
  .who { display: flex; gap: 16px; align-items: center; margin-top: 16px; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; background: #6d7178; }
  .placeholder { display: inline-block; }
  .log { margin-top: 16px; background: #fff; border: 1px solid #e3e5e8; border-radius: 16px; padding: 8px 16px 16px; }
  .message { display: flex; gap: 12px; padding: 12px 0; border-top: 1px solid #eceef1; }
  .message header { display: flex; gap: 8px; align-items: baseline; }
  time, .muted { color: #6d7178; font-size: 12px; }
  p { margin: 4px 0; white-space: pre-wrap; }
  .embed, a.file { display: block; margin-top: 8px; padding: 10px 12px; background: #f4f5f7; border-left: 3px solid #2b2d31; border-radius: 8px; color: inherit; }
  img { max-width: 100%; border-radius: 8px; }
  .field strong { display: block; }
</style>
</head>
<body>
<main>
  <header class="top">
    <h1>IGNIX CLOUD</h1>
    <p>${escapeHtml(category.title)} #${escapeHtml(ticket?.number)}</p>
    <p>Aberto em ${escapeHtml(opened)} · fechado em ${escapeHtml(closed)} · ${escapeHtml(durationLabel(ticket?.createdAt, closedAt))}</p>
    <div class="who">${personBlock(opener, "Cliente")}<span>abriu</span>${personBlock(closer, "Equipe")}<span>encerrou</span></div>
    <p>Motivo: ${escapeHtml(ticket?.reason || "não informado")}</p>
    <p>Encerramento: ${escapeHtml(reason || "não informado")}</p>
  </header>
  <section class="log">
    ${rows || `<p class="muted">Nenhuma mensagem foi lida.</p>`}
  </section>
</main>
</body>
</html>`;
}

export async function collectMessages(channel) {
  try {
    const fetched = await channel?.messages?.fetch?.({ limit: 100 });
    if (!fetched) return [];
    return [...fetched.values()].reverse();
  } catch {
    return [];
  }
}

async function openerOf(client, ticket, given) {
  if (given?.name) return given;
  if (!client?.users?.fetch || !ticket?.userId) return { id: ticket?.userId || "", name: "Cliente", avatarUrl: "" };
  try {
    const user = await client.users.fetch(ticket.userId);
    return {
      id: user.id,
      name: user.globalName || user.username || "Cliente",
      avatarUrl: user.displayAvatarURL?.({ size: 128 }) || "",
    };
  } catch {
    return { id: ticket.userId, name: "Cliente", avatarUrl: "" };
  }
}

export async function publishTranscript({ client, ticket, channel, reason, closer, logChannelId, accent, opener }) {
  const messages = await collectMessages(channel);
  const person = await openerOf(client, ticket, opener);
  const html = renderTranscriptHtml({
    ticket,
    messages,
    reason,
    opener: person,
    closer,
    closedAt: Date.now(),
  });
  const file = () => ({ attachment: Buffer.from(html, "utf8"), name: transcriptFileName(ticket) });
  const category = ticketCategory(ticket.category).title;
  let sent = false;
  if (logChannelId && client?.channels?.fetch) {
    const log = await client.channels.fetch(logChannelId);
    await log.send({
      components: notice([
        `Transcrição ${category} #${ticket.number}`,
        `Cliente: <@${ticket.userId}>`,
        `Encerramento: ${String(reason || "").slice(0, 180)}`,
        "O arquivo HTML está anexado.",
      ].join("\n"), accent).components,
      files: [file()],
      flags: V2,
      allowedMentions: { parse: [] },
    });
    sent = true;
  }
  if (client?.users?.fetch && ticket?.userId) {
    await client.users.fetch(ticket.userId).then((user) => user.send({
      components: notice("A transcrição do seu atendimento na Ignix Cloud PC está anexada.", accent).components,
      files: [file()],
      flags: V2,
      allowedMentions: { parse: [] },
    })).catch(() => {});
  }
  return { sent, html };
}
