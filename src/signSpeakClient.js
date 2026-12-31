// signSpeakClient.js
// THE ONLY module that talks to Sign-Speak. Everything else in the app
// consumes the Transcript shape below and does not know the API exists.
//
// STATUS: wired to the v1 API on 18 Dec 2026 after the first real test.
// Verified live that day: portal key is a v1 Secret server key, the
// legacy unversioned /recognize-sign endpoint rejects it with 401, and
// POST /v1/sign/translations plus polling GET /v1/sign/translations/{id}
// completed a 9.5 second FLEURS-ASL clip with confidence 0.994 and
// usage 9.5 input seconds. Raw result: ../../samples/first-test-result.json
// The key must never ship in public frontend code, so transcribeVideo
// takes a transport supplied by a proxy or a local script.
//
// Transcript shape (the contract the rest of the app depends on):
// {
//   source: "mock" | "sign-speak",
//   phrases: [{ text: string, confidence: number|null, startSec: number|null }],
//   fullText: string,
//   overallConfidence: number|null   // 0..1, null when unknown
// }
// Note: the v1 response carries confidence only at the top level, not
// per segment, so phrase confidence stays null on real calls. The UI
// must not invent per phrase confidence the API did not return.

import { MOCK_SCENARIOS } from "./mockData.js";

export const SIGN_SPEAK_BASE = "https://api.sign-speak.com/v1";
export const SIGN_SPEAK_TRANSLATIONS_PATH = "/sign/translations";
export const DEFAULT_MODEL = "iris.5.view";

export async function transcribeMock(scenarioId) {
  const scenario = MOCK_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) throw new Error(`Unknown mock scenario: ${scenarioId}`);
  // Simulate a short network delay so loading states are exercised.
  await new Promise((r) => setTimeout(r, 400));
  return structuredClone(scenario.transcript);
}

// Mock result for an uploaded or recorded video. The video itself is never
// read in mock mode; the UI labels the result as sample text, honestly.
export async function transcribeMockVideo() {
  await new Promise((r) => setTimeout(r, 400));
  return structuredClone(MOCK_SCENARIOS[0].transcript);
}

// Pure v1 request builder, testable without a key or a network. Shape
// verified live 18 Dec 2026: { model, input: { data, mime_type } }.
export function buildTranslationRequest(base64Video, options = {}) {
  if (!base64Video || typeof base64Video !== "string") {
    throw new Error("buildTranslationRequest needs a base64 video string");
  }
  return {
    model: options.model ?? DEFAULT_MODEL,
    input: {
      data: base64Video,
      mime_type: options.mimeType ?? "video/mp4",
    },
  };
}

