// Briefhands Sign-Speak proxy, Cloudflare Worker port. Local only,
// built 21 Dec 2026, NOT deployed. Deploy stays 29 to 30 Dec 2026
// per Sumadi decision, see ../../host-decision-2026-12-21.md and
// README.md in this folder.
//
// Same contract as the Node proxy in ../proxy/server.mjs, which stays
// untouched as the local reference:
// - POST /api/translations validates model, mime type, base64 data,
//   and payload size (default 12 MB), applies a per IP rate limit
//   (default 6 creates per sliding hour) and a daily create cap
//   (default 50 per UTC day), then forwards to
//   POST https://api.sign-speak.com/v1/sign/translations.
// - GET /api/translations/:id forwards the poll to the v1 upstream.
//   Polls never count against the create budget.
// - GET /healthz reports enabled, whether a key is configured, and
//   which limits backend is live. It never returns the key.
// - PROXY_ENABLED=false is the kill switch, 503
//   proxy_disabled_sample_fallback, so the app can offer the labeled
//   sample path. Upstream errors pass through honestly with their
//   real status. Nothing here falls back silently.
// - The Secret key comes only from the env binding
//   SIGN_SPEAK_API_KEY and is sent only as the x-api-key header to
//   the v1 upstream. No key value exists in this code. Bodies and
//   keys are never logged.
//
// Rate limit and daily cap counts persist in the KV binding
// RATE_LIMIT_KV. If that binding is absent, counts fall back to
// in-memory state in this isolate. That fallback exists for local
// tests only: it resets whenever the isolate recycles and does not
// share counts across isolates, so it is not a real brake in
// production. /healthz exposes limitsBackend so deploy smoke tests
// can prove KV is actually bound.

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

