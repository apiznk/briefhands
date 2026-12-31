// Limited hybrid extractor, applied 21 Dec 2026. Span based rules only,
// no external model. Recipient is never guessed, out of scope refuses
// honestly, garbled details ask instead of guessing.
import test from "node:test";
import assert from "node:assert/strict";
import { extractFacts, TEMPLATE_LABELS } from "../src/factExtractor.js";
import { generateDraft } from "../src/draftGenerator.js";
import { choiceGroupsForFact } from "../src/factChoices.js";
import { checkDraftFacts } from "../src/guardrails.js";

const run = (fullText, hint = null) => extractFacts({ fullText }, hint);
const valueOf = (result, id) => result.facts.find((f) => f.id === id)?.value;

test("generic fallback routes leave instead of forcing schedule-change", () => {
  const result = run(
    "Tell HR. I need leave Thursday and Friday. Family wedding that day. I will finish my work before leave."
  );
  assert.equal(result.template, "generic-fallback");
  assert.equal(TEMPLATE_LABELS[result.template], "Other work message");
  assert.equal(valueOf(result, "recipient"), "HR");
  assert.ok(valueOf(result, "what"));
});

test("recipient roles from transcript use canonical capitalisation", () => {
  const cases = [
    ["Message for my team lead. Move meeting to Friday please.", "Team lead"],
    ["Email for my manager. Move meeting to Friday please.", "Manager"],
    ["Tell supervisor. Move meeting to Friday please.", "Supervisor"],
    ["Tell human resources. I need leave Friday.", "HR"],
    ["Tell hr. I need leave Friday.", "HR"],
    ["Tell payroll. I need leave Friday.", "Payroll"],
  ];
  for (const [text, recipient] of cases) {
    assert.equal(valueOf(run(text), "recipient"), recipient, text);
  }
});

test("draft greeting capitalises role recipient and keeps custom name as typed", () => {
  const baseFacts = [
    { id: "what", value: "I am going to work from home", confirmed: true },
    { id: "why", value: "I have a fever", confirmed: true },
    { id: "next_step", value: "I expect to return to duty on Monday", confirmed: true },
  ];
  for (const [recipient, greeting] of [
    ["manager", "Dear Manager,"],
    ["team lead", "Dear Team lead,"],
    ["hr", "Dear HR,"],
    ["sarah chen", "Dear sarah chen,"],
  ]) {
    const draft = generateDraft({
      template: "generic-fallback",
      facts: [{ id: "recipient", value: recipient, confirmed: true }, ...baseFacts],
      tone: "Formal",
    });
    assert.equal(draft.body.split("\n")[0], greeting);
  }
});

test("recipient is never guessed when not named", () => {
  const result = run("Move meeting to Friday morning please. My child is sick.");
  assert.equal(valueOf(result, "recipient"), "");
  assert.equal(result.behavior, "ask-clarification");
  assert.ok(result.questions.some((q) => q.slot === "recipient"));
});

test("medical emergency refuses honestly with no cards", () => {
  const result = run("Chest pain now, breathing hard, help call emergency please.");
  assert.equal(result.template, "refuse-honest");
  assert.equal(result.behavior, "refuse-honest");
  assert.equal(result.facts.length, 0);
  assert.ok(result.refuseMessage);
});

test("garbled day asks instead of guessing", () => {
  const result = run("I need leave Turday. Family trip plan already.");
  assert.equal(result.behavior, "ask-clarification");
  assert.ok(result.questions.some((q) => /turday/i.test(q.ask)));
});

test("generic draft uses confirmed fact spans only", () => {
  const result = run(
    "Tell HR. I need leave Thursday and Friday. Family wedding that day. I will finish my work before leave."
  );
  const facts = result.facts.map((f) => ({ ...f, confirmed: true }));
  const draft = generateDraft({ template: result.template, facts, tone: "Warm" });
  assert.equal(draft.subject, "Work message");
  assert.ok(draft.body.length > 0);
});

test("generic when fact gets tap day choices", () => {
  const groups = choiceGroupsForFact({ id: "when", value: "" }, "generic-fallback");
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, "Tap the day");
});

test("when card captures clock time with timezone from the API batch", () => {
  const result = run("The Iranian study group presented a report at 12:00 GMT today.");
  assert.equal(valueOf(result, "when"), "12:00 GMT, today");
  assert.equal(valueOf(result, "recipient"), "");
});

test("when card captures p.m. local time from the API batch", () => {
  const result = run("The program starts at 8:30 p.m. local time at 15 CRTC.");
  assert.equal(valueOf(result, "when"), "8:30 p.m. local time");
});

test("when card captures both local and UTC clock times without converting", () => {
  const result = run(
    "The program presentation will open at 8:30 p.m. local time, which is 15:00 UTC."
  );
  assert.equal(valueOf(result, "when"), "8:30 p.m. local time, 15:00 UTC");
});

test("when card keeps day and clock time together", () => {
  const dotted = run("Tell manager. Team presentation Thursday at 10 a.m. Please check slides.");
  assert.equal(valueOf(dotted, "when"), "Thursday, 10 a.m.");
  const plain = run("Tell manager. Team presentation Thursday at 8:30 pm. Please check slides.");
  assert.equal(valueOf(plain, "when"), "Thursday, 8:30 pm");
});

test("when card captures noon and midnight with the day", () => {
  const noon = run("Today at noon, a group from Iraq is giving a presentation.");
  assert.equal(valueOf(noon, "when"), "today, noon");
  const midnight = run("Tell manager. Deadline midnight Friday. Please check slides.");
  assert.equal(valueOf(midnight, "when"), "midnight, Friday");
});

