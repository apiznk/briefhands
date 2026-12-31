import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  choiceGroupsForFact,
  selectedChoice,
  hasCustomValue,
  applyChoice,
  setActionDay,
  setActionDaypart,
} from "../src/factChoices.js";
import { extractFacts } from "../src/factExtractor.js";
import { MOCK_SCENARIOS } from "../src/mockData.js";
import { generateDraft } from "../src/draftGenerator.js";
import { checkDraftFacts } from "../src/guardrails.js";

function fact(id, value) {
  return { id, label: id, required: true, value, confirmed: true };
}

function groupFor(f, template, groupId) {
  return choiceGroupsForFact(f, template).find((g) => g.id === groupId);
}

test("recipient choices are Team lead, Manager, HR, plus type a name", () => {
  for (const template of ["schedule-change", "access-request", "follow-up"]) {
    const group = groupFor(fact("recipient", "Team lead"), template, "recipient");
    assert.deepEqual(
      group.options.map((o) => o.value),
      ["Team lead", "Manager", "HR"]
    );
    assert.deepEqual(
      group.options.map((o) => o.label),
      ["Team lead", "Manager", "HR"]
    );
    assert.equal(group.customLabel, "Type a name");
    assert.equal(selectedChoice(fact("recipient", "Team lead"), group), "Team lead");
    assert.equal(selectedChoice(fact("recipient", "team lead"), group), "Team lead");
    assert.equal(selectedChoice(fact("recipient", "manager"), group), "Manager");
    assert.equal(applyChoice(fact("recipient", "Team lead"), group, "Manager"), "Manager");
    assert.equal(applyChoice(fact("recipient", "Team lead"), group, "HR"), "HR");
  }
});

test("custom recipient name is kept and matches no preset", () => {
  const f = fact("recipient", "Sarah Chen");
  const groups = choiceGroupsForFact(f, "schedule-change");
  assert.equal(selectedChoice(f, groups[0]), "");
  assert.equal(hasCustomValue(f, groups), true);
});

test("current meeting choices show tomorrow selected from the transcript", () => {
  const scenario = MOCK_SCENARIOS.find((s) => s.id === "meeting-change");
  const { facts } = extractFacts(scenario.transcript, scenario.template);
  const current = facts.find((f) => f.id === "current");
  assert.equal(current.value, "tomorrow");
  assert.equal(current.confirmed, false);
  const group = groupFor(current, "schedule-change", "current");
  assert.deepEqual(
    group.options.map((o) => o.value),
    ["today", "tomorrow", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
  );
  assert.equal(group.customLabel, "Type another time");
  assert.equal(selectedChoice(current, group), "tomorrow");
  assert.equal(applyChoice(current, group, "Friday"), "Friday");
  assert.equal(applyChoice(current, group, "today"), "today");
});

test("custom current time is kept and matches no preset", () => {
  const f = fact("current", "next week");
  const groups = choiceGroupsForFact(f, "schedule-change");
  assert.equal(selectedChoice(f, groups[0]), "");
  assert.equal(hasCustomValue(f, groups), true);
  assert.equal(hasCustomValue(fact("current", ""), groups), false);
});

test("action day and daypart taps rewrite only that part of the phrase", () => {
  const f = fact("action", "move meeting to Thursday morning please");
  const dayGroup = groupFor(f, "schedule-change", "action-day");
  const partGroup = groupFor(f, "schedule-change", "action-daypart");
  assert.equal(selectedChoice(f, dayGroup), "Thursday");
  assert.equal(selectedChoice(f, partGroup), "morning");
  const friday = applyChoice(f, dayGroup, "Friday");
  assert.equal(friday, "move meeting to Friday morning please");
  const afternoon = applyChoice({ ...f, value: friday }, partGroup, "afternoon");
  assert.equal(afternoon, "move meeting to Friday afternoon please");
});

test("action day tap prefers the day after to and keeps the current day", () => {
  assert.equal(
    setActionDay("move the Monday meeting to Thursday", "Friday"),
    "move the Monday meeting to Friday"
  );
  assert.equal(
    setActionDaypart("move meeting to Thursday please", "evening"),
    "move meeting to Thursday evening please"
  );
});

test("action phrase without a day gets no choices and is never rewritten", () => {
  const f = fact("action", "move the meeting please");
  assert.deepEqual(choiceGroupsForFact(f, "schedule-change"), []);
  assert.equal(setActionDay(f.value, "Friday"), null);
  assert.equal(setActionDaypart(f.value, "morning"), null);
});

test("deadline choices keep the reply by shape the generator needs", () => {
  const f = fact("deadline", "reply by Friday");
  const group = groupFor(f, "follow-up", "deadline");
  assert.equal(group.customLabel, "Type another time");
  assert.equal(selectedChoice(f, group), "Friday");
  assert.equal(applyChoice(f, group, "tomorrow"), "reply by tomorrow");
  assert.equal(applyChoice(f, group, "Monday"), "reply by Monday");
  const custom = fact("deadline", "reply by next week");
  assert.equal(selectedChoice(custom, group), "");
  assert.equal(hasCustomValue(custom, [group]), true);
});

test("free text facts get no tap choices", () => {
  for (const id of ["reason", "problem", "request", "commitment", "sent"]) {
    assert.deepEqual(choiceGroupsForFact(fact(id, "some words"), "schedule-change"), []);
    assert.deepEqual(choiceGroupsForFact(fact(id, "some words"), "access-request"), []);
    assert.deepEqual(choiceGroupsForFact(fact(id, "some words"), "follow-up"), []);
  }
});

test("tapped action flows into a clean draft with the new day and daypart", () => {
  const scenario = MOCK_SCENARIOS.find((s) => s.id === "meeting-change");
  const { template, facts } = extractFacts(scenario.transcript, scenario.template);
  const action = facts.find((f) => f.id === "action");
  const dayGroup = groupFor(action, template, "action-day");
  const partGroup = groupFor(action, template, "action-daypart");
  action.value = applyChoice(action, dayGroup, "Friday");
  action.value = applyChoice(action, partGroup, "afternoon");
  const recipient = facts.find((f) => f.id === "recipient");
  recipient.value = applyChoice(
    recipient,
    groupFor(recipient, template, "recipient"),
    "Manager"
  );
  for (const f of facts) f.confirmed = true;
  const draft = generateDraft({ template, facts, tone: "Warm" });
  assert.match(draft.subject, /Friday/);
  assert.match(draft.body, /Friday afternoon/);
  assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, facts).ok, true);
});

test("tap choices un-confirm in the UI wiring and stay large and labelled", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(app, /choiceGroupsForFact\(fact, state\.template\)/);
  assert.match(app, /fact\.confirmed = false; \/\/ choosing un-confirms/);
  assert.match(app, /aria-pressed/);
  assert.match(app, /Selected/);
  assert.match(app, /input\.focus\(\);\s*\n\s*input\.select\(\);/);
  assert.match(css, /\.fact-choice \{[^}]*min-height: 60px/);
});
