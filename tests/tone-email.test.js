// Tone-aware email draft tests, 31 Dec 2026.
// Same confirmed facts, four tones. Tone changes wording, never facts.
import { test } from "node:test";
import assert from "node:assert/strict";

import { generateDraft } from "../src/draftGenerator.js";
import { checkDraftFacts } from "../src/guardrails.js";

const TONES = ["Direct", "Warm", "Firm", "Formal"];
const F = (id, value) => ({ id, value, confirmed: true });

const leaveFacts = [
  F("recipient", "Ms. Carter"),
  F("what", "I would like to request annual leave from Monday, 12 January to Friday, 16 January 2027"),
  F("why", ""),
  F("when", "Monday"),
  F("request", "Please confirm by Friday"),
  F("next_step", "I will return to work on Monday, 19 January 2027. Before I leave, I will finish the weekly report and hand over my current tasks to Daniel"),
];

const sickFacts = [
  F("recipient", "Manager"),
  F("what", "I'm going to work from home"),
  F("why", "I have a fever and a sore throat, but I feel well enough to work from home"),
  F("when", "Monday"),
  F("request", ""),
  F("next_step", "I expect to return to duty on Monday"),
];

test("leave email in four tones keeps facts and changes wording", () => {
  const drafts = {};
  for (const tone of TONES) {
    const draft = generateDraft({ template: "generic-fallback", facts: leaveFacts, tone });
    drafts[tone] = draft;
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, leaveFacts).ok, true, tone);
    assert.match(draft.subject, /Annual leave request/, tone);
    assert.match(draft.body, /12 January/, tone);
    assert.match(draft.body, /16 January 2027/, tone);
    assert.match(draft.body, /19 January 2027/, tone);
    assert.match(draft.body, /Daniel/, tone);
  }
  assert.match(drafts.Direct.body, /^Hi Ms\. Carter,/);
  assert.match(drafts.Direct.body, /Please confirm by Friday\./);
  assert.match(drafts.Direct.body, /Thanks,$/);
  assert.match(drafts.Warm.body, /^Hi Ms\. Carter,/);
  assert.match(drafts.Warm.body, /Could you please confirm by Friday\?/);
  assert.match(drafts.Warm.body, /Thank you so much for your understanding\./);
  assert.match(drafts.Warm.body, /Warm regards,$/);
  assert.match(drafts.Firm.body, /I need confirmation by Friday\./);
  assert.match(drafts.Firm.body, /Thank you,$/);
  assert.match(drafts.Formal.body, /^Dear Ms\. Carter,/);
  assert.match(drafts.Formal.body, /I would appreciate confirmation by Friday\./);
  assert.match(drafts.Formal.body, /Thank you for your consideration\./);
  assert.match(drafts.Formal.body, /Kind regards,$/);
  const bodies = new Set(TONES.map((t) => drafts[t].body));
  assert.equal(bodies.size, 4);
});

test("sick WFH email in four tones, Firm invents no deadline", () => {
  for (const tone of TONES) {
    const draft = generateDraft({ template: "generic-fallback", facts: sickFacts, tone });
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, sickFacts).ok, true, tone);
    assert.match(draft.body, /fever and a sore throat/, tone);
    assert.match(draft.body, /return to my duties on Monday/, tone);
    assert.doesNotMatch(draft.body, /Friday|confirmation by|reply by/, tone);
  }
  const formal = generateDraft({ template: "generic-fallback", facts: sickFacts, tone: "Formal" });
  assert.match(formal.body, /^Dear Manager,/);
  assert.doesNotMatch(formal.body, /Hello Manager/);
  assert.match(formal.body, /Kind regards,$/);
});

test("schedule-change and access-request are tone aware", () => {
  const schedule = [
    F("recipient", "Team lead"),
    F("current", "tomorrow"),
    F("action", "Move meeting to Thursday morning please"),
    F("reason", "My child is sick"),
    F("commitment", "I will finish the report before Thursday"),
  ];
  const formal = generateDraft({ template: "schedule-change", facts: schedule, tone: "Formal" });
  assert.match(formal.body, /^Dear Team lead,/);
  assert.match(formal.body, /I am writing to request a change/);
  assert.match(formal.body, /I would appreciate it if we could move the meeting to Thursday morning instead\./);
  assert.match(formal.body, /Kind regards,$/);
  const firm = generateDraft({ template: "schedule-change", facts: schedule, tone: "Firm" });
  assert.match(firm.body, /I need to move the meeting to Thursday morning instead\./);
  for (const tone of TONES) {
    const draft = generateDraft({ template: "schedule-change", facts: schedule, tone });
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, schedule).ok, true, tone);
  }

  const access = [
    F("recipient", "HR"),
    F("problem", "Team meeting captions not working, I miss decisions"),
    F("request", "Please turn on captions every meeting"),
  ];
  const accessFormal = generateDraft({ template: "access-request", facts: access, tone: "Formal" });
  assert.match(accessFormal.body, /^Dear HR,/);
  assert.match(accessFormal.body, /I would appreciate it if you could turn on captions every meeting\./);
  const accessWarm = generateDraft({ template: "access-request", facts: access, tone: "Warm" });
  assert.match(accessWarm.body, /Could you please turn on captions every meeting\?/);
  assert.match(accessWarm.body, /Warm regards,$/);
  for (const tone of TONES) {
    const draft = generateDraft({ template: "access-request", facts: access, tone });
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, access).ok, true, tone);
  }
});

test("follow-up Firm and Formal use only the confirmed deadline", () => {
  const facts = [
    F("recipient", "Manager"),
    F("sent", "I sent budget request Monday"),
    F("deadline", "reply by Friday"),
    F("reason", "Project starts next week"),
  ];
  const firm = generateDraft({ template: "follow-up", facts, tone: "Firm" });
  assert.match(firm.body, /I need your reply by Friday\./);
  const formal = generateDraft({ template: "follow-up", facts, tone: "Formal" });
  assert.match(formal.body, /^Dear Manager,/);
  assert.match(formal.body, /I would appreciate your reply by Friday\./);
  for (const tone of TONES) {
    const draft = generateDraft({ template: "follow-up", facts, tone });
    assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, facts).ok, true, tone);
  }
});

test("guardrail still catches invented names, dates, and numbers", () => {
  const dirty = checkDraftFacts("Dear Sarah, please reply by Friday in room 204.", sickFacts);
  assert.equal(dirty.ok, false);
  assert.ok(dirty.addedFacts.includes("sarah"));
  assert.ok(dirty.addedFacts.includes("friday"));
  assert.ok(dirty.addedFacts.includes("204"));
});
