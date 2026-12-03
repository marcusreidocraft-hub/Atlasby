import { publicIpv4 } from "../services/sunshine.js";
import { monitorChannelId, renderMonitorCard } from "./panel.js";

const GAP_MS = 1100;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sample(sunshine, client) {
  if (client.powerStatus !== "ligada" || !publicIpv4(client.publicIp) || !sunshine?.configured) {
    return { offline: true, machine: {}, image: null };
  }
  const [stats, shot] = await Promise.all([
    sunshine.stats?.(client.publicIp).catch(() => ({ ok: false })),
    sunshine.screenshot?.(client.publicIp).catch(() => ({ ok: false })),
  ]);
  if (!stats?.ok && !shot?.ok) return { offline: true, machine: {}, image: null };
  return {
    offline: false,
    machine: stats?.ok ? stats.machine || {} : {},
    image: shot?.ok ? shot.bytes : null,
  };
}

async function publish(discord, channelId, saved, payload) {
  if (saved?.messageId && saved.channelId === channelId) {
    try {
      await discord.edit(channelId, saved.messageId, payload);
      return saved.messageId;
    } catch (error) {
      if (Number(error?.code) !== 10008) throw error;
    }
  }
  const sent = await discord.send(channelId, payload);
  return sent?.id || "";
}

export function createMonitor({ config, repo, sunshine, now }) {
  let running = false;
  return {
    async cycle(discord, pause = () => sleep(GAP_MS)) {
      if (running) return { skipped: true, updated: 0 };
      running = true;
      let updated = 0;
      try {
        const clients = repo.listAllClients?.() || [];
        for (const client of clients) {
          const settings = repo.getSettings(client.guildId);
          if (!settings.monitorEnabled) continue;
          const channelId = monitorChannelId(settings, config);
          if (!channelId) continue;
          const sampleResult = await sample(sunshine, client);
          const payload = renderMonitorCard({
            client,
            machine: sampleResult.machine,
            offline: sampleResult.offline,
            at: now(),
            image: sampleResult.image,
          });
          const messageId = await publish(discord, channelId, repo.monitorCard(client.guildId, client.id), payload);
          if (messageId) {
            repo.saveMonitorCard({ guildId: client.guildId, clientId: client.id, channelId, messageId, updatedAt: now() });
            updated += 1;
          }
          await pause();
        }
        return { skipped: false, updated };
      } finally {
        running = false;
      }
    },
  };
}
