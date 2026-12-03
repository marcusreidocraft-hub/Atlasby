import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonStyle } from "discord.js";
import { container, notice, press, separator, text } from "../panels/ui.js";

function snapshotOf(client, cards, sessions) {
  return {
    id: client.id,
    userId: client.userId,
    clientName: client.clientName,
    machineName: client.machineName,
    publicIp: client.publicIp,
    infraId: client.infraId,
    powerStatus: client.powerStatus,
    pinCipher: client.pinCipher,
    pinHash: client.pinHash,
    rdpUser: client.rdpUser,
    rdpPasswordCipher: client.rdpPasswordCipher,
    planType: client.planType,
    startedAt: client.startedAt,
    expiresAt: client.expiresAt,
    monitorCards: cards,
    pinSessions: sessions,
  };
}

export function renderClearMachines(count, confirmationId) {
  return container(0xed4245, (root) => {
    root.addTextDisplayComponents(text([
      "## Limpar máquinas",
      "**IGNIX CLOUD**",
      count
        ? `Há **${count}** máquina(s) vinculada(s) a clientes.`
        : "Nenhuma máquina vinculada. Nada para limpar.",
      "A confirmação tira nome, IP, recurso, PIN, sessões e o estado de energia. Clientes, planos, vencimentos, pagamentos e o histórico ficam.",
      "A Azure não é alterada.",
    ].join("\n")));
    if (!count || !confirmationId) return;
    root.addSeparatorComponents(separator());
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press(`atlas:admin:machines:yes:${confirmationId}`, "Confirmar", ButtonStyle.Danger),
      press(`atlas:admin:machines:no:${confirmationId}`, "Cancelar", ButtonStyle.Secondary),
    ));
  });
}

function targetsOf(repo, guildId) {
  const byId = new Map(repo.linkedMachines(guildId).map((client) => [client.id, client]));
  for (const card of repo.listMonitorCards(guildId)) {
    if (byId.has(card.clientId)) continue;
    const client = repo.getById(guildId, card.clientId);
    if (client) byId.set(client.id, client);
  }
  return [...byId.values()];
}

export function createUnlink({ config, repo, audit, now }) {
  return {
    ask(guildId, actor, allowed) {
      if (!allowed) return notice("Só um administrador do servidor, ou um cargo de ADMIN_ROLE_IDS, pode fazer isso.", config.panelColor);
      const linked = targetsOf(repo, guildId);
      if (!linked.length) return renderClearMachines(0, "");
      const confirmation = {
        id: randomUUID(),
        guildId,
        userId: actor.id,
        clientId: actor.id,
        action: "limpar-maquinas",
        expiresAt: now() + (config.confirmationTtlMs || 60_000),
      };
      repo.saveConfirmation(confirmation);
      return renderClearMachines(linked.length, confirmation.id);
    },
    cancel(guildId, actor, confirmationId) {
      const confirmation = repo.getConfirmation(confirmationId);
      if (!confirmation || confirmation.guildId !== guildId || confirmation.userId !== actor.id || confirmation.action !== "limpar-maquinas") {
        return notice("Esta confirmação não é sua.", config.panelColor);
      }
      repo.consumeConfirmation(confirmationId, now());
      return notice("Limpeza cancelada. Nenhuma máquina foi alterada.", config.panelColor);
    },
    async confirm(guildId, actor, confirmationId, deleteMessage = async () => {}) {
      const confirmation = repo.getConfirmation(confirmationId);
      if (!confirmation || confirmation.guildId !== guildId || confirmation.userId !== actor.id || confirmation.action !== "limpar-maquinas") {
        return notice("Esta confirmação não é sua. Nada foi alterado.", config.panelColor);
      }
      if (confirmation.usedAt || confirmation.expiresAt <= now()) {
        return notice("A confirmação expirou ou já foi usada. Nada foi alterado.", config.panelColor);
      }
      if (!repo.consumeConfirmation(confirmationId, now())) {
        return notice("A confirmação expirou ou já foi usada. Nada foi alterado.", config.panelColor);
      }
      const linked = targetsOf(repo, guildId);
      const cards = repo.listMonitorCards(guildId).filter((card) => linked.some((client) => client.id === card.clientId));
      const cardsByClient = new Map();
      for (const card of cards) {
        const list = cardsByClient.get(card.clientId) || [];
        list.push(card);
        cardsByClient.set(card.clientId, list);
      }
      const backup = {
        at: new Date(now()).toISOString(),
        guildId,
        actorId: actor.id,
        clients: linked.map((client) => snapshotOf(client, cardsByClient.get(client.id) || [], repo.pinSessionsForClient?.(guildId, client.id) || [])),
      };
      const stamp = backup.at.replace(/[:.]/g, "-");
      const file = path.join(config.dataDir || "data", `vm-unlink-${stamp}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(backup));
      for (const client of linked) {
        repo.clearMachineLink(guildId, client.id, now());
        repo.deletePinSessions?.(guildId, client.id);
      }
      for (const card of cards) {
        await deleteMessage(card.channelId, card.messageId).catch(() => {});
        repo.deleteMonitorCard(guildId, card.clientId);
      }
      await audit?.record?.({
        guildId,
        actorId: actor.id,
        action: "limpar_maquinas",
        detail: `${linked.length} vínculo(s) de máquina removido(s) no bot. A Azure não foi alterada.`,
      }).catch(() => {});
      return notice(`${linked.length} máquina(s) desvinculada(s). Clientes e planos continuam. A Azure não foi alterada.`, config.panelColor);
    },
  };
}