function parseCount(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function configFromEnv(env) {
  return {
    apiKey: env.SIGN_SPEAK_API_KEY || undefined,
    enabled: env.PROXY_ENABLED !== "false" && env.PROXY_ENABLED !== false,
    allowedOrigin: env.ALLOWED_ORIGIN || undefined,
    maxBodyBytes: parseCount(env.MAX_BODY_BYTES, DEFAULTS.maxBodyBytes),
    // RATE_LIMIT is the deploy name from the host decision.
    // RATE_LIMIT_PER_HOUR stays accepted as the Node proxy alias.
    rateLimitPerHour: parseCount(
      env.RATE_LIMIT ?? env.RATE_LIMIT_PER_HOUR,
      DEFAULTS.rateLimitPerHour
    ),
    dailyCreateCap: parseCount(env.DAILY_CREATE_CAP, DEFAULTS.dailyCreateCap),
    baseUrl: env.SIGN_SPEAK_BASE_URL || DEFAULTS.baseUrl,
  };
}

function jsonResponse(status, body, corsOrigin) {
  const headers = { "content-type": "application/json" };
  if (corsOrigin) {
    headers["access-control-allow-origin"] = corsOrigin;
    headers["vary"] = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

// deps.fetchImpl and deps.now exist for local tests with a fake
// upstream and a fake clock. Production uses the default export,
// which passes no deps, so real fetch and the real clock apply.
export function createHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const now = deps.now ?? (() => Date.now());
  // In-memory fallback state, local tests only, see header note.
  const memory = { perIp: new Map(), dayKey: "", dayCount: 0 };

  function corsOrigin(request, cfg) {
    const origin = request.headers.get("origin");
    if (!origin) return null;
    if (cfg.allowedOrigin && origin === cfg.allowedOrigin) return origin;
    // Local testing only: localhost origins when no production origin set.
    if (!cfg.allowedOrigin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      return origin;
    }
    return null;
  }

  function clientIp(request) {
    // Cloudflare sets CF-Connecting-IP at the edge, it cannot be
    // spoofed by the client when the request really arrives via
    // Cloudflare. The forwarded-for fallback only matters locally.
    const cfIp = request.headers.get("cf-connecting-ip");
    if (cfIp) return cfIp;
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim();
    return "unknown";
  }

  // Same order as the Node proxy: daily cap first, then per IP rate
  // limit, and counts only move when the create is allowed through.
  // A create that later fails upstream still consumed budget, same
  // as the Node proxy, because the attempt may have cost credit.
  async function checkCreateBudget(env, cfg, ip) {
    const t = now();
    const today = new Date(t).toISOString().slice(0, 10);
    const kv = env.RATE_LIMIT_KV;

    if (!kv) {
      if (today !== memory.dayKey) {
        memory.dayKey = today;
        memory.dayCount = 0;
      }
      if (memory.dayCount >= cfg.dailyCreateCap) {
        return { ok: false, status: 429, error: "daily_cap_reached" };
      }
      const recent = (memory.perIp.get(ip) ?? []).filter((ts) => t - ts < 3600000);
      if (recent.length >= cfg.rateLimitPerHour) {
        return { ok: false, status: 429, error: "rate_limited" };
      }
      recent.push(t);
      memory.perIp.set(ip, recent);
      memory.dayCount += 1;
      return { ok: true };
    }

    const dayStoreKey = `day:${today}`;
    const ipStoreKey = `ip:${ip}`;
    const [dayRaw, ipRaw] = await Promise.all([kv.get(dayStoreKey), kv.get(ipStoreKey)]);
    const dayCount = Number(dayRaw ?? 0) || 0;
    if (dayCount >= cfg.dailyCreateCap) {
      return { ok: false, status: 429, error: "daily_cap_reached" };
    }
    let stamps = [];
    try {
      const parsed = ipRaw ? JSON.parse(ipRaw) : [];
      if (Array.isArray(parsed)) stamps = parsed.filter((ts) => typeof ts === "number");
    } catch {
      stamps = [];
    }
    const recent = stamps.filter((ts) => t - ts < 3600000);
    if (recent.length >= cfg.rateLimitPerHour) {
      return { ok: false, status: 429, error: "rate_limited" };
    }
    recent.push(t);
    // KV has no atomic increment and reads are eventually
    // consistent, so a burst of truly simultaneous creates can
    // overshoot the caps slightly. At judge scale with cap 50 this
    // is an accepted, documented risk, see README.md.
    await Promise.all([
      kv.put(dayStoreKey, String(dayCount + 1), { expirationTtl: 172800 }),
      kv.put(ipStoreKey, JSON.stringify(recent), { expirationTtl: 3600 }),
    ]);
    return { ok: true };
  }

  async function forward(cfg, method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULTS.upstreamTimeoutMs);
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

  return async function handle(request, env = {}) {
    const cfg = configFromEnv(env);
    const cors = corsOrigin(request, cfg);
    const url = new URL(request.url);
    try {
      if (request.method === "OPTIONS") {
        if (!cors) return jsonResponse(403, { error: "origin_not_allowed" }, null);
        return new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": cors,
            "access-control-allow-methods": "GET, POST, OPTIONS",
            "access-control-allow-headers": "content-type",
            "access-control-max-age": "600",
            vary: "Origin",
          },
        });
      }

      if (request.method === "GET" && url.pathname === "/healthz") {
        return jsonResponse(
          200,
          {
            ok: true,
            enabled: cfg.enabled,
            keyConfigured: Boolean(cfg.apiKey),
            limitsBackend: env.RATE_LIMIT_KV ? "kv" : "memory",
          },
          cors
        );
      }

      const isCreate = request.method === "POST" && url.pathname === "/api/translations";
      const pollMatch =
        request.method === "GET" &&
        url.pathname.match(/^\/api\/translations\/([A-Za-z0-9_-]{1,128})$/);
      if (!isCreate && !pollMatch) {
        return jsonResponse(404, { error: "not_found" }, cors);
      }
      if (request.headers.get("origin") && !cors) {
        return jsonResponse(403, { error: "origin_not_allowed" }, null);
      }
      if (!cfg.enabled) {
        return jsonResponse(503, { error: "proxy_disabled_sample_fallback" }, cors);
      }
      if (!cfg.apiKey) {
        return jsonResponse(503, { error: "key_not_configured" }, cors);
      }

      if (pollMatch) {
        const upstream = await forward(cfg, "GET", `/sign/translations/${pollMatch[1]}`);
        return jsonResponse(upstream.status, upstream.json ?? { error: "upstream_empty" }, cors);
      }

      // Create path: validate before spending anything upstream.
      // Reject on the declared length first so an oversized body is
      // refused without reading it, then enforce on the real bytes.
      const declared = Number(request.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > cfg.maxBodyBytes) {
        return jsonResponse(413, { error: "payload_too_large" }, cors);
      }
      const rawBytes = await request.arrayBuffer();
      if (rawBytes.byteLength > cfg.maxBodyBytes) {
        return jsonResponse(413, { error: "payload_too_large" }, cors);
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder().decode(rawBytes));
      } catch {
        return jsonResponse(400, { error: "invalid_json" }, cors);
      }
      const model = body?.model ?? "iris.5.view";
      const data = body?.input?.data;
      const mimeType = body?.input?.mime_type ?? "video/mp4";
      if (!ALLOWED_MODELS.has(model)) {
        return jsonResponse(400, { error: "model_not_allowed" }, cors);
      }
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return jsonResponse(400, { error: "mime_type_not_allowed" }, cors);
      }
      if (typeof data !== "string" || data.length < 100 || !/^[A-Za-z0-9+/=\s]+$/.test(data)) {
        return jsonResponse(400, { error: "invalid_video_data" }, cors);
      }

      // Fail closed if the limits store is unreachable: no brake, no
      // upstream spend. This error exists only in the Worker port,
      // the Node proxy keeps counts in process and cannot hit it.
      let budget;
      try {
        budget = await checkCreateBudget(env, cfg, clientIp(request));
      } catch {
        return jsonResponse(503, { error: "limits_unavailable" }, cors);
      }
      if (!budget.ok) return jsonResponse(budget.status, { error: budget.error }, cors);

      // Only the allowlisted fields go upstream, extra client fields
      // are stripped, same as the Node proxy.
      const upstream = await forward(cfg, "POST", "/sign/translations", {
        model,
        input: { data, mime_type: mimeType },
      });
      return jsonResponse(upstream.status, upstream.json ?? { error: "upstream_empty" }, cors);
    } catch (err) {
      if (err?.name === "AbortError") {
        return jsonResponse(504, { error: "upstream_timeout" }, cors);
      }
      return jsonResponse(502, { error: "upstream_unreachable" }, cors);
    }
  };
}

const handler = createHandler();

export default {
  fetch(request, env) {
    return handler(request, env);
  },
};
