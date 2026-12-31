// Proxy tests with a fake upstream. No network, no key, no credit spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createProxyServer } from "./server.mjs";

const FAKE_KEY = "test-key-never-real";
const VIDEO = Buffer.alloc(300, 7).toString("base64");

async function withProxy(options, fn) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const isCreate = init.method === "POST";
    return {
      status: isCreate ? 201 : 200,
      text: async () =>
        JSON.stringify(
          isCreate
            ? { id: "job_123", status: "pending" }
            : { id: "job_123", status: "completed", text: "hello", segments: [], confidence: 0.99 }
        ),
    };
  };
  const server = createProxyServer({ apiKey: FAKE_KEY, fetchImpl, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, calls);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const create = (base, body, headers = {}) =>
  fetch(`${base}/api/translations`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const goodBody = { model: "iris.5.view", input: { data: VIDEO, mime_type: "video/mp4" } };

test("create forwards to v1 with the key server side only", async () => {
  await withProxy({}, async (base, calls) => {
    const res = await create(base, goodBody);
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.id, "job_123");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.sign-speak.com/v1/sign/translations");
    assert.equal(calls[0].init.headers["x-api-key"], FAKE_KEY);
    assert.ok(!JSON.stringify(json).includes(FAKE_KEY));
  });
});

test("poll forwards by id and rejects junk ids", async () => {
  await withProxy({}, async (base, calls) => {
    const res = await fetch(`${base}/api/translations/job_123`);
    assert.equal(res.status, 200);
    assert.equal(calls[0].url, "https://api.sign-speak.com/v1/sign/translations/job_123");
    const bad = await fetch(`${base}/api/translations/..%2Fsecret`);
    assert.equal(bad.status, 404);
    assert.equal(calls.length, 1);
  });
});

test("validation blocks bad model, mime, and data before upstream", async () => {
  await withProxy({}, async (base, calls) => {
    assert.equal((await create(base, { ...goodBody, model: "evil" })).status, 400);
    assert.equal(
      (await create(base, { model: "iris.5.view", input: { data: VIDEO, mime_type: "text/html" } })).status,
      400
    );
    assert.equal(
      (await create(base, { model: "iris.5.view", input: { data: "short", mime_type: "video/mp4" } })).status,
      400
    );
    assert.equal(calls.length, 0);
  });
});

test("kill switch returns 503 for sample fallback, healthz leaks no key", async () => {
  await withProxy({ enabled: false }, async (base, calls) => {
    const res = await create(base, goodBody);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "proxy_disabled_sample_fallback");
    const health = await (await fetch(`${base}/healthz`)).json();
    assert.deepEqual(health, { ok: true, enabled: false, keyConfigured: true });
    assert.equal(calls.length, 0);
  });
});

test("rate limit and daily cap are hard brakes", async () => {
  await withProxy({ rateLimitPerHour: 2, dailyCreateCap: 50 }, async (base, calls) => {
    assert.equal((await create(base, goodBody)).status, 201);
    assert.equal((await create(base, goodBody)).status, 201);
    const third = await create(base, goodBody);
    assert.equal(third.status, 429);
    assert.equal((await third.json()).error, "rate_limited");
    assert.equal(calls.length, 2);
  });
  await withProxy({ rateLimitPerHour: 99, dailyCreateCap: 1 }, async (base, calls) => {
    assert.equal((await create(base, goodBody)).status, 201);
    const second = await create(base, goodBody);
    assert.equal(second.status, 429);
    assert.equal((await second.json()).error, "daily_cap_reached");
    assert.equal(calls.length, 1);
  });
});

test("foreign origin is refused, oversized body is 413", async () => {
  await withProxy({ allowedOrigin: "https://briefhands.example", maxBodyBytes: 500 }, async (base, calls) => {
    const foreign = await create(base, goodBody, { origin: "https://evil.example" });
    assert.equal(foreign.status, 403);
    const big = await create(base, { model: "iris.5.view", input: { data: "A".repeat(2000), mime_type: "video/mp4" } });
    assert.equal(big.status, 413);
    assert.equal(calls.length, 0);
  });
});
