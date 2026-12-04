import { randomUUID } from "node:crypto";
import { actorFrom, ack, present } from "../components/reply.js";
import { notice } from "../panels/ui.js";
import { V2, V2_EPHEMERAL } from "../panels/ui.js";
import { announcementFromComponents, composeAnnouncement, parseEmoji, parseHexColor, parseHttps, parseMention, parseMessageRef, preferUrl, ANNOUNCE_TEXT_MAX } from "./model.js";
import { readTextAttachment } from "./split.js";
import { announceError, announceModal, announcePartModal, renderAnnounceConfirm, renderAnnouncePreview, renderAnnouncementPages } from "./panel.js";

const DRAFT_MS = 30 * 60 * 1000;

function attachmentUrl(file) {
  const url = String(file?.url || file?.proxyURL || "").trim();
  return url.startsWith("https://") ? url : "";
}

function keepDraft(repo, row) {
  repo.deleteDraft(row.id);
  repo.saveDraft(row);
}

function loadDraft(repo, id, guildId, actorId, now) {
  const draft = repo.getDraft(id);
  if (!draft || draft.kind !== "anuncio" || draft.guildId !== guildId) return { error: "Esse rascunho expirou. Use /anuncio publicar de novo." };
  if (draft.actorId !== actorId) return { error: "Este rascunho é de outro administrador." };
  if (draft.expiresAt <= now) return { error: "Esse rascunho expirou. Use /anuncio publicar de novo." };
  return { draft };
}

