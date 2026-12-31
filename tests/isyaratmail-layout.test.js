import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const choices = readFileSync(new URL("../src/factChoices.js", import.meta.url), "utf8");

test("text size control A- A+ scales app reading text", () => {
  assert.match(html, /id="textSmallerBtn"[^>]*>A-</);
  assert.match(html, /id="textLargerBtn"[^>]*>A\+</);
  assert.match(html, /id="textSizeValue"/);
  assert.match(app, /TEXT_SCALES = \[0\.9, 1, 1\.12, 1\.25\]/);
  assert.match(app, /setProperty\("--text-scale"/);
  assert.match(css, /body \{ font-size: calc\(17px \* var\(--text-scale\)\)/);
  assert.match(css, /\.fact \.fact-q \{ font-size: calc\(20px \* var\(--text-scale\)\)/);
});

test("quick sample templates are the only labelled sample path", () => {
  assert.match(html, /class="sample-panel"/);
  assert.match(html, /Quick sample templates\. Tap one/);
  assert.match(html, /id="quickTemplates"/);
  assert.match(html, /class="panel-tag">Sample</);
  // No redundant dropdown or separate Use sample button repeating the
  // same choice. Tapping a card runs that sample directly.
  assert.doesNotMatch(html, /Or choose|id="scenario"|id="sampleBtn"|<select/);
  assert.doesNotMatch(app, /scenarioSelect|sampleBtn/);
  assert.doesNotMatch(css, /\.sample-row|\.sample-or/);
  assert.match(app, /quick-template/);
  assert.match(app, /btn\.addEventListener\("click", \(\) => runSample\(scenario, btn\)\)/);
  assert.match(app, /async function runSample\(scenario, btn\)/);
  assert.match(app, /transcribeMock\(scenario\.id\)/);
});

test("recipient choices read as contacts to tap", () => {
  assert.match(choices, /label: "Tap a contact"/);
  assert.match(app, /contact-choice/);
  assert.match(app, /contact-avatar/);
  assert.match(css, /\.contact-row/);
});

test("no borrowed send promise or manual email form", () => {
  assert.doesNotMatch(html, /Kirim Email|IsyaratMail|BISINDO/);
  assert.doesNotMatch(html, />\s*Send\s*</);
  assert.match(html, /No send button\. You send it yourself/);
});
