const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function imageKind(bytes) {
  if (!bytes || bytes.length < 8) return "";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return "";
}

export function publicIpv4(value) {
  const ip = String(value ?? "").trim();
  return IPV4.test(ip) ? ip : "";
}

export function createSunshineAgent({ secret = "", port = 7474, timeoutMs = 12_000, healthTimeoutMs = 3_000, fetchImpl = globalThis.fetch } = {}) {
  async function call(ip, path, { method = "POST", body = null, timeout = timeoutMs } = {}) {
    const target = publicIpv4(ip);
    if (!secret) return { ok: false, error: "unconfigured" };
    if (!target) return { ok: false, error: "noip" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetchImpl(`http://${target}:${port}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        body: body == null ? undefined : JSON.stringify(body),
        signal: controller.signal,
        redirect: "error",
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || payload?.ok !== true) return { ok: false, error: "sunshine" };
      return { ok: true, result: payload.result ?? "" };
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") return { ok: false, error: "timeout" };
      return { ok: false, error: "offline" };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    configured: Boolean(secret),
    releasePin(ip, pin) {
      return call(ip, "/pin", { body: { pin: String(pin) } });
    },
    unpairAll(ip) {
      return call(ip, "/unpair-all", { body: {} });
    },
    health(ip) {
      return call(ip, "/health", { method: "GET", timeout: healthTimeoutMs });
    },
    async stats(ip) {
      const target = publicIpv4(ip);
      if (!secret) return { ok: false, error: "unconfigured" };
      if (!target) return { ok: false, error: "noip" };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), healthTimeoutMs);
      try {
        const response = await fetchImpl(`http://${target}:${port}/stats`, {
          method: "GET",
          headers: { authorization: `Bearer ${secret}` },
          signal: controller.signal,
          redirect: "error",
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok !== true) return { ok: false, error: "offline" };
        return { ok: true, machine: payload.machine || {} };
      } catch (error) {
        if (error?.name === "AbortError" || error?.name === "TimeoutError") return { ok: false, error: "timeout" };
        return { ok: false, error: "offline" };
      } finally {
        clearTimeout(timer);
      }
    },
    async screenshot(ip) {
      const target = publicIpv4(ip);
      if (!secret) return { ok: false, error: "unconfigured" };
      if (!target) return { ok: false, error: "noip" };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`http://${target}:${port}/screenshot`, {
          method: "GET",
          headers: { authorization: `Bearer ${secret}` },
          signal: controller.signal,
          redirect: "error",
        });
        const type = String(response.headers?.get?.("content-type") || "");
        if (type.includes("image/")) {
          const bytes = Buffer.from(await response.arrayBuffer());
          const kind = imageKind(bytes);
          if (!response.ok || !kind || bytes.length > 4_000_000) return { ok: false, error: "imagem" };
          const screenHeader = String(response.headers?.get?.("x-ignix-screen") || "").toLowerCase();
          return { ok: true, bytes, type: kind, screen: screenHeader === "status" ? "status" : "desktop" };
        }
        let payload = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        if (payload?.error === "sem tela") return { ok: false, error: "noscreen" };
        return { ok: false, error: "sunshine" };
      } catch (error) {
        if (error?.name === "AbortError" || error?.name === "TimeoutError") return { ok: false, error: "timeout" };
        return { ok: false, error: "offline" };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
