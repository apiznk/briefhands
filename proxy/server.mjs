// Briefhands Sign-Speak proxy. Built locally 18 Dec 2026, NOT deployed.
// Plan agreed with Sumadi: sample mode for testing now, deploy this
// proxy publicly only near hackathon close (about 29 to 30 Dec 2026)
// so the $100 credit window exposed to strangers stays short, while
// judges still get live API during judging until 5 Jan 2027.
//
// The Secret key lives only in the server environment variable
// SIGN_SPEAK_API_KEY. It is never sent to the browser, never logged,
// and request bodies (the video) are never logged either.
//
// Guardrails, all tunable by environment at deploy time:
// - PROXY_ENABLED=false is the kill switch, returns 503 so the app
//   can fall back to sample mode.
// - ALLOWED_ORIGIN must be the exact prototype origin in production.
// - MAX_BODY_BYTES caps the base64 payload (default 12 MB).
// - RATE_LIMIT_PER_HOUR caps creates per IP (default 6).
// - DAILY_CREATE_CAP caps creates per UTC day across everyone
//   (default 50), the hard credit brake.
// - Only allowlisted models and video mime types are forwarded.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export const ALLOWED_MODELS = new Set([
  "iris.5.glimpse",
  "iris.5.glance",
  "iris.5.view",
  "iris.5.gaze",
]);
export const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

const DEFAULTS = {
  baseUrl: "https://api.sign-speak.com/v1",
  maxBodyBytes: 12 * 1024 * 1024,
  rateLimitPerHour: 6,
  dailyCreateCap: 50,
  upstreamTimeoutMs: 30000,
};

function json(res, status, body, corsOrigin) {
  const headers = { "content-type": "application/json" };
  if (corsOrigin) {
    headers["access-control-allow-origin"] = corsOrigin;
    headers["vary"] = "Origin";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

export function createProxyServer(options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const fetchImpl = cfg.fetchImpl ?? globalThis.fetch;
  const now = cfg.now ?? (() => Date.now());
  const perIp = new Map(); // ip -> array of create timestamps
  let dayKey = "";
  let dayCount = 0;

  function corsOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return null;
    if (cfg.allowedOrigin && origin === cfg.allowedOrigin) return origin;
    // Local testing only: localhost origins when no production origin set.
    if (!cfg.allowedOrigin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return origin;
    }
    return null;
  }

  function checkCreateBudget(ip) {
    const t = now();
    const today = new Date(t).toISOString().slice(0, 10);
    if (today !== dayKey) {
      dayKey = today;
      dayCount = 0;
    }
    if (dayCount >= cfg.dailyCreateCap) {
      return { ok: false, status: 429, error: "daily_cap_reached" };
    }
    const recent = (perIp.get(ip) ?? []).filter((ts) => t - ts < 3600000);
    if (recent.length >= cfg.rateLimitPerHour) {
      return { ok: false, status: 429, error: "rate_limited" };
    }
    recent.push(t);
    perIp.set(ip, recent);
    dayCount += 1;
    return { ok: true };
  }

  async function readBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > cfg.maxBodyBytes) {
        const err = new Error("payload_too_large");
        err.status = 413;
        throw err;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  async function forward(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.upstreamTimeoutMs);
    try {
      const res = await fetchImpl(`${cfg.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": cfg.apiKey,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { status: res.status, json: parsed };
    } finally {
      clearTimeout(timer);
    }
  }

  const server = createServer(async (req, res) => {
    const cors = corsOrigin(req);
    const url = new URL(req.url ?? "/", "http://proxy.local");
    try {
      if (req.method === "OPTIONS") {
        if (!cors) return json(res, 403, { error: "origin_not_allowed" }, null);
        res.writeHead(204, {
          "access-control-allow-origin": cors,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-max-age": "600",
          vary: "Origin",
        });
        return res.end();
      }

      if (req.method === "GET" && url.pathname === "/healthz") {
        return json(
          res,
          200,
          { ok: true, enabled: cfg.enabled !== false, keyConfigured: Boolean(cfg.apiKey) },
          cors
        );
      }

      const isCreate = req.method === "POST" && url.pathname === "/api/translations";
      const pollMatch =
        req.method === "GET" && url.pathname.match(/^\/api\/translations\/([A-Za-z0-9_-]{1,128})$/);
      if (!isCreate && !pollMatch) {
        return json(res, 404, { error: "not_found" }, cors);
      }
      if (req.headers.origin && !cors) {
        return json(res, 403, { error: "origin_not_allowed" }, null);
      }
      if (cfg.enabled === false) {
        return json(res, 503, { error: "proxy_disabled_sample_fallback" }, cors);
      }
      if (!cfg.apiKey) {
        return json(res, 503, { error: "key_not_configured" }, cors);
      }

      if (pollMatch) {
        const upstream = await forward("GET", `/sign/translations/${pollMatch[1]}`);
        return json(res, upstream.status, upstream.json ?? { error: "upstream_empty" }, cors);
      }

      // Create path: validate before spending anything upstream.
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json(res, 400, { error: "invalid_json" }, cors);
      }
      const model = body?.model ?? "iris.5.view";
      const data = body?.input?.data;
      const mimeType = body?.input?.mime_type ?? "video/mp4";
      if (!ALLOWED_MODELS.has(model)) {
        return json(res, 400, { error: "model_not_allowed" }, cors);
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return json(res, 400, { error: "mime_type_not_allowed" }, cors);
      }
      if (typeof data !== "string" || data.length < 100 || !/^[A-Za-z0-9+/=\s]+$/.test(data)) {
        return json(res, 400, { error: "invalid_video_data" }, cors);
      }

      const ip = req.socket.remoteAddress ?? "unknown";
      const budget = checkCreateBudget(ip);
      if (!budget.ok) return json(res, budget.status, { error: budget.error }, cors);

      const upstream = await forward("POST", "/sign/translations", {
        model,
        input: { data, mime_type: mimeType },
      });
      return json(res, upstream.status, upstream.json ?? { error: "upstream_empty" }, cors);
    } catch (err) {
      if (err?.status === 413) return json(res, 413, { error: "payload_too_large" }, cors);
      if (err?.name === "AbortError") return json(res, 504, { error: "upstream_timeout" }, cors);
      return json(res, 502, { error: "upstream_unreachable" }, cors);
    }
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787);
  const server = createProxyServer({
    apiKey: process.env.SIGN_SPEAK_API_KEY,
    enabled: process.env.PROXY_ENABLED !== "false",
    allowedOrigin: process.env.ALLOWED_ORIGIN || undefined,
    maxBodyBytes: Number(process.env.MAX_BODY_BYTES ?? DEFAULTS.maxBodyBytes),
    rateLimitPerHour: Number(process.env.RATE_LIMIT_PER_HOUR ?? DEFAULTS.rateLimitPerHour),
    dailyCreateCap: Number(process.env.DAILY_CREATE_CAP ?? DEFAULTS.dailyCreateCap),
  });
  server.listen(port, () => {
    console.log(`briefhands proxy listening on ${port}, key configured: ${Boolean(process.env.SIGN_SPEAK_API_KEY)}`);
  });
}