// Map a completed v1 job into the Transcript shape. Segments carry
// start, end, and text. Confidence is top level only.
export function mapTranslationResponse(job) {
  if (!job || typeof job !== "object") {
    throw new Error("Sign-Speak job is missing");
  }
  if (job.status !== "completed") {
    throw new Error(`Sign-Speak job is not completed, status ${job.status ?? "unknown"}`);
  }
  const segments = Array.isArray(job.segments) ? job.segments : [];
  const phrases = segments
    .filter((s) => typeof s?.text === "string" && s.text.trim())
    .map((s) => ({
      text: s.text.trim(),
      confidence: null,
      startSec: typeof s.start === "number" ? s.start : null,
    }));
  const fullText =
    typeof job.text === "string" && job.text.trim()
      ? job.text.trim()
      : phrases.map((p) => p.text).join(" ");
  if (!fullText) throw new Error("Sign-Speak job completed with no text");
  const confidence =
    typeof job.confidence === "number" && !Number.isNaN(job.confidence)
      ? Math.min(1, Math.max(0, job.confidence))
      : null;
  return {
    source: "sign-speak",
    phrases: phrases.length
      ? phrases
      : [{ text: fullText, confidence: null, startSec: null }],
    fullText,
    overallConfidence: confidence,
    usageInputSeconds:
      typeof job.usage?.input_seconds === "number" ? job.usage.input_seconds : null,
    jobId: typeof job.id === "string" ? job.id : null,
  };
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(blob);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Transport for the Briefhands proxy. The browser only ever talks to the
// proxy, same origin by default. The proxy holds the key server side and
// forwards to Sign-Speak. Errors surface with the proxy error code so the
// UI can say plainly what failed instead of falling back to sample text.
export function createProxyTransport(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const base = options.baseUrl ?? "";
  return async (method, path, body) => {
    const proxyPath = path.replace(/^\/sign/, "/api");
    let res;
    try {
      res = await fetchImpl(base + proxyPath, {
        method,
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error("live_unreachable");
    }
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };
}

export function liveErrorMessage(error) {
  const text = String(error?.message ?? error ?? "");
  if (text.includes("live_unreachable")) {
    return "Live transcription is not reachable here. Your video was not sent. You can try again, or use a sample instead.";
  }
  if (text.includes("503")) {
    return "Live transcription is off right now. Your video was not transcribed. You can try again later, or use a sample instead.";
  }
  if (text.includes("429")) {
    return "Live transcription is busy. Wait a bit, then try again. Or use a sample instead.";
  }
  if (text.includes("413")) {
    return "That video is too big. Try a shorter video, or use a sample instead.";
  }
  return "Live transcription failed. No sample text was used. You can try again, or use a sample instead.";
}

const TRANSIENT_POLL_STATUSES = new Set([502, 503, 504]);

// Real integration point. The caller supplies the transport so the key
// never lives here: transport(method, path, body) must resolve to
// { status, json } and attach the credential server side. Polling
// defaults match the verified helper, every 5 seconds, and sleep is
// injectable so tests never wait on a clock.
//
// Poll retry, added after the 31 Dec 2026 public smoke test saw the
// poll connection drop twice while the job itself completed. Only the
// GET poll is retried, never the create POST, so a retry can never
// double create a job or double spend credit. Transient means the
// transport threw (network drop, surfaced as live_unreachable), the
// proxy answered 502, 503, or 504, or a 200 arrived with no JSON
// body. At most pollRetryLimit consecutive transient failures are
// retried, one pollMs apart, and a successful poll resets the count.
// Permanent statuses such as 400, 401, 403, 404, 413, and 429 fail
// at once, as do failed or canceled jobs. Nothing falls back to
// sample text.
export async function transcribeVideo(blob, options = {}) {
  const { transport, model, pollMs = 5000, maxPolls = 120, pollRetryLimit = 5 } = options;
  if (typeof transport !== "function") {
    throw new Error(
      "transcribeVideo needs a transport function. The API key must " +
        "never ship in frontend code, see ../api-notes.md."
    );
  }
  const wait = typeof options.sleep === "function" ? options.sleep : sleep;
  const base64 = await blobToBase64(blob);
  const created = await transport(
    "POST",
    SIGN_SPEAK_TRANSLATIONS_PATH,
    buildTranslationRequest(base64, { model, mimeType: blob.type || undefined })
  );
  if (![200, 201, 202].includes(created.status) || !created.json?.id) {
    throw new Error(`Sign-Speak create failed with status ${created.status} ${created.json?.error ?? ""}`.trim());
  }
  let job = created.json;
  let transientFailures = 0;
  for (let poll = 0; ; poll++) {
    if (job.status === "completed") return mapTranslationResponse(job);
    if (job.status === "failed" || job.status === "canceled") {
      throw new Error(`Sign-Speak job ${job.status}`);
    }
    if (poll >= maxPolls) {
      throw new Error(`Sign-Speak job ${job.id} still ${job.status ?? "pending"} after polling`);
    }
    await wait(pollMs);
    let next;
    try {
      next = await transport(
        "GET",
        `${SIGN_SPEAK_TRANSLATIONS_PATH}/${encodeURIComponent(job.id)}`
      );
    } catch (error) {
      transientFailures += 1;
      if (transientFailures > pollRetryLimit) throw error;
      continue;
    }
    if (next.status === 200 && next.json) {
      transientFailures = 0;
      job = next.json;
      continue;
    }
    const transient =
      TRANSIENT_POLL_STATUSES.has(next.status) || (next.status === 200 && !next.json);
    if (transient) {
      transientFailures += 1;
      if (transientFailures <= pollRetryLimit) continue;
    }
    throw new Error(`Sign-Speak poll failed with status ${next.status} ${next.json?.error ?? ""}`.trim());
  }
}
