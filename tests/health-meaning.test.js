import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  choiceGroupsForFact,
  healthMeaningChoices,
  applyChoice,
  selectedChoice,
} from "../src/factChoices.js";
import { annotateFact, checkDraftFacts } from "../src/guardrails.js";
import { generateDraft } from "../src/draftGenerator.js";

function why(value) {
  return annotateFact({
    id: "why",
    label: "Why?",
    required: false,
    value,
    confirmed: false,
  });
}

test("Risk negation Why gets tap meaning choices from symptoms already present", () => {
  const fact = why("I'm fine. I don't have a fever or a sore throat.");
  assert.equal(fact.highRisk, true);
  const group = choiceGroupsForFact(fact, "generic-fallback").find(
    (g) => g.id === "health-meaning"
  );
  assert.ok(group);
  assert.equal(group.label, "Tap what you mean");
  assert.equal(group.customLabel, "Type instead, last resort");
  assert.deepEqual(
    group.options.map((o) => o.value),
    [
      "I have a fever and a sore throat",
      "I do not have a fever or a sore throat",
      "I have a fever and a sore throat, but I feel well enough to work from home",
      "I need to rest today",
    ]
  );
});

test("tap meaning replaces Why, stays Risk, and does not invent symptoms", () => {
  const fact = why("I'm done with the fever and sore throat, I'm feeling good");
  const group = choiceGroupsForFact(fact, "generic-fallback")[0];
  const next = applyChoice(
    fact,
    group,
    "I have a fever and a sore throat, but I feel well enough to work from home"
  );
  const updated = annotateFact({ ...fact, value: next, confirmed: false });
  assert.equal(updated.confirmed, false);
  assert.equal(updated.highRisk, true);
  assert.ok(updated.riskKinds.includes("health"));
  assert.equal(selectedChoice(updated, group), next);
  assert.doesNotMatch(next, /headache|flu|cough|migraine/);
});

test("only symptoms in the transcript become choices", () => {
  assert.deepEqual(healthMeaningChoices(why("I don't have a headache")), [
    "I have a headache",
    "I do not have a headache",
    "I need to rest today",
  ]);
  assert.deepEqual(healthMeaningChoices(why("My child is sick")), []);
  assert.deepEqual(
    choiceGroupsForFact(
      { id: "reason", label: "Why?", value: "some words", confirmed: false },
      "schedule-change"
    ),
    []
  );
});

test("tapped meaning flows into a clean Formal draft", () => {
  const facts = [
    { id: "recipient", value: "Manager", confirmed: true },
    { id: "what", value: "I'm working from home", confirmed: true },
    { id: "when", value: "Monday", confirmed: true },
    {
      id: "why",
      value:
        "I have a fever and a sore throat, but I feel well enough to work from home",
      confirmed: true,
    },
    { id: "request", value: "", confirmed: true },
    {
      id: "next_step",
      value: "I expect to return to duty on Monday",
      confirmed: true,
    },
  ];
  const draft = generateDraft({ template: "generic-fallback", facts, tone: "Formal" });
  assert.match(draft.body, /Dear Manager,/);
  assert.match(draft.body, /I have a fever and a sore throat/);
  assert.match(draft.body, /well enough to work/);
  assert.equal(checkDraftFacts(`${draft.subject}\n${draft.body}`, facts).ok, true);
});

test("typing is below tap choices and Sign this part in the UI wiring", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(app, /Typing is a last resort\./);
  assert.match(app, /meaning-choice/);
  assert.match(css, /\.meaning-row/);
  assert.ok(app.indexOf("hasMeaningChoices") < app.indexOf("Typing is a last resort."));
});
