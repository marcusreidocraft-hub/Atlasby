const LINK = /\[(?:[^\]\\\n]|\\.)*\]\([^)\s]+\)|`[^`\n]+`|https?:\/\/\S+/g;

export const ANNOUNCE_TEXT_MAX = 120_000;
export const TEXT_FILE_BYTES = 200 * 1024;

export function validateTextAttachment(file) {
  if (!file) return { ok: true, empty: true };
  const name = String(file.name || "");
  if (!/\.(txt|md|markdown)$/i.test(name)) return { ok: false, error: "O texto longo precisa ser um arquivo .txt ou .md." };
  const type = String(file.contentType || "").split(";")[0].trim().toLowerCase();
  const textType = !type || type.startsWith("text/") || type === "application/octet-stream" || type.includes("markdown");
  if (!textType) return { ok: false, error: "O anexo precisa ser um arquivo de texto." };
  if (Number(file.size) > TEXT_FILE_BYTES) return { ok: false, error: "O arquivo passa de 200 KB." };
  return { ok: true };
}

export async function readTextAttachment(file, fetchImpl = globalThis.fetch) {
  const check = validateTextAttachment(file);
  if (!check.ok || check.empty) return check;
  let response;
  try {
    response = await fetchImpl(file.url, { signal: AbortSignal.timeout(8000) });
  } catch {
    return { ok: false, error: "Não consegui ler o arquivo de texto." };
  }
  if (!response?.ok) return { ok: false, error: "Não consegui ler o arquivo de texto." };
  const declared = Number(response.headers?.get?.("content-length") || file.size || 0);
  if (declared > TEXT_FILE_BYTES) return { ok: false, error: "O arquivo passa de 200 KB." };
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > TEXT_FILE_BYTES) return { ok: false, error: "O arquivo passa de 200 KB." };
  if (buffer.includes(0)) return { ok: false, error: "O arquivo não é texto UTF-8." };
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer).replace(/^\uFEFF/, "");
  } catch {
    return { ok: false, error: "O arquivo não é texto UTF-8." };
  }
  if (text.length > ANNOUNCE_TEXT_MAX) return { ok: false, error: "O texto passa de 120 mil caracteres." };
  return { ok: true, text };
}

function fenceAt(text) {
  const found = findFence(text);
  if (!found || found.start !== 0) return null;
  return found;
}

function findFence(text) {
  const lines = text.split("\n");
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const open = /^(`{3,}|~{3,})/.exec(lines[index]);
    if (open) {
      const marker = open[1];
      let endLine = index + 1;
      while (endLine < lines.length && !lines[endLine].startsWith(marker)) endLine += 1;
      const closed = endLine < lines.length;
      const block = lines.slice(index, closed ? endLine + 1 : lines.length).join("\n");
      return { start: offset, opener: lines[index], marker, end: closed ? offset + block.length : -1 };
    }
    offset += lines[index].length + 1;
  }
  return null;
}

function cutInsideFence(text, fence, limit) {
  const room = Math.max(fence.start + fence.opener.length + 2, limit - String(fence.marker || "").length - 1);
  const window = text.slice(fence.start, room);
  const line = window.lastIndexOf("\n");
  if (line > fence.opener.length) return fence.start + line + 1;
  return 0;
}

function insideLink(text, index) {
  LINK.lastIndex = 0;
  for (const match of text.matchAll(LINK)) {
    if (index > match.index && index < match.index + match[0].length) return match.index;
  }
  return -1;
}

function fenceCrossing(text, limit) {
  let offset = 0;
  let rest = text;
  while (rest) {
    const fence = findFence(rest);
    if (!fence) return null;
    const start = offset + fence.start;
    const end = fence.end === -1 ? -1 : offset + fence.end;
    if (start < limit && (end === -1 || end > limit)) return { start, end, opener: fence.opener, marker: fence.marker };
    if (end === -1) return null;
    offset = end;
    rest = text.slice(offset);
    if (rest.startsWith("\n")) {
      offset += 1;
      rest = rest.slice(1);
    }
  }
  return null;
}

function chooseCut(text, limit) {
  const fence = fenceCrossing(text, limit);
  if (fence) {
    if (fence.start > 0) return fence.start;
    return cutInsideFence(text, fence, limit);
  }
  const candidates = ["\n\n", "\n", ". ", "! ", "? ", " "];
  for (const token of candidates) {
    let at = text.lastIndexOf(token, Math.max(0, limit - token.length));
    while (at > 0) {
      const link = insideLink(text, at);
      if (link === -1 && at + token.length <= limit) return at + token.length;
      at = text.lastIndexOf(token, Math.max(0, (link === -1 ? at : link) - 1));
    }
  }
  return 0;
}

export function splitLongText(text, limit) {
  const clean = String(text ?? "").replace(/\r\n/g, "\n");
  const room = Math.max(1, Math.floor(limit));
  if (clean.length <= room) return clean ? [clean] : [];
  const out = [];
  let rest = clean;
  let carry = "";
  while (rest) {
    const budget = Math.max(1, room - (carry ? carry.length + 1 : 0));
    if (rest.length <= budget) {
      out.push(carry ? `${carry}\n${rest}` : rest);
      break;
    }
    const cut = chooseCut(rest, budget);
    const at = cut > 0 ? cut : budget;
    let piece = rest.slice(0, at);
    rest = rest.slice(at);
    if (carry) piece = `${carry}\n${piece}`;
    const open = fenceAt(piece);
    if (open && open.end === -1) {
      carry = open.opener;
      piece = piece.endsWith("\n") ? `${piece}${open.marker}` : `${piece}\n${open.marker}`;
    } else {
      carry = "";
    }
    out.push(piece);
  }
  return out;
}
