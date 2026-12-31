import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const north = css.slice(css.indexOf("North character adaptation"));

test("north layer exists and brand mark carries the character", () => {
  assert.ok(north.length > 0, "north adaptation layer present");
  assert.match(north, /\.site-header h1 \{ font-size: 26px; letter-spacing: -0\.03em; \}/);
  assert.match(html, /class="brand-mark" src="assets\/briefhands-logo-mark\.png"/);
  assert.doesNotMatch(css, /\.brand-mark \{[^}]*object-fit: cover/);
});

test("header nav is a thin line, separated from intro and tabs", () => {
  assert.match(north, /header\.site-header \{\s+background: transparent; border: 0;/);
  assert.match(north, /\.site-header \.nav-bar \{[^}]*border-bottom: 1px solid var\(--mist-hover\);/s);
  assert.match(north, /\.intro-panel \{\s+background: transparent; border: 0;/);
  const header = html.match(/<header class="app-header site-header">([\s\S]*?)<\/header>/);
  assert.doesNotMatch(header[1], /tagline|tabbar|data-tab/);
  assert.doesNotMatch(html, /profile|log ?in|sign ?in/i);
});

test("stage hierarchy is one left axis with big title and small step label", () => {
  assert.match(north, /\.intro-copy \{ display: block;/);
  assert.match(north, /\.step-line \{[^}]*font-size: 12px; letter-spacing: 0\.14em; text-transform: uppercase;/s);
  assert.match(north, /h2 \{[^}]*clamp\(36px, 6vw, 52px\)[^}]*letter-spacing: -0\.035em; color: var\(--ink-dark\);/s);
});

test("pill only for the main action and the floating menu", () => {
  assert.match(north, /\.site-header \.text-size-control \{[^}]*border-radius: var\(--r-tap\);/s);
  assert.match(north, /\.big-action \{ border-radius: var\(--r-pill\); \}/);
  assert.match(north, /\.big-action\.secondary, \.big-action\.danger \{ border-radius: var\(--r-tap\); \}/);
  assert.match(north, /@media \(max-width: 700px\) \{[\s\S]*\.intro-panel \.tabbar \{[^}]*border-radius: var\(--r-pill\);/);
  assert.equal((css.match(/box-shadow:/g) || []).length, 2, "floating menu and sticky confirm-all bar only");
});

test("calm borders, tap targets, navy focus, functional colours stay", () => {
  assert.match(north, /\.sample-panel \{ border: 1px solid var\(--mist-hover\);/);
  assert.match(north, /\.fact \{ border: 1px solid var\(--stone\); \}/);
  assert.match(north, /\.fact\.confirmed \{ border: 2px solid var\(--green\); \}/);
  assert.match(north, /\.text-size-control button \{[^}]*min-height: 48px; min-width: 48px;/s);
  assert.match(css, /:focus-visible \{\s+outline: 3px solid var\(--ink\); outline-offset: 3px;/);
  for (const token of ["--turquoise:", "--ink:", "--yellow:", "--green:", "--red:"]) {
    assert.match(css, new RegExp(token.replace("-", "\\-")));
  }
  assert.match(html, /Now/);
  assert.match(html, /Locked/);
});
