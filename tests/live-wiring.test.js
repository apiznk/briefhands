import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createProxyTransport,
  liveErrorMessage,
  mapTranslationResponse,
  transcribeVideo,
} from "../src/signSpeakClient.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("proxy transport maps sign paths to proxy paths, key stays server side", async () => {
  const calls = [];
  const transport = createProxyTransport({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: 201, json: async () => ({ id: "job1", status: "pending" }) };
    },
  });
  const res = await transport("POST", "/sign/translations", { model: "iris.5.view" });
  assert.equal(res.status, 201);
  assert.equal(calls[0].url, "/api/translations");
  assert.doesNotMatch(JSON.stringify(calls), /api[-_]?key|hsurr:/i);
});

test("proxy transport failure becomes a plain live error, never sample", async () => {
  const transport = createProxyTransport({
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  await assert.rejects(() => transport("POST", "/sign/translations", {}), /live_unreachable/);
  assert.match(liveErrorMessage(new Error("live_unreachable")), /not reachable/);
  assert.match(liveErrorMessage(new Error("status 503 proxy_disabled")), /off right now/);
  assert.match(liveErrorMessage(new Error("status 429 rate_limited")), /busy/);
});

test("live job mapping keeps usage and job id for the usage log", () => {
  const t = mapTranslationResponse({
    id: "slrtx_test",
    status: "completed",
    text: "Hello team.",
    segments: [{ start: 0, end: 2, text: "Hello team." }],
    confidence: 0.9,
    usage: { input_seconds: 9.5 },
  });
  assert.equal(t.source, "sign-speak");
  assert.equal(t.usageInputSeconds, 9.5);
  assert.equal(t.jobId, "slrtx_test");
});

test("transcribeVideo polls through the proxy transport to completion", async () => {
  globalThis.FileReader = class {
    readAsDataURL() {
      this.result = "data:video/mp4;base64,AAAA";
      this.onload();
    }
  };
  const seen = [];
  const transport = createProxyTransport({
    fetchImpl: async (url, init) => {
      seen.push(`${init.method} ${url}`);
      if (init.method === "POST") {
        return { status: 201, json: async () => ({ id: "job9", status: "processing" }) };
      }
      return {
        status: 200,
        json: async () => ({
          id: "job9",
          status: "completed",
          text: "Move the meeting.",
          segments: [{ start: 0, end: 3, text: "Move the meeting." }],
          confidence: 0.88,
          usage: { input_seconds: 3 },
        }),
      };
    },
  });
  const t = await transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
    transport,
    sleep: async () => {},
  });
  assert.equal(t.fullText, "Move the meeting.");
  assert.deepEqual(seen, ["POST /api/translations", "GET /api/translations/job9"]);
});

test("upload and record use live transcription, sample is explicit only", () => {
  assert.match(app, /runLiveTranscription\(\$\("uploadTranscribeBtn"\), state\.uploadFile\)/);
  assert.match(app, /runLiveTranscription\(\$\("recordTranscribeBtn"\), state\.recordedBlob\)/);
  assert.doesNotMatch(app, /transcribeMockVideo/);
  assert.match(app, /Live result from Sign-Speak\. This is your video\./);
  assert.match(app, /Sample text\. This is not your video\./);
  assert.match(app, /Explicit user choice only\. Live errors never fall back/);
  assert.match(html, /id="modeBadge"/);
  assert.match(html, /id="liveError"/);
  assert.match(html, /Use a sample instead/);
  assert.doesNotMatch(html, /Demo mode\. The text is a sample\./);
});

function pollTransport(pollSteps) {
  const calls = [];
  let step = 0;
  const transport = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (method === "POST") {
      return { status: 202, json: { id: "job-retry", status: "queued" } };
    }
    const next = pollSteps[Math.min(step, pollSteps.length - 1)];
    step += 1;
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, transport };
}

const completedJob = {
  status: 200,
  json: {
    id: "job-retry",
    status: "completed",
    text: "Work from home on Monday.",
    segments: [{ start: 0, end: 3, text: "Work from home on Monday." }],
    confidence: 0.9,
    usage: { input_seconds: 3 },
  },
};

test("poll network drop retries the GET only, then completes", async () => {
  const { calls, transport } = pollTransport([
    new Error("live_unreachable"),
    { status: 200, json: { id: "job-retry", status: "in_progress" } },
    new Error("live_unreachable"),
    completedJob,
  ]);
  const waits = [];
  const t = await transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
    transport,
    sleep: async (ms) => waits.push(ms),
  });
  assert.equal(t.fullText, "Work from home on Monday.");
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 1);
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 4);
  assert.deepEqual(waits, [5000, 5000, 5000, 5000]);
});

test("poll 503 retries, then completes", async () => {
  const { calls, transport } = pollTransport([
    { status: 503, json: { error: "upstream_unreachable" } },
    completedJob,
  ]);
  const t = await transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
    transport,
    sleep: async () => {},
  });
  assert.equal(t.fullText, "Work from home on Monday.");
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 1);
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 2);
});

test("poll retry limit exhausted surfaces the error, create never repeated", async () => {
  const { calls, transport } = pollTransport([new Error("live_unreachable")]);
  await assert.rejects(
    () =>
      transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
        transport,
        sleep: async () => {},
        pollRetryLimit: 2,
      }),
    /live_unreachable/
  );
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 1);
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 3);
});

test("poll 503 retry limit exhausted surfaces status 503", async () => {
  const { calls, transport } = pollTransport([
    { status: 503, json: { error: "limits_unavailable" } },
  ]);
  await assert.rejects(
    () =>
      transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
        transport,
        sleep: async () => {},
        pollRetryLimit: 1,
      }),
    /poll failed with status 503/
  );
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 2);
});

test("permanent poll errors are not retried", async () => {
  for (const status of [400, 401, 403, 404, 413, 429]) {
    const { calls, transport } = pollTransport([
      { status, json: { error: "permanent" } },
      completedJob,
    ]);
    await assert.rejects(
      () =>
        transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
          transport,
          sleep: async () => {},
        }),
      new RegExp(`poll failed with status ${status}`)
    );
    assert.equal(calls.filter((c) => c.startsWith("POST")).length, 1);
    assert.equal(calls.filter((c) => c.startsWith("GET")).length, 1);
  }
});

test("create failure is never retried", async () => {
  let posts = 0;
  const transport = async (method) => {
    if (method === "POST") {
      posts += 1;
      throw new Error("live_unreachable");
    }
    return completedJob;
  };
  await assert.rejects(
    () =>
      transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
        transport,
        sleep: async () => {},
      }),
    /live_unreachable/
  );
  assert.equal(posts, 1);
});

test("failed job stays failed, no retry and no sample fallback", async () => {
  const { calls, transport } = pollTransport([
    { status: 200, json: { id: "job-retry", status: "failed" } },
    completedJob,
  ]);
  await assert.rejects(
    () =>
      transcribeVideo(new Blob(["x"], { type: "video/mp4" }), {
        transport,
        sleep: async () => {},
      }),
    /Sign-Speak job failed/
  );
  assert.equal(calls.filter((c) => c.startsWith("GET")).length, 1);
});
