import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("audit 1 and 2 focus lands on replacements and new panels", () => {
  assert.match(app, /querySelectorAll\("\.confirm-btn"\)\s*\[index\]\?\.focus/);
  assert.match(app, /querySelectorAll\("\.chip"\)\[index\]\?\.focus/);
  for (const id of [
    "step1-h",
    "step2-h",
    "step3-h",
    "yourWordsHeading",
    "cameraDeniedHeading",
    "recordedPanel",
  ]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*tabindex="-1"`), id);
  }
  for (const id of [
    "yourWordsHeading",
    "step2-h",
    "step3-h",
    "step1-h",
    "cameraDeniedHeading",
    "startRecBtn",
    "stopRecBtn",
    "recordedPanel",
    "uploadTranscribeBtn",
  ]) {
    assert.match(app, new RegExp(`focusById\\("${id}"\\)`), id);
  }
});

test("audit 3 fact typing updates in place and keeps the caret", () => {
  const handler = app.match(
    /input\.addEventListener\("input", \(\) => \{([\s\S]*?)\n  \}\);/
  )?.[1];
  assert.ok(handler, "fact input handler exists");
  assert.match(handler, /refreshCard\(\);/);
  assert.match(handler, /updateGate\(\);/);
  assert.doesNotMatch(handler, /renderFacts\(\)|setSelectionRange|mine\.focus/);
});

test("audit 4 and 5 fact labels, names, descriptions, and invalid state connect", () => {
  assert.match(app, /document\.createElement\("label"\)/);
  assert.match(app, /q\.htmlFor = inputId/);
  assert.match(app, /input\.id = inputId/);
  assert.match(app, /\(required\)/);
  assert.match(app, /you can leave this empty/);
  assert.match(app, /`Confirm: \$\{fact\.label\} is right`/);
  assert.match(app, /`Confirmed: \$\{fact\.label\}`/);
  assert.match(app, /describedBy\.push\(`fact-risk-\$\{index\}`\)/);
  assert.match(app, /describedBy\.push\("gateMessage"\)/);
  assert.match(app, /input\.setAttribute\("aria-invalid", "true"\)/);
  assert.match(app, /input\.removeAttribute\("aria-invalid"\)/);
  assert.match(
    app,
    /\$\("draftSubject"\)\.setAttribute\("aria-describedby", "factCheck"\)/
  );
  assert.match(
    app,
    /\$\("draftBody"\)\.setAttribute\("aria-describedby", "factCheck"\)/
  );
  assert.match(app, /\$\("draftBody"\)\.removeAttribute\("aria-describedby"\)/);
});

test("audit 6 mobile tab state words stay visible", () => {
  assert.doesNotMatch(css, /\.tab-state \{ display: none; \}/);
  assert.match(css, /\.tab \.tab-state \{ display: inline;/);
  assert.match(html, /<span class="tab-state">Locked<\/span>/);
});