test("scores ratios amounts and dates do not become clock times", () => {
  const result = run(
    "Tell manager. The score was 12:10 and the ratio was 3:2, budget 1200 dollars on 2026-12-21. Please check the report."
  );
  assert.equal(valueOf(result, "when"), "");
});

test("live telecommuting transcript maps health, remote work, and return day", () => {
  const result = run(
    "I don't have a fever or a sore throat. I feel good. I'm going to work from home, and I expect to return to duty on Monday."
  );
  assert.equal(result.template, "generic-fallback");
  assert.equal(valueOf(result, "recipient"), "");
  assert.ok(result.questions.some((q) => q.slot === "recipient"));
  assert.equal(valueOf(result, "why"), "I don't have a fever or a sore throat, I feel good");
  assert.ok(result.facts.find((f) => f.id === "why").riskKinds.includes("negation"));
  assert.equal(valueOf(result, "what"), "I'm going to work from home");
  assert.equal(valueOf(result, "when"), "Monday");
  assert.equal(valueOf(result, "next_step"), "I expect to return to duty on Monday");
});

test("health and remote work variations map to the same fact cards", () => {
  const fever = run(
    "I have a fever and a sore throat, but I can work from home today and return to work on Tuesday."
  );
  assert.equal(valueOf(fever, "why"), "I have a fever and a sore throat");
  assert.equal(valueOf(fever, "what"), "I can work from home today");
  assert.equal(valueOf(fever, "when"), "Tuesday");
  assert.match(valueOf(fever, "next_step"), /return to work on Tuesday/i);
  assert.equal(valueOf(fever, "recipient"), "");

  const child = run(
    "My child is sick, I will work remotely tomorrow and send the report before Friday."
  );
  assert.equal(valueOf(child, "why"), "My child is sick");
  assert.equal(valueOf(child, "what"), "I will work remotely tomorrow");
  assert.equal(valueOf(child, "when"), "tomorrow");
  assert.match(valueOf(child, "next_step"), /send the report before Friday/i);

  const rest = run(
    "I feel unwell with a headache, I need to rest today and expect to be back on Monday."
  );
  assert.equal(valueOf(rest, "why"), "I feel unwell with a headache");
  assert.equal(valueOf(rest, "what"), "I need to rest today");
  assert.equal(valueOf(rest, "when"), "Monday");
  assert.match(valueOf(rest, "next_step"), /be back on Monday/i);
});

test("negated health stays exact and risk flagged, recipient not guessed", () => {
  const result = run("I do not have a fever, I can come to the office tomorrow.");
  assert.equal(valueOf(result, "why"), "I do not have a fever");
  assert.ok(result.facts.find((f) => f.id === "why").riskKinds.includes("negation"));
  assert.equal(valueOf(result, "what"), "I can come to the office tomorrow");
  assert.equal(valueOf(result, "when"), "tomorrow");
  assert.equal(valueOf(result, "recipient"), "");
});

test("corrected telecommuting facts draft without repeating work from home", () => {
  const result = run(
    "I don't have a fever or a sore throat. I feel good. I'm going to work from home, and I expect to return to duty on Monday."
  );
  const facts = result.facts.map((f) => ({
    ...f,
    value:
      f.id === "recipient"
        ? "manager"
        : f.id === "why"
          ? "I have a fever and a sore throat, but I feel well enough to work from home"
          : f.value,
    confirmed: true,
  }));
  const draft = generateDraft({ template: result.template, facts, tone: "Warm" });
  assert.equal(draft.subject, "Working from home today");
  assert.match(draft.body, /I have a fever and a sore throat/);
  assert.equal((draft.body.match(/work from home/gi) || []).length, 1);
  assert.match(draft.body, /return to my duties on Monday/);
  assert.doesNotMatch(draft.body, /don't have a fever/);
});

test("general live transcripts keep main clause in What and draft subject in facts", () => {
  const cases = [
    {
      text: "In addition, there are fewer time limits on the possibility of flexible working hours (Bremer 1998).",
      what: /fewer time limits.*flexible working hours/i,
      when: "",
    },
    {
      text: "The team is responsible for managing the terminology for each member's report, which sets the standard for each person.",
      what: /team is responsible.*which sets the standard/i,
      when: "",
    },
    {
      text: "The program starts at 8:30 p.m. local time at 15 CRTC.",
      what: /program starts at 8:30 p\.m\. local time/i,
      when: "8:30 p.m. local time",
    },
    {
      text: "The Iranian study group presented a report at 12:00 GMT today.",
      what: /presented a report at 12:00 GMT today/i,
      when: "12:00 GMT, today",
    },
    {
      text: "As a result, traffic was delayed, and it turned into a huge success.",
      what: /As a result, traffic was delayed/i,
      when: "",
    },
  ];
  for (const item of cases) {
    const result = run(item.text);
    assert.equal(valueOf(result, "recipient"), "", item.text);
    assert.match(valueOf(result, "what"), item.what, item.text);
    assert.equal(valueOf(result, "when"), item.when, item.text);
    const facts = result.facts.map((f) => ({
      ...f,
      value: f.id === "recipient" ? "manager" : f.value,
      confirmed: true,
    }));
    const draft = generateDraft({ template: result.template, facts, tone: "Warm" });
    const check = checkDraftFacts(`${draft.subject}\n${draft.body}`, facts);
    assert.equal(check.ok, true, `${item.text} added ${check.addedFacts.join(",")}`);
  }
});

test("facts are never pre-confirmed", () => {
  const result = run("Hi manager. Move meeting to Friday morning please. My child is sick.");
  assert.ok(result.facts.every((f) => f.confirmed === false));
});
