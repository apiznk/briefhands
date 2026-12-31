// Worker proxy tests with a fake upstream and a fake KV.
// No network, no real key, no Sign-Speak credit spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./worker.mjs";

const FAKE_KEY = "test-key-never-real";
const VIDEO = Buffer.alloc(300, 7).toString("base64");
const goodBody = { model: "iris.5.view", input: { data: VIDEO, mime_type: "video/mp4" } };

class FakeKv {
  constructor() {
    this.store = new Map();
    this.puts = [];
  }
  async get(key) {
    return this.store.has(key) ? this.store.get(key) : null;
  }
  async put(key, value, options) {
    this.puts.push({ key, value, options });
    this.store.set(key, value);
  }
}

// Fake upstream records every call. options.upstream can override the
// response shape or throw, to prove errors pass through honestly.
function setup(options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (options.upstream) return options.upstream(url, init);
    const isCreate = init.method === "POST";
    return new Response(
      JSON.stringify(
        isCreate
          ? { id: "job_123", status: "pending" }
          : { id: "job_123", status: "completed", text: "hello", segments: [], confidence: 0.99 }
      ),
      { status: isCreate ? 201 : 200, headers: { "content-type": "application/json" } }
    );
  };
  const kv = options.kv === undefined ? new FakeKv() : options.kv;
  const env = {
    SIGN_SPEAK_API_KEY: FAKE_KEY,
    ALLOWED_ORIGIN: "https://briefhands.example",
    ...(kv ? { RATE_LIMIT_KV: kv } : {}),
    ...(options.env ?? {}),
  };
  const handle = createHandler({ fetchImpl, now: options.now });
  return { handle, env, calls, kv };
}

const req = (path, init = {}) =>
  new Request(`https://briefhands.example${path}`, {
    ...init,
    headers: { origin: "https://briefhands.example", ...(init.headers ?? {}) },
  });

const create = (handle, env, body, headers = {}) =>
  handle(
    req("/api/translations", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7", ...headers },
      body: JSON.stringify(body),
    }),
    env
  );

test("healthz reports enabled, key configured, and kv backend, leaks no key", async () => {
  const { handle, env, calls } = setup();
  const res = await handle(req("/healthz"), env);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.deepEqual(json, { ok: true, enabled: true, keyConfigured: true, limitsBackend: "kv" });
  assert.ok(!JSON.stringify(json).includes(FAKE_KEY));
  assert.equal(calls.length, 0);
});

test("kill switch returns 503 for sample fallback, upstream untouched", async () => {
  const { handle, env, calls } = setup({ env: { PROXY_ENABLED: "false" } });
  const res = await create(handle, env, goodBody);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "proxy_disabled_sample_fallback");
  const health = await (await handle(req("/healthz"), env)).json();
  assert.equal(health.enabled, false);
  assert.equal(calls.length, 0);
});

test("missing key binding returns 503 key_not_configured", async () => {
  const { handle, env, calls } = setup({ env: { SIGN_SPEAK_API_KEY: undefined } });
  const res = await create(handle, env, goodBody);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "key_not_configured");
  assert.equal(calls.length, 0);
});

