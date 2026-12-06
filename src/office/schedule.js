export const TIMEZONE = "America/Sao_Paulo";

export const LOCK_PERMISSIONS = Object.freeze([
  "SendMessages",
  "SendMessagesInThreads",
  "CreatePublicThreads",
  "CreatePrivateThreads",
  "AddReactions",
]);

export const DEFAULT_CLOSE_MESSAGE = "**IGNIX CLOUD**\nO atendimento encerrou. As mensagens deste canal ficam pausadas até a próxima abertura.";
export const DEFAULT_OPEN_MESSAGE = "**IGNIX CLOUD**\nO atendimento está aberto. Pode enviar sua mensagem.";

export const WEEKDAYS = Object.freeze([
  { id: 1, short: "Seg", name: "segunda" },
  { id: 2, short: "Ter", name: "terça" },
  { id: 3, short: "Qua", name: "quarta" },
  { id: 4, short: "Qui", name: "quinta" },
  { id: 5, short: "Sex", name: "sexta" },
  { id: 6, short: "Sáb", name: "sábado" },
  { id: 0, short: "Dom", name: "domingo" },
]);

const WEEK = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function defaultOffice() {
  const days = {};
  for (const id of [1, 2, 3, 4, 5]) days[id] = { mode: "range", open: "08:00", close: "22:00" };
  days[6] = { mode: "all-open" };
  days[0] = { mode: "all-open" };
  return {
    enabled: false,
    timezone: TIMEZONE,
    days,
    channelIds: [],
    roleIds: [],
    blockTickets: false,
    announce: true,
    closeMessage: DEFAULT_CLOSE_MESSAGE,
    openMessage: DEFAULT_OPEN_MESSAGE,
    override: "",
    overrideUntil: 0,
    applied: "",
  };
}

function snowflake(id) {
  return /^\d{17,20}$/.test(String(id || ""));
}

export function officeOf(settings) {
  const base = defaultOffice();
  const stored = settings?.ticket?.office;
  if (!stored || typeof stored !== "object") return base;
  const days = { ...base.days };
  for (const [key, rule] of Object.entries(stored.days || {})) {
    if (!rule || typeof rule !== "object") continue;
    days[Number(key)] = rule.mode === "range"
      ? { mode: "range", open: rule.open, close: rule.close }
      : { mode: rule.mode === "all-closed" ? "all-closed" : "all-open" };
  }
  return {
    ...base,
    enabled: stored.enabled === true,
    timezone: TIMEZONE,
    days,
    channelIds: (stored.channelIds || []).filter(snowflake).slice(0, 25),
    roleIds: (stored.roleIds || []).filter(snowflake).slice(0, 25),
    blockTickets: stored.blockTickets === true,
    announce: stored.announce !== false,
    closeMessage: String(stored.closeMessage || DEFAULT_CLOSE_MESSAGE).slice(0, 500),
    openMessage: String(stored.openMessage || DEFAULT_OPEN_MESSAGE).slice(0, 500),
    override: stored.override === "open" || stored.override === "closed" ? stored.override : "",
    overrideUntil: Number(stored.overrideUntil) || 0,
    applied: stored.applied === "open" || stored.applied === "closed" ? stored.applied : "",
  };
}

export function parseClock(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? "").trim());
  if (!match) return "";
  return `${String(Number(match[1])).padStart(2, "0")}:${match[2]}`;
}

export function clockMinutes(clock) {
  const [hour, minute] = String(clock || "").split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return 0;
  return hour * 60 + minute;
}

export function parseDayInput(openRaw, closeRaw) {
  const openText = String(openRaw ?? "").trim().toLowerCase();
  if (["aberto", "aberta", "livre", "sem restrição", "sem restricao"].includes(openText)) {
    return { ok: true, rule: { mode: "all-open" } };
  }
  if (["fechado", "fechada"].includes(openText)) {
    return { ok: true, rule: { mode: "all-closed" } };
  }
  const open = parseClock(openRaw);
  const close = parseClock(closeRaw);
  if (!open || !close) {
    return { ok: false, error: "Use HH:MM na abertura e no fechamento, ou escreva aberto ou fechado." };
  }
  return { ok: true, rule: { mode: "range", open, close } };
}

export function zonedParts(date, timeZone = TIMEZONE) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const bag = {};
  for (const part of fmt.formatToParts(date)) bag[part.type] = part.value;
  let hour = Number(bag.hour);
  if (hour === 24) hour = 0;
  return { weekday: WEEK[bag.weekday], hour, minute: Number(bag.minute), minutes: hour * 60 + Number(bag.minute) };
}

