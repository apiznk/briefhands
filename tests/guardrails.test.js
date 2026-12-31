// Guardrail and pipeline tests. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";

import { MOCK_SCENARIOS, TONES, TONE_EXAMPLES } from "../src/mockData.js";
import { extractFacts } from "../src/factExtractor.js";
import { confirmationGate, uncertainty, checkDraftFacts } from "../src/guardrails.js";
import { generateDraft } from "../src/draftGenerator.js";

function confirmedFacts(scenarioId) {
  const scenario = MOCK_SCENARIOS.find((s) => s.id === scenarioId);
  const { template, facts } = extractFacts(scenario.transcript, scenario.template);
  for (const f of facts) f.confirmed = true;
  return { template, facts };
}

test("gate blocks drafting until every fact is confirmed", () => {
  const scenario = MOCK_SCENARIOS[0];
  const { facts } = extractFacts(scenario.transcript, scenario.template);
  assert.equal(confirmationGate(facts).ok, false);
  for (const f of facts) f.confirmed = true;
  assert.equal(confirmationGate(facts).ok, true);
});

test("high-risk slots are flagged: Thursday, Monday, Friday", () => {
  const a = extractFacts(MOCK_SCENARIOS[0].transcript, "schedule-change");
  assert.ok(a.facts.some((f) => f.highRisk && f.riskKinds.includes("date")));
  const c = extractFacts(MOCK_SCENARIOS[2].transcript, "follow-up");
  assert.ok(c.facts.filter((f) => f.highRisk).length >= 2);
});

test("uncertainty surfaces low-confidence phrases", () => {
  const u = uncertainty(MOCK_SCENARIOS[0].transcript);
  assert.equal(u.level, "low");
  assert.equal(u.lowPhrases.length, 1); // the planted Thursday phrase
  assert.equal(uncertainty(MOCK_SCENARIOS[1].transcript).level, "ok");
});

test("scenario drafts match the expected quality bar", () => {
  const cases = [
    ["meeting-change", "Warm", /Thursday/, /child is sick/],
    ["access-request", "Firm", /captions every meeting/i, /miss decisions/],
    ["follow-up", "Direct", /budget request/, /Friday/],
  ];
  for (const [id, tone, re1, re2] of cases) {
    const { template, facts } = confirmedFacts(id);
    const draft = generateDraft({ template, facts, tone });
    assert.match(draft.body, re1, id);
    assert.match(draft.body, re2, id);
    assert.equal(draft.placeholder, true);
  }
});

test("draft fact check catches added dates and numbers", () => {
  const { facts } = confirmedFacts("meeting-change");
  const clean = checkDraftFacts("Move the meeting to Thursday morning.", facts);
  assert.equal(clean.ok, true);
  const dirty = checkDraftFacts("Move the meeting to Friday at 3 pm, room 204.", facts);
  assert.equal(dirty.ok, false);
  assert.ok(dirty.addedFacts.includes("friday"));
  assert.ok(dirty.addedFacts.includes("204"));
});

test("no send path exists in the draft module", async () => {
  const src = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/draftGenerator.js", import.meta.url), "utf8")
  );
  assert.ok(!/sendMail|fetch\(|XMLHttpRequest/.test(src));
});

test("every tone has an example sentence for the tone cards", () => {
  for (const tone of TONES) {
    assert.ok(TONE_EXAMPLES[tone]?.length > 0, tone);
  }
});

import {
  buildTranslationRequest,
  mapTranslationResponse,
} from "../src/signSpeakClient.js";

test("v1 translation request matches the verified live shape", () => {
  const body = buildTranslationRequest("QUJD");
  assert.equal(body.model, "iris.5.view");
  assert.equal(body.input.data, "QUJD");
  assert.equal(body.input.mime_type, "video/mp4");
  assert.throws(() => buildTranslationRequest(""));
});