function slashExtras(interaction, accent) {
  const color = parseHexColor(interaction.options.getString("cor") ?? "", accent);
  if (!color.ok) return color;
  const emoji = parseEmoji(interaction.options.getString("emoji") ?? "");
  if (!emoji.ok) return emoji;
  const mention = parseMention(interaction.options.getString("mencionar") ?? "");
  if (!mention.ok) return mention;
  const fileImage = attachmentUrl(interaction.options.getAttachment("imagem"));
  if (interaction.options.getAttachment("imagem") && !fileImage) return { ok: false, error: "O anexo da imagem precisa ter um link https." };
  const fileThumb = attachmentUrl(interaction.options.getAttachment("miniatura"));
  if (interaction.options.getAttachment("miniatura") && !fileThumb) return { ok: false, error: "O anexo da miniatura precisa ter um link https." };
  const typedThumb = parseHttps(interaction.options.getString("url_miniatura") ?? "", "A URL da miniatura");
  if (!typedThumb.ok) return typedThumb;
  const textFile = interaction.options.getAttachment("texto");
  return {
    ok: true,
    color: color.color,
    colorText: interaction.options.getString("cor") ?? "",
    emoji: interaction.options.getString("emoji") ?? "",
    mention: interaction.options.getString("mencionar") ?? "",
    attachmentImage: fileImage,
    attachmentThumb: preferUrl(fileThumb, typedThumb.url),
    textFile,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pace(work) {
  try {
    const result = await work();
    await sleep(350);
    return result;
  } catch (error) {
    const retry = Number(error?.retryAfter ?? error?.rawError?.retry_after ?? 0);
    if (error?.status === 429 || error?.code === 429 || retry > 0) {
      await sleep(Math.min((retry || 1) * 1000, 5000));
      return work();
    }
    throw error;
  }
}

async function bodyFile(file) {
  if (!file) return { ok: true, text: "" };
  const read = await readTextAttachment(file);
  if (!read.ok) return read;
  return { ok: true, text: read.text || "" };
}

async function fail(interaction, app, message) {
  if (!interaction.deferred && !interaction.replied) await ack(interaction, false);
  await present(interaction, announceError(message, app.config.panelColor));
}

export async function routeAnnounceCommand(interaction, app, actor) {
  const sub = interaction.options.getSubcommand();
  if (sub === "editar") return openEdit(interaction, app, actor);
  if (sub === "publicar") return openCreate(interaction, app, actor);
  await fail(interaction, app, "Comando não reconhecido.");
}

async function openCreate(interaction, app, actor) {
  const extras = slashExtras(interaction, app.config.panelColor);
  if (!extras.ok) return fail(interaction, app, extras.error);
  const file = await bodyFile(extras.textFile);
  if (!file.ok) return fail(interaction, app, file.error);
  const chosen = interaction.options.getChannel("canal");
  const channel = chosen ?? interaction.channel;
  if (!channel?.isTextBased?.() || channel.isDMBased?.()) return fail(interaction, app, "Escolha um canal de texto do servidor.");
  const id = randomUUID();
  const now = Date.now();
  keepDraft(app.repo, {
    id,
    guildId: interaction.guildId,
    actorId: actor.id,
    kind: "anuncio",
    expiresAt: now + DRAFT_MS,
    payload: {
      channelId: channel.id,
      sourceMessageId: "",
      attachmentImage: extras.attachmentImage,
      attachmentThumb: extras.attachmentThumb,
      color: extras.colorText,
      emoji: extras.emoji,
      mention: extras.mention,
      title: "",
      text: "",
      fileText: file.text,
      footer: "",
      imageUrl: "",
      button: "",
      publishedAt: now,
    },
  });
  await interaction.showModal(announceModal(id, { imageUrl: extras.attachmentImage, fileText: file.text }));
}

async function openEdit(interaction, app, actor) {
  const ref = parseMessageRef(interaction.options.getString("mensagem"), interaction.channelId);
  if (!ref.ok) return fail(interaction, app, ref.error);
  if (ref.guildId && ref.guildId !== interaction.guildId) return fail(interaction, app, "Essa mensagem é de outro servidor.");
  const extras = slashExtras(interaction, app.config.panelColor);
  if (!extras.ok) return fail(interaction, app, extras.error);
  const channel = await interaction.guild.channels.fetch(ref.channelId).catch(() => null);
  if (!channel?.isTextBased?.() || channel.isDMBased?.()) return fail(interaction, app, "Não encontrei essa mensagem.");
  const message = await channel.messages.fetch(ref.messageId).catch(() => null);
  if (!message) return fail(interaction, app, "Não encontrei essa mensagem.");
  if (message.author?.id !== interaction.client.user.id) return fail(interaction, app, "Só edito anúncios publicados por este bot.");
  const direct = app.repo.announcement(interaction.guildId, message.id);
  const rootId = direct?.payload?.rootId || message.id;
  const stored = direct?.payload?.rootId ? app.repo.announcement(interaction.guildId, rootId) : direct;
  const base = stored?.payload ?? direct?.payload ?? announcementFromComponents((message.components ?? []).map((item) => (typeof item.toJSON === "function" ? item.toJSON() : item))) ?? {};
  const file = await bodyFile(extras.textFile);
  if (!file.ok) return fail(interaction, app, file.error);
  const id = randomUUID();
  const now = Date.now();
  const payload = {
    channelId: channel.id,
    sourceMessageId: stored?.messageId || message.id,
    partIds: base.partIds || [stored?.messageId || message.id],
    attachmentImage: extras.attachmentImage,
    attachmentThumb: extras.attachmentThumb || base.thumbnailUrl || "",
    color: extras.colorText || (base.color != null ? `#${base.color.toString(16).padStart(6, "0")}` : ""),
    emoji: extras.emoji || (base.emoji ? base.emoji : "nenhum"),
    mention: extras.mention || (base.mention?.type === "role" ? base.mention.id : base.mention?.text?.replace(/^@/, "") || ""),
    title: base.title || "",
    text: file.text || base.text || "",
    fileText: "",
    footer: base.footer || "",
    imageUrl: base.imageUrl || "",
    button: base.button ? `${base.button.label}|${base.button.url}` : "",
    publishedAt: base.publishedAt || now,
  };
  if (!payload.title || !payload.text) return fail(interaction, app, "Não consegui ler o conteúdo desse anúncio.");
  keepDraft(app.repo, {
    id,
    guildId: interaction.guildId,
    actorId: actor.id,
    kind: "anuncio",
    expiresAt: now + DRAFT_MS,
    payload,
  });
  await interaction.showModal(announceModal(id, {
    title: payload.title,
    text: payload.text,
    footer: payload.footer,
    imageUrl: payload.attachmentImage || payload.imageUrl,
    button: base.button || null,
  }));
}

export async function routeAnnounceComponent(interaction, app) {
  const id = interaction.customId ?? "";
  const modal = /^atlas:modal:anuncio:([0-9a-f-]{36})$/.exec(id);
  const partModal = /^atlas:modal:anuncio-parte:([0-9a-f-]{36})$/.exec(id);
  const button = /^atlas:anuncio:(publish|edit|cancel|part):([0-9a-f-]{36})$/.exec(id);
  if (!modal && !partModal && !button) return false;
  const actor = actorFrom(interaction);
  if (!app.admin.isAdmin(actor)) {
    await fail(interaction, app, "Só um administrador do servidor, ou um cargo de ADMIN_ROLE_IDS, pode fazer isso.");
    return true;
  }
  const draftId = modal?.[1] || partModal?.[1] || button?.[2];
  const loaded = loadDraft(app.repo, draftId, interaction.guildId, actor.id, Date.now());
  if (loaded.error) {
    await fail(interaction, app, loaded.error);
    return true;
  }
  if (modal) return submitModal(interaction, app, loaded.draft);
  if (partModal) return submitPart(interaction, app, loaded.draft);
  if (button[1] === "part") {
    await interaction.showModal(announcePartModal(draftId));
    return true;
  }
  if (button[1] === "edit") {
    const composed = viewFromDraft(loaded.draft.payload, app.config.panelColor);
    if (!composed.ok) return fail(interaction, app, composed.error);
    await interaction.showModal(announceModal(draftId, composed.value));
    return true;
  }
  if (button[1] === "cancel") return cancelDraft(interaction, app, loaded.draft);
  return publishDraft(interaction, app, actor, loaded.draft);
}

function viewFromDraft(payload, accent) {
  return composeAnnouncement({
    title: payload.title,
    text: payload.text,
    footer: payload.footer,
    imageUrl: payload.imageUrl,
    attachmentImage: payload.attachmentImage,
    thumbnailUrl: "",
    attachmentThumb: payload.attachmentThumb,
    button: payload.button,
    color: payload.color,
    emoji: payload.emoji,
    mention: payload.mention,
    publishedAt: payload.publishedAt,
  }, { accent });
}

function joinedText(current, typed, fileText) {
  const note = String(typed || "").trim();
  const file = String(fileText || "").trim();
  if (file) return [note, file].filter(Boolean).join("\n\n");
  if (note) return note;
  return String(current || "").trim();
}

async function submitModal(interaction, app, draft) {
  const text = joinedText(draft.payload.text, interaction.fields.getTextInputValue("texto"), draft.payload.fileText);
  if (!text) return fail(interaction, app, "Informe o texto do anúncio.");
  if (text.length > ANNOUNCE_TEXT_MAX) return fail(interaction, app, "O texto pode ter no máximo 120 mil caracteres.");
  const payload = {
    ...draft.payload,
    title: interaction.fields.getTextInputValue("titulo"),
    text,
    fileText: "",
    footer: interaction.fields.getTextInputValue("rodape"),
    imageUrl: interaction.fields.getTextInputValue("imagem"),
    button: interaction.fields.getTextInputValue("botao"),
  };
  const composed = viewFromDraft(payload, app.config.panelColor);
  if (!composed.ok) return fail(interaction, app, composed.error);
  const next = { ...draft, payload: { ...payload, publishedAt: composed.value.publishedAt }, expiresAt: Date.now() + DRAFT_MS };
  keepDraft(app.repo, next);
  await ack(interaction, false);
  await present(interaction, renderAnnouncePreview(composed.value, draft.id));
  return true;
}

async function submitPart(interaction, app, draft) {
  const piece = interaction.fields.getTextInputValue("parte").trim();
  const text = [draft.payload.text, piece].filter(Boolean).join("\n\n");
  if (text.length > ANNOUNCE_TEXT_MAX) return fail(interaction, app, "O texto pode ter no máximo 120 mil caracteres.");
  const payload = { ...draft.payload, text, fileText: "" };
  const composed = viewFromDraft(payload, app.config.panelColor);
  if (!composed.ok) return fail(interaction, app, composed.error);
  const next = { ...draft, payload, expiresAt: Date.now() + DRAFT_MS };
  keepDraft(app.repo, next);
  await ack(interaction, false);
  await present(interaction, renderAnnouncePreview(composed.value, draft.id));
  return true;
}

async function cancelDraft(interaction, app, draft) {
  app.repo.deleteDraft(draft.id);
  await interaction.deferUpdate();
  await interaction.editReply({
    components: notice("Anúncio cancelado.", app.config.panelColor).components,
    flags: V2_EPHEMERAL,
    allowedMentions: { parse: [] },
  });
  return true;
}

async function publishDraft(interaction, app, actor, draft) {
  const composed = viewFromDraft(draft.payload, app.config.panelColor);
  if (!composed.ok) return fail(interaction, app, composed.error);
  await interaction.deferUpdate();
  app.repo.deleteDraft(draft.id);
  try {
    const channel = await interaction.guild.channels.fetch(draft.payload.channelId);
    if (!channel?.isTextBased?.() || channel.isDMBased?.()) throw new Error("canal");
    const pages = renderAnnouncementPages(composed.value);
    const existing = draft.payload.partIds || (draft.payload.sourceMessageId ? [draft.payload.sourceMessageId] : []);
    const ids = [];
    for (let index = 0; index < pages.length; index += 1) {
      const view = pages[index];
      const body = { components: view.components, flags: V2, allowedMentions: view.allowedMentions };
      const current = existing[index] ? await channel.messages.fetch(existing[index]).catch(() => null) : null;
      const message = current
        ? await pace(() => current.edit(body))
        : await pace(() => channel.send(body));
      ids.push(message.id);
    }
    for (const extra of existing.slice(pages.length)) {
      const message = await channel.messages.fetch(extra).catch(() => null);
      if (message) await pace(() => message.delete());
      app.repo.deleteAnnouncement(interaction.guildId, extra);
    }
    const saved = { ...composed.value, partIds: ids };
    ids.forEach((messageId, index) => {
      app.repo.saveAnnouncement({
        messageId,
        guildId: interaction.guildId,
        channelId: channel.id,
        payload: index === 0 ? saved : { ...saved, rootId: ids[0] },
        updatedAt: Date.now(),
      });
    });
    const url = `https://discord.com/channels/${interaction.guildId}/${channel.id}/${ids[0]}`;
    await interaction.editReply({
      components: renderAnnounceConfirm({ title: composed.value.title, url, updated: Boolean(draft.payload.sourceMessageId) }).components,
      flags: V2_EPHEMERAL,
      allowedMentions: { parse: [] },
    });
    await app.audit?.record?.({
      guildId: interaction.guildId,
      actorId: actor.id,
      action: draft.payload.sourceMessageId ? "Anúncio editado" : "Anúncio publicado",
      detail: `${composed.value.title} em <#${channel.id}> ${url}`,
    });
  } catch {
    keepDraft(app.repo, draft);
    await interaction.editReply({
      components: notice("Não consegui publicar neste canal. Confira as permissões do bot.", app.config.panelColor).components,
      flags: V2_EPHEMERAL,
      allowedMentions: { parse: [] },
    });
  }
  return true;
}
