import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonStyle } from "discord.js";
import { container, notice, press, separator, text } from "../panels/ui.js";

function clientSnapshot(client, cards, sessions) {
  return { ...client, monitorCards: cards, pinSessions: sessions };
}

export function renderClearClients(count, confirmationId) {
  return container(0xed4245, (root) => {
    root.addTextDisplayComponents(text([
      "## Limpar clientes",
      "**IGNIX CLOUD**",
      count
        ? `Há **${count}** cliente(s) neste servidor.`
        : "Nenhum cliente neste servidor. Nada para apagar.",
      "A confirmação apaga os cadastros, o vínculo da VM, o PIN, as sessões, os cards de monitoramento e o vínculo de revendedor com a VM.",
      "Pedidos, pagamentos, logs e a configuração da loja ficam. A Azure não é alterada. Os cargos no Discord não mudam.",
    ].join("\n")));
    if (!count || !confirmationId) return;
    root.addSeparatorComponents(separator());
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press(`atlas:admin:clients:yes:${confirmationId}`, "Confirmar", ButtonStyle.Danger),
      press(`atlas:admin:clients:no:${confirmationId}`, "Cancelar", ButtonStyle.Secondary),
    ));
  });
}

export function createClientWipe({ config, repo, audit, now }) {
  return {
    ask(guildId, actor, allowed) {
      if (!allowed) return notice("Só um administrador do servidor, ou um cargo de ADMIN_ROLE_IDS, pode fazer isso.", config.panelColor);
      const clients = repo.listClients(guildId);
      if (!clients.length) return renderClearClients(0, "");
      const confirmation = {
        id: randomUUID(),
        guildId,
        userId: actor.id,
        clientId: actor.id,
        action: "limpar-clientes",
        expiresAt: now() + (config.confirmationTtlMs || 60_000),
      };
      repo.saveConfirmation(confirmation);
      return renderClearClients(clients.length, confirmation.id);
    },
    cancel(guildId, actor, confirmationId) {
      const confirmation = repo.getConfirmation(confirmationId);
      if (!confirmation || confirmation.guildId !== guildId || confirmation.userId !== actor.id || confirmation.action !== "limpar-clientes") {
        return notice("Esta confirmação não é sua.", config.panelColor);
      }
      repo.consumeConfirmation(confirmationId, now());
      return notice("Limpeza cancelada. Nenhum cliente foi apagado.", config.panelColor);
    },
    async confirm(guildId, actor, confirmationId, deleteMessage = async () => {}) {
      const confirmation = repo.getConfirmation(confirmationId);
      if (!confirmation || confirmation.guildId !== guildId || confirmation.userId !== actor.id || confirmation.action !== "limpar-clientes") {
        return notice("Esta confirmação não é sua. Nada foi alterado.", config.panelColor);
      }
      if (confirmation.usedAt || confirmation.expiresAt <= now()) {
        return notice("A confirmação expirou ou já foi usada. Nada foi alterado.", config.panelColor);
      }
      if (!repo.consumeConfirmation(confirmationId, now())) {
        return notice("A confirmação expirou ou já foi usada. Nada foi alterado.", config.panelColor);
      }
      const clients = repo.listClients(guildId);
      const cards = repo.listMonitorCards(guildId);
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
        clients: clients.map((client) => clientSnapshot(
          client,
          cardsByClient.get(client.id) || [],
          repo.pinSessionsForClient?.(guildId, client.id) || [],
        )),
        resellerVms: repo.resellerVmsByGuild?.(guildId) || [],
        note: "Pedidos, pagamentos, logs e a loja não entram neste apagamento. Cargos do Discord não foram alterados.",
      };
      const stamp = backup.at.replace(/[:.]/g, "-");
      const file = path.join(config.dataDir || "data", `clients-wipe-${stamp}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(backup));
      for (const card of cards) {
        await deleteMessage(card.channelId, card.messageId).catch(() => {});
        repo.deleteMonitorCard(guildId, card.clientId);
      }
      repo.deletePinSessionsByGuild?.(guildId);
      repo.deleteResellerVmsByGuild?.(guildId);
      const removed = repo.removeClients(guildId);
      await audit?.record?.({
        guildId,
        actorId: actor.id,
        action: "limpar_clientes",
        detail: `${removed} cliente(s) apagado(s) no bot. A Azure não foi alterada.`,
      }).catch(() => {});
      return notice(`${removed} cliente(s) apagado(s). Pedidos, pagamentos e a Azure não foram alterados.`, config.panelColor);
    },
  };
}