test("foreign origin is refused, allowed origin preflight passes", async () => {
  const { handle, env, calls } = setup();
  const foreign = await create(handle, env, goodBody, { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  assert.equal((await foreign.json()).error, "origin_not_allowed");
  const preflight = await handle(req("/api/translations", { method: "OPTIONS" }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://briefhands.example");
  assert.equal(calls.length, 0);
});

test("oversized payload is 413 before upstream", async () => {
  const { handle, env, calls } = setup({ env: { MAX_BODY_BYTES: "500" } });
  const big = await create(handle, env, {
    model: "iris.5.view",
    input: { data: "A".repeat(2000), mime_type: "video/mp4" },
  });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error, "payload_too_large");
  assert.equal(calls.length, 0);
});

test("create forwards to v1 with the key header server side only, extra fields stripped", async () => {
  const { handle, env, calls } = setup();
  const res = await create(handle, env, { ...goodBody, debug: "strip-me" });
  assert.equal(res.status, 201);
  const json = await res.json();
  assert.equal(json.id, "job_123");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.sign-speak.com/v1/sign/translations");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-api-key"], FAKE_KEY);
  assert.deepEqual(JSON.parse(calls[0].init.body), goodBody);
  assert.ok(!JSON.stringify(json).includes(FAKE_KEY));
});

test("poll forwards by id, rejects junk ids, and spends no create budget", async () => {
  const { handle, env, calls, kv } = setup();
  const res = await handle(req("/api/translations/job_123"), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, "completed");
  assert.equal(calls[0].url, "https://api.sign-speak.com/v1/sign/translations/job_123");
  assert.equal(calls[0].init.headers["x-api-key"], FAKE_KEY);
  const bad = await handle(req("/api/translations/..%2Fsecret"), env);
  assert.equal(bad.status, 404);
  assert.equal(calls.length, 1);
  assert.equal(kv.puts.length, 0);
});

test("validation blocks bad model, mime, and data before upstream", async () => {
  const { handle, env, calls } = setup();
  assert.equal((await create(handle, env, { ...goodBody, model: "evil" })).status, 400);
  assert.equal(
    (await create(handle, env, { model: "iris.5.view", input: { data: VIDEO, mime_type: "text/html" } })).status,
    400
  );
  assert.equal(
    (await create(handle, env, { model: "iris.5.view", input: { data: "short", mime_type: "video/mp4" } })).status,
    400
  );
  assert.equal(calls.length, 0);
});

test("rate limit is a hard brake and persists in KV across handler instances", async () => {
  const kv = new FakeKv();
  const first = setup({ kv, env: { RATE_LIMIT: "2", DAILY_CREATE_CAP: "50" } });
  assert.equal((await create(first.handle, first.env, goodBody)).status, 201);
  assert.equal((await create(first.handle, first.env, goodBody)).status, 201);
  // A fresh handler over the same KV stands in for a recycled
  // isolate: the count must survive, proving it lives in KV.
  const second = setup({ kv, env: { RATE_LIMIT: "2", DAILY_CREATE_CAP: "50" } });
  const third = await create(second.handle, second.env, goodBody);
  assert.equal(third.status, 429);
  assert.equal((await third.json()).error, "rate_limited");
  assert.equal(first.calls.length + second.calls.length, 2);
  assert.ok(kv.puts.some((p) => p.key === "ip:203.0.113.7" && p.options.expirationTtl === 3600));
});

test("daily cap is a hard brake across IPs", async () => {
  const { handle, env, calls } = setup({ env: { RATE_LIMIT: "99", DAILY_CREATE_CAP: "1" } });
  assert.equal((await create(handle, env, goodBody)).status, 201);
  const second = await create(handle, env, goodBody, { "cf-connecting-ip": "203.0.113.8" });
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error, "daily_cap_reached");
  assert.equal(calls.length, 1);
});

test("upstream error passes through honestly, no sample fallback", async () => {
  const failing = setup({
    upstream: async () =>
      new Response(JSON.stringify({ error: "upstream_broke", detail: "real failure" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
  });
  const res = await create(failing.handle, failing.env, goodBody);
  assert.equal(res.status, 500);
  const json = await res.json();
  assert.equal(json.error, "upstream_broke");
  assert.ok(!JSON.stringify(json).includes("sample"));

  const unreachable = setup({
    upstream: async () => {
      throw new Error("connection refused");
    },
  });
  const res2 = await create(unreachable.handle, unreachable.env, goodBody);
  assert.equal(res2.status, 502);
  assert.equal((await res2.json()).error, "upstream_unreachable");
});

test("without KV, in-memory fallback works and healthz says so plainly", async () => {
  const { handle, env, calls } = setup({ kv: null, env: { RATE_LIMIT: "1" } });
  const health = await (await handle(req("/healthz"), env)).json();
  assert.equal(health.limitsBackend, "memory");
  assert.equal((await create(handle, env, goodBody)).status, 201);
  const second = await create(handle, env, goodBody);
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error, "rate_limited");
  assert.equal(calls.length, 1);
});

test("KV failure fails closed with 503, no upstream spend", async () => {
  const brokenKv = {
    get: async () => {
      throw new Error("kv down");
    },
    put: async () => {},
  };
  const { handle, env, calls } = setup({ kv: brokenKv });
  const res = await create(handle, env, goodBody);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "limits_unavailable");
  assert.equal(calls.length, 0);
});
