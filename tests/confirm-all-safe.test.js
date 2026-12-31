// Confirm all safe facts, locked 31 Dec 2026.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  annotateFact,
  confirmAllSafeFacts,
  safeFactsToConfirm,
} from "../src/guardrails.js";

const fact = (id, value, extra = {}) =>
  annotateFact({ id, label: id, value, confirmed: false, required: true, ...extra });

test("confirm all safe confirms only filled non-Risk unconfirmed cards", () => {
  const facts = [
    fact("recipient", "Ms. Carter"),
    fact("what", "I'm going to work from home"),
    fact("when", "Monday"),
    fact("why", "I don't have a fever or a sore throat"),
    fact("request", ""),
    fact("next_step", "I expect to return to duty on Monday"),
    fact("commitment", "I will send 3 copies"),
  ];
  // Next step carries Monday, so it is Risk date and must not be
  // confirmed by the fast button. What is the only safe card here.
  assert.deepEqual(safeFactsToConfirm(facts).map((f) => f.id), ["what"]);
  const result = confirmAllSafeFacts(facts);
  assert.equal(result.count, 1);
  assert.equal(facts.find((f) => f.id === "what").confirmed, true);
  for (const id of ["recipient", "when", "why", "request", "next_step", "commitment"]) {
    assert.equal(facts.find((f) => f.id === id).confirmed, false, id);
  }
});

test("screen example count is two safe facts", () => {
  const facts = [
    fact("recipient", "Ms. Carter"),
    fact("what", "I'm going to work from home"),
    fact("when", "Monday"),
    fact("why", "I don't have a fever or a sore throat"),
    // Screen mock Next card is shown To confirm. In the live app a
    // Monday in Next is Risk date, so use a safe wording here to prove
    // the count behaviour itself.
    fact("next_step", "I expect to return to duty"),
  ];
  assert.equal(safeFactsToConfirm(facts).length, 2);
  assert.equal(confirmAllSafeFacts(facts).count, 2);
  assert.equal(safeFactsToConfirm(facts).length, 0);
});

test("editing a confirmed safe fact makes it eligible again", () => {
  const facts = [fact("what", "I'm going to work from home")];
  confirmAllSafeFacts(facts);
  assert.equal(safeFactsToConfirm(facts).length, 0);
  facts[0].value = "I'm going to work remotely";
  facts[0].confirmed = false;
  Object.assign(facts[0], annotateFact(facts[0]));
  assert.equal(safeFactsToConfirm(facts).length, 1);
});

test("one sticky button under the hint, no duplicate, optional sign part", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.equal((html.match(/confirmAllSafeBtn/g) || []).length, 1);
  assert.match(
    html,
    /Check each fact\. Tap Confirm if it is right\. Sign this part only if a fact is wrong or empty\.<\/p>\s*<div class="confirm-all-bar">/
  );
  assert.match(html, /Confirm all safe facts/);
  assert.match(html, /Risk facts still need your check\./);
  assert.match(css, /\.confirm-all-bar \{[^}]*position: sticky/s);
  assert.match(app, /All safe facts confirmed/);
  assert.match(app, /Sign this part <span class="sign-part-optional">optional<\/span>/);
  assert.match(app, /Risk facts still need your check\./);
});


test("health symptom wording variants stay Risk and out of confirm all", () => {
  for (const value of [
    "\"I'm over the fever and the sore throat, I'm feeling good",
    "I no longer have a fever or sore throat",
    "I have a fever and a sore throat",
  ]) {
    const why = fact("why", value);
    assert.equal(why.highRisk, true, value);
    assert.equal(safeFactsToConfirm([why]).length, 0, value);
  }
});
