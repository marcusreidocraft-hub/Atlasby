import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, ModalBuilder, SectionBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle, ThumbnailBuilder } from "discord.js";
import { gallery, notice, press, separator, V2, V2_EPHEMERAL } from "../panels/ui.js";
import { announcementFooter, announcementHeading, mentionAllows } from "./model.js";
import { splitLongText } from "./split.js";

function display(content) {
  return new TextDisplayBuilder().setContent(content);
}

function pageRoom(data) {
  const heading = announcementHeading(data.title, data.emoji);
  const foot = announcementFooter(data.footer, data.publishedAt);
  const mention = data.mention?.text || "";
  const first = 3800 - mention.length - heading.length - 12;
  const later = 3800 - foot.length - 12;
  return Math.max(240, Math.min(first, later, 3400));
}

export function renderAnnouncementPages(data) {
  const chunks = splitLongText(data.text, pageRoom(data));
  const pages = chunks.length ? chunks : [data.text];
  return pages.map((text, index) => renderAnnouncementPage(data, text, index, pages.length));
}

function renderAnnouncementPage(data, text, index, total) {
  const root = new ContainerBuilder().setAccentColor(data.color);
  const heading = announcementHeading(data.title, data.emoji);
  const first = index === 0;
  const last = index === total - 1;
  if (first && data.thumbnailUrl) {
    root.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(display(heading))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(data.thumbnailUrl).setDescription("Ignix Cloud PC")));
  } else if (first) {
    root.addTextDisplayComponents(display(heading));
  }
  root.addTextDisplayComponents(display(text));
  root.addSeparatorComponents(separator());
  if (first && data.imageUrl) root.addMediaGalleryComponents(gallery(data.imageUrl));
  if (first) root.addSeparatorComponents(separator());
  if (last) root.addTextDisplayComponents(display(announcementFooter(data.footer, data.publishedAt)));
  if (total > 1) root.addTextDisplayComponents(display(`-# ${index + 1}/${total}`));
  if (last && data.button) {
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(data.button.label).setURL(data.button.url),
    ));
  }
  const components = [];
  if (first && data.mention?.text) components.push(display(data.mention.text));
  components.push(root);
  return { components, flags: V2, allowedMentions: first ? mentionAllows(data.mention) : { parse: [] } };
}

export function renderAnnouncement(data) {
  return renderAnnouncementPages(data)[0];
}

export function renderAnnouncePreview(data, draftId) {
  const pages = renderAnnouncementPages(data);
  const view = pages[0];
  const extra = pages.length > 1
    ? [display(`Texto com ${data.text.length.toLocaleString("pt-BR")} caracteres, em ${pages.length} mensagens. A publicação sai em ordem.`)]
    : [];
  const row = new ActionRowBuilder().addComponents(
    press(`atlas:anuncio:publish:${draftId}`, "Publicar", ButtonStyle.Success),
    press(`atlas:anuncio:part:${draftId}`, "Adicionar parte", ButtonStyle.Secondary),
    press(`atlas:anuncio:edit:${draftId}`, "Editar", ButtonStyle.Secondary),
    press(`atlas:anuncio:cancel:${draftId}`, "Cancelar", ButtonStyle.Danger),
  );
  return { components: [...view.components, ...extra, row], flags: V2_EPHEMERAL, allowedMentions: { parse: [] } };
}

export function renderAnnounceConfirm({ title, url, updated }) {
  const root = new ContainerBuilder();
  root.addTextDisplayComponents(display(`## ${updated ? "Anúncio atualizado" : "Anúncio publicado"}\n${title}\n${url}`));
  root.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Abrir mensagem").setURL(url),
  ));
  return { components: [root], flags: V2_EPHEMERAL, allowedMentions: { parse: [] } };
}

export function announceModal(draftId, data = {}) {
  const title = new TextInputBuilder().setCustomId("titulo").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(200).setPlaceholder("Título do anúncio");
  const long = String(data.text || "").length > 4000;
  const hasFile = Boolean(String(data.fileText || "").trim());
  const text = new TextInputBuilder().setCustomId("texto").setStyle(TextInputStyle.Paragraph).setRequired(!long && !hasFile).setMaxLength(4000).setPlaceholder(hasFile ? "Opcional. Entra antes do arquivo." : long ? "Vazio mantém o texto do arquivo." : "Texto curto. Aceita markdown.");
  const footer = new TextInputBuilder().setCustomId("rodape").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200).setPlaceholder("Texto pequeno opcional");
  const image = new TextInputBuilder().setCustomId("imagem").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(2000).setPlaceholder("https://");
  const button = new TextInputBuilder().setCustomId("botao").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(2000).setPlaceholder("texto|https://");
  if (data.title) title.setValue(String(data.title).slice(0, 200));
  if (data.text && !long) text.setValue(String(data.text).slice(0, 4000));
  if (!long && !hasFile) text.setMinLength(1);
  if (data.footer) footer.setValue(String(data.footer).slice(0, 200));
  if (data.imageUrl && String(data.imageUrl).length <= 2000) image.setValue(String(data.imageUrl));
  if (data.button) {
    const packed = `${data.button.label}|${data.button.url}`;
    if (packed.length <= 2000) button.setValue(packed);
  }
  return new ModalBuilder()
    .setCustomId(`atlas:modal:anuncio:${draftId}`)
    .setTitle(data.title ? "Editar anúncio" : "Novo anúncio")
    .addLabelComponents(
      new LabelBuilder().setLabel("Título").setDescription("Uma linha. O emoji padrão fica ao lado.").setTextInputComponent(title),
      new LabelBuilder().setLabel("Texto").setDescription(hasFile ? "O arquivo .txt ou .md já é o texto. Este campo é opcional." : long ? "Vazio mantém o texto longo. Preencher substitui tudo." : "Até 4000 caracteres. Texto maior: anexe um .txt ou .md no comando.").setTextInputComponent(text),
      new LabelBuilder().setLabel("Rodapé").setDescription("Texto pequeno opcional.").setTextInputComponent(footer),
      new LabelBuilder().setLabel("URL da imagem grande").setDescription("https opcional. O anexo tem prioridade.").setTextInputComponent(image),
      new LabelBuilder().setLabel("Botão").setDescription("Opcional, no formato texto|https://").setTextInputComponent(button),
    );
}

export function announcePartModal(draftId) {
  const part = new TextInputBuilder().setCustomId("parte").setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(1).setMaxLength(4000).setPlaceholder("Próxima parte do texto");
  return new ModalBuilder()
    .setCustomId(`atlas:modal:anuncio-parte:${draftId}`)
    .setTitle("Adicionar parte")
    .addLabelComponents(new LabelBuilder().setLabel("Parte").setDescription("Até 4000 caracteres. Entra depois do texto atual.").setTextInputComponent(part));
}

export function announceError(message, accent) {
  return notice(message, accent);
}
