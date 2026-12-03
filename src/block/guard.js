import { imageKind, publicIpv4 } from "../services/sunshine.js";
import { bearerMatches, blockAction, blockText } from "./policy.js";

function callerIp(value) {
  return publicIpv4(String(value || "").replace(/^::ffff:/i, ""));
}

function screenshotOf(value) {
  if (!value) return null;
  const bytes = Buffer.from(String(value), "base64");
  if (!imageKind(bytes) || bytes.length > 4_000_000) return null;
  return bytes;
}

function findClients(repo, { ip, vmName }) {
  const clients = repo.listAllClients?.() || [];
  if (ip) return clients.filter((client) => String(client.publicIp || "").trim() === ip);
  const name = String(vmName || "").trim().toLowerCase();
  if (!name) return [];
  return clients.filter((client) => String(client.machineName || "").trim().toLowerCase() === name);
}

export function createBlockGuard({ config, repo, infra, audit, now }) {
  const recent = new Map();
  return {
    async receive(raw, headers = {}, remoteAddress = "") {
      if (!config.agentSecret) return { status: 503, events: [] };
      const header = headers.authorization || headers.Authorization || "";
      if (!bearerMatches(header, config.agentSecret)) return { status: 401, events: [] };
      let body;
      try {
        body = JSON.parse(String(raw || ""));
      } catch {
        return { status: 400, events: [] };
      }
      const type = body?.type === "processo" ? "processo" : body?.type === "dominio" ? "dominio" : "";
      const target = String(body?.target || "").trim().slice(0, 200);
      if (!type || !target) return { status: 400, events: [] };
      const ip = callerIp(remoteAddress) || publicIpv4(body.ip);
      const clients = findClients(repo, { ip, vmName: body.vmName });
      if (!clients.length) return { status: 404, events: [] };
      const action = blockAction(config.blockAction);
      const image = screenshotOf(body.screenshot);
      const events = [];
      for (const client of clients) {
        const key = `${client.id}:${type}:${target}`;
        const seen = recent.get(key) || 0;
        if (now() - seen < 120_000) continue;
        recent.set(key, now());
        let shut = false;
        if (action === "shutdown" && client.infraId && infra?.setPower) {
          try {
            const result = await infra.setPower(client.infraId, "desligada");
            if (result?.mode === "azure") {
              repo.updatePower?.(client.id, "desligada", now());
              shut = true;
            }
          } catch {
            shut = false;
          }
        }
        const detail = shut
          ? `Uso proibido. VM desligada. ${type}: ${target}`
          : `Uso proibido. Aviso. ${type}: ${target}`;
        await audit?.record?.({
          guildId: client.guildId,
          actorId: "agente",
          action: "bloqueio",
          targetUserId: client.userId,
          machineName: client.machineName,
          detail,
        }).catch(() => {});
        events.push({
          client,
          shut,
          action,
          type,
          target,
          image,
          text: blockText({ shut, machineName: client.machineName, type, target }),
        });
      }
      return { status: 200, events };
    },
  };
}
