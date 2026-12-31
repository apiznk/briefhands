import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("audit 7 one short status live region, busy state, light hint change only", () => {
  assert.match(html, /id="appStatus"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  for (const message of [
    "Camera is off",
    "Your words are ready",
    "Copied",
    "Recording",
    "Recording stopped",
    "Recording deleted",
    "Cleared",
  ]) {
    assert.match(app, new RegExp(`announce\\("${message}"\\)`), message);
  }
  assert.match(app, /Your message is ready\. Copy and Save as file are unlocked\./);
  assert.equal((app.match(/setAttribute\("aria-busy", "true"\)/g) || []).length, 2);
  assert.equal((app.match(/removeAttribute\("aria-busy"\)/g) || []).length, 2);
  assert.match(app, /if \(state\.lastLightHint === text\) return;/);
  assert.match(app, /state\.lastLightHint = text;/);
});

test("audit 8 gate Risk and Confirmed use locked SVG shapes safely", () => {
  assert.match(app, /msg\.innerHTML = `\$\{CHECK_CIRCLE_SVG\}Confirmed:/);
  assert.match(app, /`\$\{CHECK_CIRCLE_SVG\}Confirmed: no new facts were added\.`/);
  assert.match(app, /`\$\{TRIANGLE_SVG\}Risk: not in your facts:/);
  assert.match(app, /escapeHtml\(result\.addedFacts\.join\(", "\)\)/);
  assert.match(app, /\\u25B2 Check:/);
  assert.doesNotMatch(app, /\\u2713 Confirmed:/);
  assert.doesNotMatch(app, /\\u25B2 Risk:/);
  assert.match(css, /\.gate svg \{/);
});

test("audit 9 Clear everything is navy outline, red stays Recording and Risk", () => {
  const clear = css.match(/\.clear \{([^}]*)\}/)?.[1];
  assert.ok(clear);
  assert.match(clear, /color: var\(--ink\)/);
  assert.match(clear, /border-color: var\(--ink\)/);
  assert.doesNotMatch(clear, /--red/);
  assert.match(html, /Clear everything/);
});

test("audit 10 all JS scrolling respects reduced motion", () => {
  assert.match(app, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
  assert.match(app, /\? "auto"\s*:\s*"smooth"/);
  assert.match(app, /el\.scrollIntoView\(\{ behavior: scrollBehavior\(\) \}\)/);
  assert.match(app, /window\.scrollTo\(\{ top: 0, behavior: scrollBehavior\(\) \}\)/);
  assert.doesNotMatch(app, /behavior: "smooth"/);
});

test("audit 11 videos are named and caption copy is honest", () => {
  assert.match(html, /id="uploadPreview"[^>]*aria-label="Your uploaded video"/);
  assert.match(html, /id="cameraPreview"[^>]*aria-label="Camera preview"/);
  assert.match(html, /id="recordedPreview"[^>]*aria-label="Your recorded video"/);
  assert.match(html, /Captions for demo videos are not available yet\./);
  assert.doesNotMatch(html, /will have captions/);
  assert.match(app, /\$\("uploadPreview"\)\.setAttribute\("aria-describedby", "phrases"\)/);
});

test("audit 12 chip confidence and edit input names carry context", () => {
  assert.match(app, /percent sure/);
  assert.match(app, /Check this part\./);
  assert.match(app, /input\.setAttribute\("aria-label", `Fix this part: \$\{phrase\.text\}`\)/);
});

test("audit 13 demo badge has no stale live date", () => {
  // Badge is now dynamic: live only when the proxy healthz says so.
  assert.match(html, /id="modeBadge"/);
  assert.doesNotMatch(html, /16 Dec 2026|Real transcription starts/);
});
