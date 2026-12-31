import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("nav header holds only logo, wordmark, and text size", () => {
  const header = html.match(/<header class="app-header site-header">([\s\S]*?)<\/header>/);
  assert.ok(header, "site header exists");
  const inside = header[1];
  assert.ok(inside.indexOf("brand-mark") < inside.indexOf("text-size"));
  assert.doesNotMatch(inside, /tagline|limits|mode-line|tabbar|data-tab/);
});

test("tagline block and process tabs sit in their own panel below the header", () => {
  const panel = html.match(/<\/header>\s*<section class="intro-panel"[^>]*>([\s\S]*?)<\/section>/);
  assert.ok(panel, "intro panel directly below header");
  const inside = panel[1];
  assert.ok(inside.indexOf("intro-copy") < inside.indexOf('class="tabbar"'));
  assert.match(inside, /Sign it\. Check the facts\. Send it yourself\./);
  assert.doesNotMatch(inside, /Not an interpreter/);
  assert.match(html, /limits-note">Please note[\s\S]*?class="sample-panel"/);
  assert.match(inside, /id="modeBadge"/);
  for (const tab of ["sign", "text", "facts", "draft"]) {
    assert.match(inside, new RegExp(`data-tab="${tab}"`));
  }
  assert.equal((inside.match(/class="tab locked"/g) || []).length, 3);
  assert.match(css, /\.intro-panel \{/);
  assert.match(css, /header\.site-header \{ margin-bottom: var\(--s4\); \}/);
});

test("logo image is only scaled down, never cropped or redrawn", () => {
  assert.match(html, /class="brand-mark" src="assets\/briefhands-logo-mark\.png"/);
  assert.match(css, /\.site-header \.brand-mark \{ width: 44px; height: 44px; object-fit: contain; \}/);
  assert.match(css, /\.site-header \.brand-mark \{ width: 38px; height: 38px; \}/);
  assert.doesNotMatch(css, /\.brand-mark \{[^}]*object-fit: cover/);
});

test("no fake menu, profile icon, or login in the nav header", () => {
  assert.doesNotMatch(html, /profile|log ?in|sign ?in/i);
});

test("phone header stays compact and tabs still float", () => {
  assert.match(css, /\.tabbar \{\s+position: fixed;/);
  assert.match(css, /\.site-header \.text-size-label \{ display: none; \}/);
  assert.match(css, /\.intro-copy \{ display: block; padding: var\(--s3\) var\(--s4\) var\(--s4\); \}/);
});
