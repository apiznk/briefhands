import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { draftExportState } from "../src/exportGate.js";
import { extractFacts } from "../src/factExtractor.js";
import { generateDraft } from "../src/draftGenerator.js";
import { MOCK_SCENARIOS } from "../src/mockData.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

function cleanDraftAndFacts() {
  const scenario = MOCK_SCENARIOS.find((s) => s.id === "meeting-change");
  const { template, facts } = extractFacts(scenario.transcript, scenario.template);
  for (const fact of facts) fact.confirmed = true;
  const draft = generateDraft({ template, facts, tone: "Warm" });
  return { facts, draft };
}

test("export starts locked and stays locked with no draft or after Clear", () => {
  assert.deepEqual(
    draftExportState({ subject: "", body: "", facts: [] }),
    { allowed: false, kind: "no-draft", addedFacts: [] }
  );
  assert.match(html, /id="copyBtn"[^>]*disabled[^>]*aria-describedby="factCheck"/);
  assert.match(html, /id="downloadBtn"[^>]*disabled[^>]*aria-describedby="factCheck"/);
  assert.match(html, /Copy and Save as file unlock when the fact check is clean/);
  assert.match(app, /\$\("draftSubject"\)\.value = "";\s*\$\("draftBody"\)\.value = "";\s*runFactCheck\(\{ announceTransition: false \}\);/);
});

test("clean confirmed draft unlocks export", () => {
  const { facts, draft } = cleanDraftAndFacts();
  assert.deepEqual(
    draftExportState({ subject: draft.subject, body: draft.body, facts }),
    { allowed: true, kind: "clean", addedFacts: [] }
  );
});

test("Risk edit locks export and removing the addition unlocks it again", () => {
  const { facts, draft } = cleanDraftAndFacts();
  const riskyBody = `${draft.body} Sarah approved Friday at 9 am in room 204.`;
  const risky = draftExportState({ subject: draft.subject, body: riskyBody, facts });
  assert.equal(risky.allowed, false);
  assert.equal(risky.kind, "risk");
  for (const token of ["sarah", "friday", "9 am", "204"]) {
    assert.ok(risky.addedFacts.includes(token), token);
  }

  const cleanAgain = draftExportState({
    subject: draft.subject,
    body: draft.body,
    facts,
  });
  assert.equal(cleanAgain.allowed, true);
});

test("changing facts locks the old draft until every fact is confirmed and rechecked", () => {
  const { facts, draft } = cleanDraftAndFacts();
  facts[0].confirmed = false;
  assert.deepEqual(
    draftExportState({ subject: draft.subject, body: draft.body, facts }),
    { allowed: false, kind: "facts-unconfirmed", addedFacts: [] }
  );

  facts[0].confirmed = true;
  assert.equal(
    draftExportState({ subject: draft.subject, body: draft.body, facts }).allowed,
    true
  );
  assert.match(app, /function updateGate\(\) \{[\s\S]*runFactCheck\(\);\n\}/);
});

test("changed words keep the old draft locked until facts are checked again", () => {
  const { facts, draft } = cleanDraftAndFacts();
  assert.deepEqual(
    draftExportState({
      subject: draft.subject,
      body: draft.body,
      facts,
      needsRecheck: true,
    }),
    { allowed: false, kind: "needs-recheck", addedFacts: [] }
  );
  assert.match(app, /state\.draftNeedsRecheck = true;/);
  assert.match(app, /state\.draftNeedsRecheck = false;/);
});

test("Copy and Save handlers recheck before acting, disabled styling is explicit", () => {
  assert.match(
    app,
    /\$\("copyBtn"\)\.addEventListener\("click", async \(\) => \{\s*if \(!runFactCheck\(\{ announceTransition: false \}\)\) return;/
  );
  assert.match(
    app,
    /\$\("downloadBtn"\)\.addEventListener\("click", \(\) => \{\s*if \(!runFactCheck\(\{ announceTransition: false \}\)\) return;/
  );
  assert.match(css, /#copyBtn:disabled, #downloadBtn:disabled \{/);
  assert.match(app, /btn\.disabled = !allowed;/);
  assert.match(app, /btn\.setAttribute\("aria-describedby", "factCheck"\)/);
  assert.doesNotMatch(html, /id="factCheck"[^>]*role="status"/);
});
