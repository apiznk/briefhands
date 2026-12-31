import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("v6 warm ground with v4 functional colour tokens are present and old palette is gone", () => {
  for (const hex of [
    "#f7f3ec",
    "#1d3557",
    "#0e9594",
    "#076b6a",
    "#f2b705",
    "#9a5b00",
    "#146c2e",
    "#b3261e",
    "#111111",
    "#6f675c",
  ]) {
    assert.match(css.toLowerCase(), new RegExp(hex), hex);
  }
  assert.doesNotMatch(
    `${css}\n${html}\n${app}`.toLowerCase(),
    /coral|#e4572e|#0b5fa5|#084a82|#10202e|#33485c|#b9cdd9|#b8860b|#2a9d8f|#1f7669|#ff3b30/
  );
});

test("status is never colour alone in the v6 app", () => {
  assert.match(html, /Your sign/);
  assert.match(html, /Recording/);
  assert.match(html, /Stop recording/);
  assert.match(app, /chip-hand/);
  assert.match(app, /Risk: check carefully/);
  assert.match(app, /CHECK_CIRCLE_SVG\} Confirmed/);
  assert.match(app, /"Done"/);
  assert.match(app, /"Now"/);
  assert.match(app, /Selected/);
});

test("large targets, single navy focus, and reduced motion stay locked", () => {
  assert.match(css, /\.door \{[^}]*min-height: 232px/s);
  assert.match(css, /\.confirm-btn \{[^}]*min-height: 68px/s);
  assert.match(css, /button \{[^}]*min-height: 56px/s);
  assert.match(css, /:focus-visible \{[^}]*outline: 3px solid var\(--ink\); outline-offset: 3px;/s);
  assert.doesNotMatch(css, /:focus-visible \{[^}]*box-shadow/s);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.rec-dot \{[^}]*animation: recording-pulse/s);
});

test("v6 signing frame, honest wait, radius and shadow by job", () => {
  assert.match(css, /--paper: #f7f3ec/);
  assert.match(css, /\.door::before/);
  assert.match(css, /border-color: var\(--turquoise\)/);
  assert.doesNotMatch(html + app, /aria-valuenow/);
  assert.doesNotMatch(app, /Math\.exp\(-seconds/);
  assert.match(html, /We do not show a percent/);
  assert.equal((css.match(/box-shadow:/g) || []).length, 2, "floating menu and sticky confirm-all bar only");
  assert.match(css, /--r-tag: 6px; --r-tap: 14px; --r-container: 18px; --r-pill: 999px;/);
  assert.doesNotMatch(css, /--r-input|--r-choice|--r-fact|--r-sign/);
  assert.doesNotMatch(css, /(^|\n)select \{/); // sample dropdown removed, cards run directly
  assert.match(css, /\.confirm-btn \{[^}]*border-radius: var\(--r-tap\);/s);
  assert.match(css, /\.big-action\.secondary, \.big-action\.danger \{ border-radius: var\(--r-tap\); \}/);
  assert.match(app, /"Yes, this is right"/);
  assert.doesNotMatch(app, /Confirm: this is right/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(html, /Logo supplied by Sumadi, white on turquoise variant/);
  assert.match(html, /assets\/briefhands-logo-mark\.png/);
  assert.match(html, /assets\/briefhands-favicon-32\.png/);
});
