// Modify help tests, 31 Dec 2026. Briefhands helps compose a complete
// email in the chosen tone. Polite framing may be added, facts may not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { generateDraft } from "../src/draftGenerator.js";
import { checkDraftFacts, annotateFact } from "../src/guardrails.js";
import {
  choiceGroupsForFact,
  selectedChoice,
  applyChoice,
  normalizeRecipientValue,
} from "../src/factChoices.js";
import { applySignedFact, transcribeFactPart } from "../src/signFact.js";

const F = (id, value) => ({ id, value, confirmed: true });
const sickFacts = [
  F("recipient", "Manager"),
  F("what", "I'm going to work from home"),
  F("why", "I have a fever and a sore throat, but I feel well enough to work from home"),
  F("when", "Monday"),
  F("request", ""),
  F("next_step", "I expect to return to duty on Monday"),
];

test("telecommuting Formal is a complete email, facts unchanged", () => {
  const draft = generateDraft({ template: "generic-fallback", facts: sickFacts, tone: "Formal" });
  assert.equal(draft.subject, "Working from home today");
  assert.equal(
    draft.body,
    [
      "Dear Manager,",
      "",
      "I am writing to let you know that I have a fever and a sore throat. I feel well enough to work, so I will work from home today. I expect to return to my duties on Monday.",
      "",
      "Thank you for your understanding.",
      "",
      "Kind regards,",
    ].join("\n")
  );
  assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, sickFacts).ok, true);
});

test("telecommuting four tones differ without new facts", () => {
  const bodies = {};
  for (const tone of ["Direct", "Warm", "Firm", "Formal"]) {
    const draft = generateDraft({ template: "generic-fallback", facts: sickFacts, tone });
    bodies[tone] = draft.body;
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, sickFacts).ok, true, tone);
    assert.match(draft.body, /fever and a sore throat/, tone);
    assert.match(draft.body, /work from home today/, tone);
    assert.match(draft.body, /return to my duties on Monday/, tone);
    assert.doesNotMatch(draft.body, /doctor|Friday|Daniel|report/i, tone);
  }
  assert.match(bodies.Direct, /^Hi Manager,\n\nI have a fever/);
  assert.match(bodies.Direct, /Thanks,$/);
  assert.match(bodies.Warm, /I wanted to let you know/);
  assert.match(bodies.Warm, /Warm regards,$/);
  assert.match(bodies.Firm, /I am writing to let you know/);
  assert.match(bodies.Firm, /Thank you,$/);
  assert.equal(new Set(Object.values(bodies)).size, 4);
});

test("leave Formal keeps handover only when that fact exists", () => {
  const base = [
    F("recipient", "Ms. Carter"),
    F("what", "I would like to request annual leave from Monday, 12 January to Friday, 16 January 2027"),
    F("why", ""),
    F("when", "Monday"),
    F("request", "Please confirm by Friday"),
  ];
  const withHandover = [
    ...base,
    F("next_step", "I will return to work on Monday, 19 January 2027. Before I leave, I will finish the weekly report and hand over my current tasks to Daniel. Please contact Daniel for urgent matters"),
  ];
  const draft = generateDraft({ template: "generic-fallback", facts: withHandover, tone: "Formal" });
  assert.match(draft.body, /^Dear Ms\. Carter,/);
  assert.match(draft.body, /hand over my current tasks to Daniel/);
  assert.match(draft.body, /contact Daniel for urgent matters/);
  assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, withHandover).ok, true);

  const without = [...base, F("next_step", "I will return to work on Monday, 19 January 2027")];
  const plain = generateDraft({ template: "generic-fallback", facts: without, tone: "Formal" });
  assert.doesNotMatch(plain.body, /Daniel|hand over|urgent/i);
  assert.equal(checkDraftFacts(`${plain.subject}\n${plain.body}`, without).ok, true);
});

test("honorific tap plus signed or typed name makes Ms. Carter", () => {
  const fact = { id: "recipient", label: "Who is this for?", value: "", confirmed: false };
  const groups = choiceGroupsForFact(fact, "generic-fallback");
  const honorific = groups.find((g) => g.id === "honorific");
  assert.deepEqual(honorific.options.map((o) => o.value), ["Mr.", "Mrs.", "Ms.", "Dr."]);
  const tapped = applyChoice(fact, honorific, "Ms.");
  assert.equal(tapped, "Ms.");
  assert.equal(selectedChoice({ ...fact, value: tapped }, honorific), "Ms.");
  const signed = applySignedFact({ ...fact, value: tapped, confirmed: true }, "carter");
  assert.equal(signed.value, "Ms. Carter");
  assert.equal(signed.confirmed, false);
  assert.ok(signed.riskKinds.includes("name"));
  assert.equal(normalizeRecipientValue("ms carter"), "Ms. Carter");
  assert.equal(applyChoice({ ...fact, value: "Carter" }, honorific, "Dr."), "Dr. Carter");
  const facts = sickFacts.map((f) => (f.id === "recipient" ? F("recipient", signed.value) : f));
  assert.match(generateDraft({ template: "generic-fallback", facts, tone: "Formal" }).body, /^Dear Ms\. Carter,/);
  assert.match(generateDraft({ template: "generic-fallback", facts, tone: "Warm" }).body, /^Hi Ms\. Carter,/);
});

test("sign per column replaces only Reason and unconfirms it", async () => {
  const facts = sickFacts.map((f) => ({ ...f }));
  const before = facts.map((f) => f.value);
  const result = await transcribeFactPart(facts[2], { type: "video/mp4" }, {
    transcribe: async () => ({
      source: "sign-speak",
      fullText: "He said, \"I don't have a fever, I will rest at home.\"",
      phrases: [],
      overallConfidence: 0.9,
    }),
  });
  facts[2] = result.fact;
  assert.equal(facts[2].value, "I don't have a fever, I will rest at home.");
  assert.equal(facts[2].confirmed, false);
  assert.ok(facts[2].riskKinds.includes("negation"));
  facts.forEach((fact, i) => {
    if (i !== 2) assert.equal(fact.value, before[i]);
  });
  await assert.rejects(
    transcribeFactPart(facts[2], { type: "video/mp4" }, {
      transcribe: async () => { throw new Error("live_unreachable"); },
    }),
    /live_unreachable/
  );
});

test("name, date, and number facts carry Risk", () => {
  assert.ok(annotateFact({ id: "recipient", value: "Ms. Carter" }).riskKinds.includes("name"));
  assert.ok(annotateFact({ id: "when", value: "Monday" }).riskKinds.includes("date"));
  assert.ok(annotateFact({ id: "next_step", value: "Send 3 copies" }).riskKinds.includes("number"));
});

test("guardrail catches invented doctor, name, and date in framing", () => {
  const dirty = checkDraftFacts(
    "Dear Manager, my doctor Sarah said I will return on Friday.",
    sickFacts
  );
  assert.equal(dirty.ok, false);
  assert.ok(dirty.addedFacts.includes("sarah"));
  assert.ok(dirty.addedFacts.includes("friday"));
});

test("every fact card offers Sign this part with record and upload", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /Sign this part/);
  assert.match(app, /Record this part/);
  assert.match(app, /Upload video for this part/);
  assert.match(app, /transcribeFactPart/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /role", "status"/);
  assert.doesNotMatch(app, /sign-part[\s\S]{0,200}transcribeMock/);
});
