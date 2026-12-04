import { ActionRowBuilder, ButtonStyle } from "discord.js";
import { isAdmin } from "../services/admin.js";
import { container, press, text } from "../panels/ui.js";
import { publishTranscript } from "./transcript.js";

export function renderPurgeConfirm(count, accent) {
  return container(accent, (root) => {
    root.addTextDisplayComponents(text([
      "## Apagar tickets",
      `Isso apaga **${count}** ${count === 1 ? "ticket aberto" : "tickets abertos"}.`,
      "A transcrição vai para o canal de logs quando ele existir.",
      "Pedidos ainda não entregues são cancelados. Máquinas já entregues continuam.",
    ].join("\n")));
    root.addActionRowComponents(new ActionRowBuilder().addComponents(
      press("atlas:ticket:purge:yes", "Apagar todos", ButtonStyle.Danger),
      press("atlas:ticket:purge:no", "Cancelar", ButtonStyle.Secondary),
    ));
  });
}

export async function purgeOpenTickets({ guildId, repo, store, config, actor, client, logChannelId, accent, fetchChannel }) {
  if (!isAdmin(actor, config)) return { ok: false, denied: true, removed: 0 };
  const tickets = repo.listOpenSupportTickets(guildId);
  let removed = 0;
  for (const ticket of tickets) {
    const channel = ticket.channelId ? await fetchChannel(ticket.channelId).catch(() => null) : null;
    const voice = ticket.voiceId ? await fetchChannel(ticket.voiceId).catch(() => null) : null;
    await publishTranscript({
      client,
      ticket,
      channel,
      reason: "Tickets apagados pelo administrador.",
      closer: { id: actor.id, name: actor.username || "Administrador", avatarUrl: actor.avatarUrl || "" },
      logChannelId,
      accent,
    }).catch(() => {});
    if (ticket.orderId && store?.order && store?.close) {
      const order = store.order(ticket.orderId);
      if (order && order.status !== "entregue" && order.status !== "cancelado") {
        await store.close(guildId, actor.id, ticket.orderId, "Ticket apagado pelo administrador.").catch(() => {});
      }
    }
    await voice?.delete?.("Tickets apagados").catch(() => {});
    await channel?.delete?.("Tickets apagados").catch(() => {});
    repo.deleteSupportTicket(ticket.id);
    removed += 1;
  }
  return { ok: true, removed };
}
