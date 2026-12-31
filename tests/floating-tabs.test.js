import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("four progress tabs start locked in order", () => {
  for (const tab of ["sign", "text", "facts", "draft"]) {
    assert.match(html, new RegExp(`data-tab="${tab}"`));
  }
  assert.equal((html.match(/class="tab locked"/g) || []).length, 3);
  assert.match(app, /TAB_ORDER = \["sign", "text", "facts", "draft"\]/);
  assert.match(app, /tab\.disabled = locked/);
});

test("phone tabs float at the bottom with content room", () => {
  assert.match(css, /@media \(max-width: 700px\)/);
  assert.match(css, /\.tabbar \{\s+position: fixed;/);
  assert.match(css, /body \{ padding-bottom: 8\.5rem; \}/);
});

test("please wait screen says it is alive", () => {
  assert.match(html, /Please wait, reading your signs/);
  assert.match(html, /20 to 40 seconds/);
  assert.match(html, /Keep this page open/);
  assert.match(app, /function startWait\(\)/);
  assert.match(html, /waitProgress/);
  assert.doesNotMatch(html + app, /aria-valuenow/);
});

test("one stage one screen, sample labelled, no send button", () => {
  assert.match(html, /id="stepText"[^>]*hidden/);
  assert.match(html, /Try a sample/);
  assert.doesNotMatch(html, />Send</);
  assert.match(app, /unlockTo\("text"\)/);
  assert.match(app, /unlockTo\("facts"/);
  assert.match(app, /unlockTo\("draft"/);
});
