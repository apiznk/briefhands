import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const layer = css.slice(css.indexOf("North plus 4 jurus"));

test("one font family only, hierarchy by size weight spacing tracking", () => {
  const families = [...css.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(families.length >= 1);
  assert.deepEqual([...new Set(families)], [
    'system-ui, -apple-system, "Segoe UI", sans-serif',
  ]);
  const codeOnly = (css + html + app).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(codeOnly, /Georgia|Times New Roman|monospace|ui-monospace|(?<!sans-)\bserif\b/i);
  assert.doesNotMatch(html, /fonts\.googleapis|@font-face/i);
  assert.doesNotMatch(css, /@font-face/i);
});

test("weight scale is disciplined, 800 only title and primary action", () => {
  assert.match(layer, /h2 \{[^}]*font-weight: 800;/s);
  assert.match(layer, /\.big-action \{ font-weight: 800; \}/);
  assert.match(layer, /\.step-line \{[^}]*font-weight: 600;/s);
  assert.match(layer, /body \{ font-weight: 400; \}/);
  assert.match(layer, /\.lede \{ font-weight: 500; \}/);
  assert.match(layer, /\.fact \.fact-q \{[^}]*font-weight: 700;/s);
  const heavy = [...layer.matchAll(/([^{}]+)\{[^}]*font-weight: 800;[^}]*\}/g)]
    .map((m) => m[1].trim());
  assert.deepEqual(heavy, ["h2", ".big-action", ".confirm-all-btn"]);
});

test("glyphs one accent and shelby four corner motif", () => {
  assert.match(layer, /\.wordmark-brief, \.wordmark-hands \{ color: var\(--ink-dark\); \}/);
  assert.match(layer, /\.mode-line \{ color: var\(--ink-soft\);/);
  assert.match(layer, /\.step-line \{ color: var\(--ink-soft\);/);
  assert.match(layer, /\.panel-tag \{ color: var\(--ink\); background: var\(--mist\);/);
  assert.equal((html.match(/class="corner /g) || []).length, 12);
  for (const pos of ["tl", "tr", "bl", "br"]) {
    assert.match(layer, new RegExp(`\\.corner\\.${pos} \\{`));
  }
  assert.match(layer, /\.corner \{[^}]*border: 0 solid var\(--turquoise\);/s);
});

test("capacities fact rows with kicker status and hairlines", () => {
  assert.match(app, /fact-kicker/);
  assert.match(app, /recipient: "Who"/);
  assert.match(app, /reason: "Why"/);
  assert.match(app, /rowStatus\.textContent = fact\.confirmed/);
  assert.match(layer, /#facts \{[^}]*border-top: 2px solid var\(--ink\);/s);
  assert.match(layer, /\.fact, \.fact\.confirmed \{[^}]*grid-template-columns: 112px minmax\(0, 1fr\) auto;[^}]*border-bottom: 1px solid var\(--mist-hover\);/s);
  assert.match(layer, /\.fact-status\.confirmed \{ color: var\(--green\);/);
  assert.match(layer, /\.fact-status\.risk \{ color: var\(--red-dark\);/);
});

test("ulysses text and draft white editor sheet, no black box, no send", () => {
  assert.match(html, /id="transcriptPanel" class="editor-sheet text-editor"/);
  assert.match(html, /class="editor-sheet draft-sheet"/);
  assert.match(layer, /\.editor-sheet \{[^}]*max-width: 660px;[^}]*background: var\(--surface\);/s);
  assert.match(layer, /\.draft-sheet input\[type="text"\], \.draft-sheet textarea#draftBody \{[^}]*background: transparent;[^}]*color: var\(--ink-dark\);/s);
  assert.match(layer, /\.draft-sheet textarea#draftBody \{[^}]*font-weight: 400;[^}]*line-height: 1\.75;/s);
  assert.doesNotMatch(layer, /background: var\(--black\)/);
  assert.doesNotMatch(html, />\s*Send\s*</i);
  assert.match(html, /Sample/);
  assert.match(html, /No send button/);
});
