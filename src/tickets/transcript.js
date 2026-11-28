import { notice, V2 } from "../panels/ui.js";
import { ticketCategory } from "./catalog.js";

export async function collectMessages(channel) {
  try {
    const fetched = await channel?.messages?.fetch?.({ limit: 100 });
    if (!fetched) return [];
    return [...fetched.values()].reverse();
  } catch {
    return [];
  }
}

export function transcriptLines(messages) {
  return messages.map((message) => `${message.author?.username || "sistema"}: ${message.content || "[painel]"}`).join("\n").slice(0, 1500);
}

export async function publishTranscript({ client, ticket, channel, reason, logChannelId, accent }) {
  if (!logChannelId || !client?.channels?.fetch) return { sent: false };
  const history = transcriptLines(await collectMessages(channel));
  const category = ticketCategory(ticket.category).title;
  const log = await client.channels.fetch(logChannelId);
  await log.send({
    components: notice([
      `Transcrição ${category} #${ticket.number}`,
      `Cliente: <@${ticket.userId}>`,
      `Motivo do ticket: ${String(ticket.reason || "").slice(0, 300)}`,
      `Encerramento: ${String(reason || "").slice(0, 180)}`,
      history,
    ].filter(Boolean).join("\n"), accent).components,
    flags: V2,
    allowedMentions: { parse: [] },
  });
  return { sent: true };
}
