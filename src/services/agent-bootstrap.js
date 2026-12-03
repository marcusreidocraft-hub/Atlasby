export function agentUserData({ secret = "", port = 7474, sunshineUser = "", sunshinePassword = "" } = {}) {
  const clean = String(secret || "").trim();
  if (!clean) return "";
  const payload = {
    AgentSecret: clean,
    AgentPort: Number(port) || 7474,
    SunshinePort: 47990,
    SunshineUser: String(sunshineUser || ""),
    SunshinePassword: String(sunshinePassword || ""),
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function applyAgentUserData(parameters, config = {}) {
  const userData = agentUserData({
    secret: config.agentSecret,
    port: config.agentPort,
    sunshineUser: config.sunshineUser,
    sunshinePassword: config.sunshinePassword,
  });
  if (!userData) return parameters;
  return { ...parameters, userData };
}
