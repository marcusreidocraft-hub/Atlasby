import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const BLOCK_START = "# IGNIX CLOUD BLOCK START";
export const BLOCK_END = "# IGNIX CLOUD BLOCK END";

export function blockAction(value) {
  return String(value || "").trim().toLowerCase() === "warn" ? "warn" : "shutdown";
}

export function parseNameList(text) {
  const names = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const clean = line.trim().toLowerCase().replace(/\.$/, "");
    if (!clean || clean.startsWith("#")) continue;
    names.push(clean.split(/\s+/)[0]);
  }
  return [...new Set(names)];
}

export function matchDomain(host, domains) {
  const name = String(host || "").trim().toLowerCase().replace(/\.$/, "").split(":")[0];
  if (!name || !name.includes(".")) return false;
  const blocked = new Set(domains || []);
  const parts = name.split(".");
  for (let index = 0; index < parts.length - 1; index += 1) {
    const candidate = parts.slice(index).join(".");
    if (blocked.has(candidate)) return candidate;
  }
  return "";
}

const CATEGORY_HEADERS = {
  adulto: "porn",
  porn: "porn",
  "pornô": "porn",
  porno: "porn",
  torrent: "torrent",
  pirataria: "piracy",
  "pirataria de jogos": "piracy",
  "jogo pirata": "piracy",
  piracy: "piracy",
};

export function parseCategorizedList(text) {
  let category = "";
  const items = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw) continue;
    if (raw.startsWith("#")) {
      const label = raw.slice(1).trim().toLowerCase();
      if (CATEGORY_HEADERS[label]) category = CATEGORY_HEADERS[label];
      continue;
    }
    const name = raw.toLowerCase().replace(/\.$/, "").split(/\s+/)[0];
    if (name) items.push({ name, category: category || "porn" });
  }
  return items;
}

let catalogCache = null;

export function blockCatalog() {
  if (catalogCache) return catalogCache;
  const root = path.join(process.cwd(), "agent", "blocklists");
  const read = (name) => {
    try {
      return fs.readFileSync(path.join(root, name), "utf8");
    } catch {
      return "";
    }
  };
  catalogCache = {
    domains: parseCategorizedList(read("domains.txt")),
    processes: parseCategorizedList(read("processes.txt")),
  };
  return catalogCache;
}

export function categoryFor(target, type) {
  const catalog = blockCatalog();
  if (type === "processo") {
    const found = matchProcess(target, catalog.processes.map((item) => item.name));
    return catalog.processes.find((item) => item.name === found)?.category || "torrent";
  }
  const host = String(target || "").trim().toLowerCase();
  const found = matchDomain(host, catalog.domains.map((item) => item.name));
  return catalog.domains.find((item) => item.name === found)?.category || "porn";
}

export function categoryLabel(category) {
  if (category === "torrent") return "torrent";
  if (category === "piracy") return "jogo pirata";
  return "pornô";
}

export function matchProcess(name, processes) {
  const base = String(name || "").trim().toLowerCase().replace(/\.exe$/, "");
  if (!base) return "";
  return (processes || []).some((item) => item === base) ? base : "";
}

export function renderHostsBlock(domains) {
  const lines = [BLOCK_START];
  for (const name of domains || []) lines.push(`127.0.0.1 ${name}`, `::1 ${name}`);
  lines.push(BLOCK_END);
  return lines.join("\r\n");
}

export function applyHostsBlock(existing, domains) {
  const block = renderHostsBlock(domains);
  const stripped = String(existing || "").replace(/\r?\n?# IGNIX CLOUD BLOCK START[\s\S]*?# IGNIX CLOUD BLOCK END\r?\n?/g, "");
  const head = stripped.replace(/\s+$/, "");
  return `${head}\r\n${block}\r\n`;
}

export function hostsBlockIntact(hostsText, domains) {
  return String(hostsText || "").includes(renderHostsBlock(domains));
}

export function bearerMatches(header, secret) {
  const given = String(header || "").replace(/^Bearer\s+/i, "").trim();
  const left = Buffer.from(given);
  const right = Buffer.from(String(secret || ""));
  if (!right.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function sniFromClientHello(buffer) {
  const bytes = Buffer.from(buffer || []);
  if (bytes.length < 43 || bytes[0] !== 0x16 || bytes[5] !== 0x01) return "";
  let offset = 43;
  if (offset >= bytes.length) return "";
  offset += 1 + bytes[offset];
  if (offset + 2 > bytes.length) return "";
  offset += 2 + bytes.readUInt16BE(offset);
  if (offset >= bytes.length) return "";
  offset += 1 + bytes[offset];
  if (offset + 2 > bytes.length) return "";
  const extensions = bytes.readUInt16BE(offset);
  offset += 2;
  const end = Math.min(bytes.length, offset + extensions);
  while (offset + 4 <= end) {
    const type = bytes.readUInt16BE(offset);
    const length = bytes.readUInt16BE(offset + 2);
    offset += 4;
    if (offset + length > bytes.length) return "";
    if (type === 0 && length >= 5) {
      const nameType = bytes[offset + 2];
      const nameLength = bytes.readUInt16BE(offset + 3);
      const start = offset + 5;
      if (nameType === 0 && start + nameLength <= bytes.length) return bytes.subarray(start, start + nameLength).toString("utf8").toLowerCase();
    }
    offset += length;
  }
  return "";
}

export function blockText({ shut, machineName, type, target }) {
  const kind = type === "processo" ? "processo" : "site";
  const safeTarget = String(target || "").replace(/[`*]/g, "").slice(0, 180);
  const line = shut
    ? `A IGNIX CLOUD desligou **${machineName}** porque houve uso proibido.`
    : `A IGNIX CLOUD bloqueou um uso proibido em **${machineName}**. A máquina continua ligada.`;
  return `${line}\n${kind}: ${safeTarget}`;
}
