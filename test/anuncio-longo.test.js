import assert from "node:assert/strict";
import test from "node:test";
import { readTextAttachment, splitLongText, validateTextAttachment } from "../src/announce/split.js";
import { composeAnnouncement } from "../src/announce/model.js";
import { renderAnnouncementPages } from "../src/announce/panel.js";

function prose(size) {
  let text = "";
  let index = 0;
  while (text.length < size) {
    text += `palavra${index} `;
    index += 1;
  }
  return text.trimEnd();
}

function fencesOf(part) {
  return part.split("\n").filter((line) => /^`{3,}/.test(line)).length;
}

test("o texto longo quebra em partes sem cortar palavra nem bloco", () => {
  for (const size of [70_000, 100_000]) {
    const text = prose(size);
    assert.ok(text.length >= size);
    const parts = splitLongText(text, 3000);
    assert.ok(parts.length > 1);
    assert.equal(parts.join(""), text);
    for (const part of parts) {
      assert.ok(part.length <= 3000);
      for (const word of part.split(/\s+/).filter(Boolean)) assert.match(word, /^palavra\d+$/);
    }
  }
  const link = "Veja [o painel](https://example.com/painel) agora mesmo.";
  const linked = Array.from({ length: 80 }, () => link).join(" ");
  const linkedParts = splitLongText(linked, 180);
  assert.equal(linkedParts.join(""), linked);
  for (const part of linkedParts) {
    assert.ok(part.length <= 180);
    assert.equal((part.match(/\[/g) || []).length, (part.match(/\]\(/g) || []).length);
  }
  const code = `Antes do bloco.\n\n\`\`\`js\n${"const valor = 1;\n".repeat(80)}\`\`\`\n\nDepois do bloco.`;
  const codeParts = splitLongText(code, 220);
  assert.ok(codeParts.length > 1);
  for (const part of codeParts) {
    assert.equal(fencesOf(part) % 2, 0);
    assert.ok(part.length <= 260);
  }
  assert.match(codeParts.join("\n"), /const valor = 1;/);
  assert.match(codeParts[0], /Antes do bloco/);
  assert.match(codeParts.at(-1), /Depois do bloco/);
});

test("o anexo de texto só aceita UTF-8 curto", async () => {
  assert.equal(validateTextAttachment(null).empty, true);
  assert.match(validateTextAttachment({ name: "foto.png", size: 10, contentType: "image/png" }).error, /txt ou \.md/);
  assert.match(validateTextAttachment({ name: "nota.txt", size: 10, contentType: "image/png" }).error, /texto/);
  assert.match(validateTextAttachment({ name: "nota.txt", size: 201 * 1024, contentType: "text/plain" }).error, /200 KB/);
  const binary = await readTextAttachment({
    name: "nota.txt",
    size: 4,
    contentType: "text/plain",
    url: "https://cdn.example/nota.txt",
  }, async () => ({
    ok: true,
    headers: { get: () => "4" },
    async arrayBuffer() { return Uint8Array.from([0x61, 0x00, 0x62, 0x63]).buffer; },
  }));
  assert.match(binary.error, /UTF-8/);
  const read = await readTextAttachment({
    name: "aviso.md",
    size: 11,
    contentType: "text/markdown",
    url: "https://cdn.example/aviso.md",
  }, async () => ({
    ok: true,
    headers: { get: () => "11" },
    async arrayBuffer() { return Buffer.from("\uFEFFOlá Ignix"); },
  }));
  assert.equal(read.text, "Olá Ignix");
  const composed = composeAnnouncement({ title: "Aviso", text: prose(100_000) });
  assert.equal(composed.ok, true);
  const pages = renderAnnouncementPages(composed.value);
  assert.ok(pages.length > 1);
  assert.equal(pages[0].allowedMentions.parse.length, 0);
  const first = JSON.stringify(pages[0]);
  const second = JSON.stringify(pages[1]);
  assert.match(first, /# <:megaphone:1568512322450882665> Aviso/);
  assert.match(first, /1\/\d+/);
  assert.doesNotMatch(second, /# <:megaphone/);
  assert.match(second, /2\/\d+/);
  for (const page of pages) {
    const texts = [];
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (typeof node.content === "string") texts.push(node.content);
      for (const value of Object.values(node)) if (Array.isArray(value) || (value && typeof value === "object")) walk(value);
    };
    walk(page.components.map((item) => item.toJSON()));
    assert.ok(texts.join("").length <= 4000);
  }
});
