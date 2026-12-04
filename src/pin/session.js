import { createHash } from "node:crypto";

export const PIN_TTL_MS = 3 * 60 * 1000;
export const PIN_MAX_ATTEMPTS = 3;

export function hashPin(pin) {
  return createHash("sha256").update(`ignix-pin:${String(pin)}`).digest("hex");
}

export function pinRemaining(attempts) {
  return Math.max(0, PIN_MAX_ATTEMPTS - Number(attempts || 0));
}