function dayRule(office, weekday) {
  return office.days[weekday] || office.days[String(weekday)] || { mode: "all-open" };
}

export function scheduledOpen(office, date) {
  const { weekday, minutes } = zonedParts(date, office.timezone || TIMEZONE);
  const yesterday = dayRule(office, (weekday + 6) % 7);
  if (yesterday.mode === "range") {
    const open = clockMinutes(yesterday.open);
    const close = clockMinutes(yesterday.close);
    if (close <= open && minutes < close) return true;
  }
  const today = dayRule(office, weekday);
  if (today.mode === "all-closed") return false;
  if (today.mode !== "range") return true;
  const open = clockMinutes(today.open);
  const close = clockMinutes(today.close);
  if (close <= open) return minutes >= open;
  return minutes >= open && minutes < close;
}

export function activeOverride(office, date) {
  if (office.override !== "open" && office.override !== "closed") return "";
  if (office.overrideUntil && date.getTime() >= office.overrideUntil) return "";
  return office.override;
}

export function desiredState(office, date) {
  const manual = activeOverride(office, date);
  if (manual) return manual;
  if (!office.enabled) return "open";
  return scheduledOpen(office, date) ? "open" : "closed";
}

export function nextChange(office, date) {
  const start = scheduledOpen(office, date);
  const origin = date.getTime();
  for (let step = 1; step <= 8 * 24 * 60; step += 1) {
    const at = new Date(origin + step * 60_000);
    if (scheduledOpen(office, at) !== start) return at.getTime();
  }
  return origin + 8 * 24 * 60 * 60_000;
}

export function weekdayName(id) {
  return WEEKDAYS.find((day) => day.id === Number(id))?.name || "dia";
}

export function formatWhen(date, timeZone = TIMEZONE) {
  const parts = zonedParts(date, timeZone);
  const day = WEEKDAYS.find((item) => item.id === parts.weekday);
  return `${day?.name || "dia"} às ${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function nextOpenAt(office, date) {
  if (desiredState(office, date) === "open") return date.getTime();
  const origin = date.getTime();
  for (let step = 1; step <= 8 * 24 * 60; step += 1) {
    const at = new Date(origin + step * 60_000);
    if (desiredState(office, at) === "open") return at.getTime();
  }
  return 0;
}

export function ruleText(rule) {
  if (!rule || rule.mode === "all-open") return "sem restrição de horário";
  if (rule.mode === "all-closed") return "fechado";
  const wrap = clockMinutes(rule.close) <= clockMinutes(rule.open) ? " (vira a meia-noite)" : "";
  return `${rule.open}-${rule.close}${wrap}`;
}

export function scheduleSummary(office) {
  const groups = [];
  for (const day of WEEKDAYS) {
    const label = ruleText(dayRule(office, day.id));
    const last = groups.at(-1);
    if (last && last.label === label) last.days.push(day);
    else groups.push({ label, days: [day] });
  }
  return groups.map((group) => {
    const first = group.days[0].short;
    const last = group.days.at(-1).short;
    const span = first === last ? first : `${first}-${last.toLowerCase()}`;
    return `${span}: ${group.label}`;
  }).join(" · ");
}

export function hoursLine(office, date) {
  const state = desiredState(office, date);
  const summary = scheduleSummary(office);
  if (!office.enabled) return `Horário de atendimento: ${summary}`;
  if (state === "open") return `Horário de atendimento: ${summary} · Aberto agora`;
  const at = nextOpenAt(office, date);
  const when = at ? ` · Abrimos de novo ${formatWhen(new Date(at), office.timezone)}` : "";
  return `Horário de atendimento: ${summary} · Fechado agora${when}`;
}

export function ticketClosedNotice(office, date) {
  if (!office.enabled || desiredState(office, date) !== "closed") return "";
  const at = nextOpenAt(office, date);
  const when = at
    ? `Abrimos de novo ${formatWhen(new Date(at), office.timezone)} (horário de Brasília).`
    : "O próximo horário aparece na central de atendimento.";
  return [
    "## Atendimento fechado",
    "**IGNIX CLOUD**",
    "O atendimento está fechado. Não é possível abrir um ticket agora.",
    when,
  ].join("\n");
}

export function permissionErrorText(channelName) {
  return `Não consegui alterar #${channelName}. O bot precisa de Gerenciar Canais e Gerenciar Permissões nesse canal.`;
}

export function isPermissionError(error) {
  const code = Number(error?.code);
  return code === 50013 || code === 50001 || /missing permissions|missing access/i.test(String(error?.message || ""));
}
