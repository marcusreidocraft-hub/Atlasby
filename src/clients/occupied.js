export function machineOccupied(client) {
  if (!client) return false;
  return [client.machineName, client.infraId, client.publicIp].some((value) => String(value ?? "").trim() !== "");
}

export function writeClient(repo, row, current) {
  if (!current) {
    repo.insertClient(row);
    return row.id;
  }
  const id = current.id;
  repo.updateClient({ ...row, id });
  repo.savePinHash(id, null, row.now);
  repo.updatePower(id, row.powerStatus || "ligada", row.now);
  repo.deletePinSessions?.(row.guildId, id);
  repo.deleteMonitorCard?.(row.guildId, id);
  return id;
}
