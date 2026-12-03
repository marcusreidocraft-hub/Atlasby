function localWindowsAccount(user, password) {
  const name = String(user || "").trim().replace(/^\.\\/, "");
  const secret = String(password || "");
  if (!/^[A-Za-z0-9._-]{1,20}$/.test(name) || !secret || secret.length > 127) return null;
  return { WindowsUser: name, WindowsPassword: secret };
}

export function agentUserData({ secret = "", port = 7474, sunshineUser = "", sunshinePassword = "", botUrl = "", windowsUser = "", windowsPassword = "" } = {}) {
  const clean = String(secret || "").trim();
  if (!clean) return "";
  const payload = {
    AgentSecret: clean,
    AgentPort: Number(port) || 7474,
    SunshinePort: 47990,
    SunshineUser: String(sunshineUser || ""),
    SunshinePassword: String(sunshinePassword || ""),
  };
  const account = localWindowsAccount(windowsUser, windowsPassword);
  if (account) Object.assign(payload, account);
  const report = String(botUrl || "").trim().replace(/\/$/, "");
  if (report) payload.BotUrl = report;
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function applyAgentUserData(parameters, config = {}) {
  const userData = agentUserData({
    secret: config.agentSecret,
    port: config.agentPort,
    sunshineUser: config.sunshineUser,
    sunshinePassword: config.sunshinePassword,
    windowsUser: config.windowsUser,
    windowsPassword: config.windowsPassword,
    botUrl: config.publicUrl,
  });
  if (!userData) return parameters;
  return { ...parameters, userData };
}
