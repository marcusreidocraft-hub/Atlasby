import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml, renderTranscriptHtml, transcriptFileName } from "../src/tickets/transcript.js";

test("a transcrição HTML escapa o conteúdo e guarda a conversa", () => {
  const ticket = {
    number: 7,
    category: "suporte",
    userId: "200000000000000002",
    reason: "Máquina <offline>",
    createdAt: Date.parse("2026-11-28T12:00:00.000Z"),
  };
  const html = renderTranscriptHtml({
    ticket,
    reason: "Resolvido",
    closedAt: Date.parse("2026-11-28T13:30:00.000Z"),
    opener: { name: "Ana<script>", avatarUrl: "https://cdn.example/ana.png" },
    closer: { name: "Equipe", avatarUrl: "javascript:alert(1)" },
    messages: [{
      author: { username: "Ana", avatarUrl: "https://cdn.example/ana.png" },
      createdTimestamp: Date.parse("2026-11-28T12:05:00.000Z"),
      content: "<script>alert(1)</script>",
      components: [{ type: 17, components: [{ type: 10, content: "Painel da Ignix" }] }],
      embeds: [{ title: "Oferta", description: "T4", fields: [{ name: "Plano", value: "Mensal" }] }],
      attachments: [
        { name: "foto.png", url: "https://cdn.example/foto.png", contentType: "image/png" },
        { name: "nota.txt", url: "https://cdn.example/nota.txt", contentType: "text/plain" },
      ],
    }],
  });
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Máquina &lt;offline&gt;/);
  assert.match(html, /Ana&lt;script&gt;/);
  assert.doesNotMatch(html, /javascript:alert/);
  assert.match(html, /IGNIX CLOUD/);
  assert.match(html, /Suporte #7/);
  assert.match(html, /Ana/);
  assert.match(html, /Equipe/);
  assert.match(html, /Painel da Ignix/);
  assert.match(html, /Oferta/);
  assert.match(html, /Mensal/);
  assert.match(html, /foto\.png/);
  assert.match(html, /<img /);
  assert.match(html, /nota\.txt/);
  assert.match(html, /1 h 30 min/);
  assert.equal(transcriptFileName(ticket), "ignix-suporte-7.html");
  assert.equal(escapeHtml(`"'&<>`), "&quot;&#39;&amp;&lt;&gt;");
});