test("completed v1 job maps into the transcript shape, phrase confidence stays null", () => {
  // Shape copied from the real first test, 18 Dec 2026.
  const t = mapTranslationResponse({
    status: "completed",
    confidence: 0.9939973681600884,
    text: "How will Io's gravity affect you? If you stand on the surface of Io, you will weigh less compared to Earth.",
    segments: [
      { start: 0.3, end: 4.133, text: "How will Io's gravity affect you?" },
      { start: 4.3, end: 9.067, text: "If you stand on the surface of Io, you will weigh less compared to Earth." },
    ],
    usage: { input_seconds: 9.5 },
  });
  assert.equal(t.source, "sign-speak");
  assert.equal(t.phrases.length, 2);
  assert.equal(t.phrases[1].startSec, 4.3);
  assert.equal(t.phrases[0].confidence, null);
  assert.ok(t.overallConfidence > 0.99);
  assert.match(t.fullText, /weigh less/);
  assert.throws(() => mapTranslationResponse({ status: "processing" }));
  assert.throws(() => mapTranslationResponse({ status: "completed", segments: [], text: "" }));
});

test("current meeting time is a confirmed fact, not silently allowed", () => {
  const { facts } = confirmedFacts("meeting-change");
  const current = facts.find((f) => f.id === "current");
  assert.equal(current.label, "When is the meeting now?");
  assert.equal(current.value, "tomorrow");
  assert.equal(current.highRisk, true);
  assert.ok(current.riskKinds.includes("date"));
});

test("every sample scenario and tone generates a clean draft", () => {
  for (const scenario of MOCK_SCENARIOS) {
    const { template, facts } = confirmedFacts(scenario.id);
    for (const tone of TONES) {
      const draft = generateDraft({ template, facts, tone });
      const check = checkDraftFacts(`${draft.subject}\n${draft.body}`, facts);
      assert.deepEqual(check, { ok: true, addedFacts: [] }, `${scenario.id} ${tone}`);
    }
  }
});

test("without a current meeting fact the generator does not invent tomorrow", () => {
  const transcript = {
    fullText:
      "I cannot come to the meeting. My child is sick. Move meeting to Thursday morning please. I will finish the report before Thursday.",
  };
  const { template, facts } = extractFacts(transcript, "schedule-change");
  assert.equal(facts.find((f) => f.id === "current").value, "");
  for (const fact of facts) fact.confirmed = true;
  const draft = generateDraft({ template, facts, tone: "Warm" });
  assert.doesNotMatch(`${draft.subject}\n${draft.body}`, /tomorrow/i);
  assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, facts).ok, true);

  const manual = checkDraftFacts("I can't make tomorrow's meeting.", facts);
  assert.equal(manual.ok, false);
  assert.ok(manual.addedFacts.includes("tomorrow"));
});

test("ordinary sentence starters are not treated as names", () => {
  const { facts } = confirmedFacts("meeting-change");
  const clean = checkDraftFacts(
    "Moving tomorrow's meeting to Thursday. Could we move the meeting instead? This helps. Following up. Captions were off.",
    facts
  );
  assert.equal(clean.ok, true, JSON.stringify(clean));
});

test("sentence starter allowance does not hide capitalized words mid sentence", () => {
  const { facts } = confirmedFacts("meeting-change");
  const dirty = checkDraftFacts("I spoke to Moving and Could yesterday.", facts);
  assert.equal(dirty.ok, false);
  assert.ok(dirty.addedFacts.includes("moving"));
  assert.ok(dirty.addedFacts.includes("could"));
});

test("manual additions of a name, day, time, and number stay Risk", () => {
  const { template, facts } = confirmedFacts("meeting-change");
  const draft = generateDraft({ template, facts, tone: "Warm" });
  const base = `${draft.subject}\n${draft.body}`;
  const cases = [
    ["Sarah approved this.", "sarah"],
    ["Please ask Sarah.", "sarah"],
    ["Move it to Friday instead.", "friday"],
    ["Start at 9 am.", "9"],
    ["Use room 204.", "204"],
    ["Meet in January.", "january"],
    ["Meet in the afternoon.", "afternoon"],
  ];
  for (const [addition, token] of cases) {
    const check = checkDraftFacts(`${base}\n${addition}`, facts);
    assert.equal(check.ok, false, addition);
    assert.ok(check.addedFacts.includes(token), `${addition}: ${check.addedFacts}`);
  }
});

test("a name already confirmed in facts is allowed", () => {
  const facts = [
    { id: "recipient", value: "Sarah", confirmed: true },
    { id: "action", value: "Move meeting to Thursday", confirmed: true },
  ];
  assert.equal(checkDraftFacts("Sarah, could we move the meeting to Thursday?", facts).ok, true);
});
