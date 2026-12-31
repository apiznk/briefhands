// app.js: UI wiring. Flow: sign (upload / record / sample) -> fact
// confirmation gate -> tone/draft. There is no send button anywhere in
// this product, by design. All feedback is visual; no audio cues.
//
// Accessibility redesign (15 Dec 2026): two big doors in step 1, plain
// language, phrase rows, fact rows with big confirm controls, tone
// choices shown as example sentences. Guardrail behavior is unchanged
// and enforced in guardrails.js.

import {
  transcribeMock,
  transcribeVideo,
  createProxyTransport,
  liveErrorMessage,
} from "./signSpeakClient.js";
import { MOCK_SCENARIOS, TONES, TONE_EXAMPLES } from "./mockData.js";
import { extractFacts, TEMPLATE_LABELS } from "./factExtractor.js";
import {
  confirmationGate,
  uncertainty,
  checkDraftFacts,
  annotateFact,
  safeFactsToConfirm,
  confirmAllSafeFacts,
} from "./guardrails.js";
import { generateDraft } from "./draftGenerator.js";
import { draftExportState } from "./exportGate.js";
import { transcribeFactPart } from "./signFact.js";
import {
  choiceGroupsForFact,
  selectedChoice,
  hasCustomValue,
  applyChoice,
} from "./factChoices.js";

const $ = (id) => document.getElementById(id);
const MAX_RECORD_SEC = 60;
const RING_CIRCUMFERENCE = 169.6; // 2 * pi * 27, matches styles.css

const state = {
  transcript: null,
  template: null,
  templateHint: null,
  behavior: null,
  questions: [],
  refuseMessage: null,
  facts: [],
  tone: "Warm",
  uploadUrl: null,
  uploadFile: null,
  stream: null,
  recorder: null,
  recordedChunks: [],
  recordedBlob: null,
  recordedUrl: null,
  recordTimer: null,
  lightTimer: null,
  recordStartedAt: null,
  lastLightHint: null,
  ignoreRecordingStop: false,
  exportAllowed: false,
  draftNeedsRecheck: false,
  currentTab: "sign",
  unlockedTab: 0,
  waitTimer: null,
  waitStartedAt: null,
};

const CHECK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PENCIL_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
const HAND_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11.5V6a1.5 1.5 0 0 1 3 0v4V4.5a1.5 1.5 0 0 1 3 0V10V5a1.5 1.5 0 0 1 3 0v6V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6.5 7S6 18.5 4.6 15L3 11.2c-.3-.8.2-1.6 1-1.8.6-.1 1.2.2 1.5.7L7 12.5v-1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
const CHECK_CIRCLE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8 12.5l2.6 2.6L16.5 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TRIANGLE_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L22 20H2L12 3z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 9v5M12 17.2v.3" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const STEP_ICONS = [
  HAND_SVG,
  CHECK_SVG,
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
];
const LOCK_SVG =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';

function focusById(id) {
  const el = $(id);
  if (el) el.focus({ preventScroll: true });
}

function announce(message) {
  const status = $("appStatus");
  if (!status) return;
  if (status.textContent === message) {
    status.textContent = "";
    requestAnimationFrame(() => {
      status.textContent = message;
    });
  } else {
    status.textContent = message;
  }
}

/* Text size control borrowed from IsyaratMail layout. It scales the
   reading text of the whole app, not just the header label. */
const TEXT_SCALES = [0.9, 1, 1.12, 1.25];
let textScaleIndex = 1;
try {
  const saved = Number(localStorage.getItem("briefhands-text-scale"));
  const found = TEXT_SCALES.indexOf(saved);
  if (found >= 0) textScaleIndex = found;
} catch { /* storage can be unavailable in a local file preview */ }
function applyTextScale({ announceChange = false } = {}) {
  const scale = TEXT_SCALES[textScaleIndex];
  document.documentElement.style.setProperty("--text-scale", String(scale));
  const px = Math.round(17 * scale);
  $("textSizeValue").textContent = `${px}px`;
  $("textSmallerBtn").disabled = textScaleIndex === 0;
  $("textLargerBtn").disabled = textScaleIndex === TEXT_SCALES.length - 1;
  try { localStorage.setItem("briefhands-text-scale", String(scale)); } catch { /* keep the size for this visit */ }
  if (announceChange) announce(`Text size ${px} pixels`);
}
$("textSmallerBtn").addEventListener("click", () => {
  if (textScaleIndex > 0) textScaleIndex -= 1;
  applyTextScale({ announceChange: true });
});
$("textLargerBtn").addEventListener("click", () => {
  if (textScaleIndex < TEXT_SCALES.length - 1) textScaleIndex += 1;
  applyTextScale({ announceChange: true });
});
applyTextScale();

function scrollBehavior() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}

function scrollToElement(el) {
  el.scrollIntoView({ behavior: scrollBehavior() });
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const TAB_ORDER = ["sign", "text", "facts", "draft"];
const TAB_SCREENS = { sign: "step1", text: "stepText", facts: "step2", draft: "step3" };
const TAB_ICONS = { sign: "", text: "", facts: "", draft: "" };

function updateTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    const index = TAB_ORDER.indexOf(tab.dataset.tab);
    const locked = index > state.unlockedTab;
    const done = index < state.unlockedTab;
    const active = tab.dataset.tab === state.currentTab;
    tab.classList.toggle("active", active);
    tab.classList.toggle("locked", locked);
    tab.classList.toggle("done", done);
    tab.disabled = locked;
    tab.setAttribute("aria-disabled", String(locked));
    if (active) tab.setAttribute("aria-current", "step");
    else tab.removeAttribute("aria-current");
    tab.querySelector(".tab-icon").textContent = done ? "✓" : TAB_ICONS[tab.dataset.tab];
    tab.querySelector(".tab-state").textContent = locked ? "Locked" : done ? "Done" : "Now";
  });
}

function showScreen(name, { focusId = null } = {}) {
  state.currentTab = name;
  $("waitPanel").hidden = true;
  for (const [tab, id] of Object.entries(TAB_SCREENS)) {
    $(id).hidden = tab !== name;
  }
  updateTabs();
  window.scrollTo({ top: 0, behavior: scrollBehavior() });
  if (focusId) focusById(focusId);
}

function unlockTo(name, options = {}) {
  state.unlockedTab = Math.max(state.unlockedTab, TAB_ORDER.indexOf(name));
  showScreen(name, options);
}

function relockTo(name) {
  state.unlockedTab = Math.min(state.unlockedTab, TAB_ORDER.indexOf(name));
  updateTabs();
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    if (TAB_ORDER.indexOf(tab.dataset.tab) <= state.unlockedTab) {
      showScreen(tab.dataset.tab);
    }
  });
});

function setStep(current) {
  // Compatibility for older calls. 1 Sign, 2 Facts, 3 Draft.
  const name = { 1: "sign", 2: "facts", 3: "draft" }[current] || "sign";
  if (current === 1) {
    state.unlockedTab = 0;
    showScreen("sign");
  } else {
    unlockTo(name);
  }
}

/* ---------- Please wait screen ---------- */

const WAIT_MESSAGES = [
  "Sending your video safely…",
  "Reading your signs…",
  "Still reading, hang tight…",
  "Almost there, checking the words…",
];

function startWait() {
  for (const id of Object.values(TAB_SCREENS)) $(id).hidden = true;
  $("waitPanel").hidden = false;
  state.waitStartedAt = Date.now();
  const msg = $("waitMsg");
  const elapsed = $("waitElapsed");
  const tick = () => {
    const seconds = (Date.now() - state.waitStartedAt) / 1000;
    // Honest wait: the service gives no percent, so we show elapsed
    // time and stage words only, never invented progress.
    msg.textContent = WAIT_MESSAGES[Math.min(WAIT_MESSAGES.length - 1, Math.floor(seconds / 9))];
    elapsed.textContent = `${Math.floor(seconds)} seconds so far. Usually 20 to 40 seconds.`;
  };
  tick();
  state.waitTimer = setInterval(tick, 500);
  window.scrollTo({ top: 0, behavior: scrollBehavior() });
  announce("Please wait, reading your signs");
  focusById("wait-h");
}

function stopWait() {
  if (state.waitTimer) clearInterval(state.waitTimer);
  state.waitTimer = null;
  $("waitPanel").hidden = true;
}

/* ---------- Live mode label ---------- */

// The badge tells the truth about this deployment: live only when the
// proxy answers healthz with a configured key. The single file preview
// has no proxy, so it reads sample mode there.
async function refreshModeBadge() {
  const badge = $("modeBadge");
  try {
    const res = await fetch("/healthz");
    const health = res.ok ? await res.json() : null;
    badge.textContent =
      health?.enabled && health?.keyConfigured
        ? "Live mode. Your video goes to Sign-Speak. Try a sample uses sample text."
        : "Sample mode. Live transcription is off here. Try a sample uses sample text.";
  } catch {
    badge.textContent =
      "Sample mode. Live transcription is not connected here. Try a sample uses sample text.";
  }
}
refreshModeBadge();

function showLiveError(error) {
  stopWait();
  showScreen("sign");
  $("liveErrorText").textContent = liveErrorMessage(error);
  $("liveError").hidden = false;
  announce("Live transcription failed");
  focusById("liveErrorSampleBtn");
}

$("liveErrorSampleBtn").addEventListener("click", () => {
  // Explicit user choice only. Live errors never fall back on their own.
  $("liveError").hidden = true;
  runSample(MOCK_SCENARIOS[0], quickTemplateButtons[0]);
});

/* ---------- Sample door ---------- */

// The three quick template cards are the only sample path. Tapping a
// card runs that labelled sample straight away, no dropdown and no
// separate Use sample button repeating the same choice.
async function runSample(scenario, btn) {
  $("liveError").hidden = true;
  for (const other of quickTemplateButtons) {
    other.disabled = true;
    other.setAttribute("aria-pressed", String(other === btn));
  }
  btn?.setAttribute("aria-busy", "true");
  let done = false;
  startWait();
  try {
    state.templateHint = scenario?.template ?? null;
    state.transcript = await transcribeMock(scenario.id);
    renderTranscript();
    done = true;
  } catch (error) {
    stopWait();
    showScreen("sign");
    throw error;
  } finally {
    for (const other of quickTemplateButtons) other.disabled = false;
    btn?.removeAttribute("aria-busy");
    if (!done) btn?.focus({ preventScroll: true });
  }
}

const QUICK_TEMPLATE_HINTS = {
  "meeting-change": "Move a meeting",
  "access-request": "Ask for captions",
  "follow-up": "Chase a reply",
};
const quickTemplateButtons = [];
for (const scenario of MOCK_SCENARIOS) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "quick-template";
  btn.dataset.scenario = scenario.id;
  btn.setAttribute("aria-pressed", "false");
  btn.setAttribute("aria-label", `Use sample template: ${scenario.title.replace(/^Scenario [A-C]: /, "")}`);
  const name = document.createElement("span");
  name.className = "quick-template-name";
  name.textContent = scenario.title.replace(/^Scenario [A-C]: /, "");
  const hint = document.createElement("span");
  hint.className = "quick-template-hint";
  hint.textContent = QUICK_TEMPLATE_HINTS[scenario.id] || "Sample text";
  btn.append(name, hint);
  btn.addEventListener("click", () => runSample(scenario, btn));
  quickTemplateButtons.push(btn);
  $("quickTemplates").appendChild(btn);
}


/* ---------- Upload door ---------- */

$("uploadDoor").addEventListener("click", () => $("videoFile").click());

$("videoFile").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  state.uploadFile = file;
  if (state.uploadUrl) URL.revokeObjectURL(state.uploadUrl);
  state.uploadUrl = URL.createObjectURL(file);
  const preview = $("uploadPreview");
  preview.src = state.uploadUrl;
  $("recordPanel").hidden = true;
  $("uploadPanel").hidden = false;
  focusById("uploadTranscribeBtn");
});

$("uploadTranscribeBtn").addEventListener("click", async () => {
  await runLiveTranscription($("uploadTranscribeBtn"), state.uploadFile);
});

/* ---------- Record door ---------- */

$("recordDoor").addEventListener("click", async () => {
  $("uploadPanel").hidden = true;
  $("recordPanel").hidden = false;
  $("recordedPanel").hidden = true;
  await openCamera();
});

async function openCamera() {
  stopCamera();
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false,
    });
  } catch {
    // Permission denied or no camera: calm message, other doors stay open.
    $("cameraStage").hidden = true;
    $("cameraDenied").hidden = false;
    announce("Camera is off");
    focusById("cameraDeniedHeading");
    return;
  }
  $("cameraDenied").hidden = true;
  $("cameraStage").hidden = false;
  $("cameraPreview").srcObject = state.stream;
  $("cameraPreview").play().catch(() => {});
  $("startRecBtn").hidden = false;
  $("stopRecBtn").hidden = true;
  resetTimer();
  startLightCheck();
  focusById("startRecBtn");
}

function stopCamera() {
  if (state.lightTimer) clearInterval(state.lightTimer);
  state.lightTimer = null;
  if (state.stream) {
    for (const track of state.stream.getTracks()) track.stop();
    state.stream = null;
  }
  $("cameraPreview").srcObject = null;
}

// Simple visual lighting hint: sample frame brightness, say it in words.
function startLightCheck() {
  const video = $("cameraPreview");
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 24;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const hint = $("lightHint");
  state.lastLightHint = null;
  hint.textContent = "";
  hint.className = "light-hint";
  const setHint = (text, className) => {
    if (state.lastLightHint === text) return;
    state.lastLightHint = text;
    hint.textContent = text;
    hint.className = className;
  };
  const check = () => {
    if (!state.stream || video.readyState < 2) return;
    try {
      ctx.drawImage(video, 0, 0, 32, 24);
      const data = ctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4)
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const avg = sum / (data.length / 4);
      if (avg < 55) {
        setHint("Too dark. Face the light.", "light-hint bad");
      } else {
        setHint("Good light.", "light-hint good");
      }
    } catch {
      setHint("Face the light.", "light-hint");
    }
  };
  check();
  state.lightTimer = setInterval(check, 1200);
}

function resetTimer() {
  $("timerText").textContent = "0:00";
  $("timerProgress").style.strokeDashoffset = String(RING_CIRCUMFERENCE);
}

function tickTimer() {
  const elapsed = (Date.now() - state.recordStartedAt) / 1000;
  const shown = Math.min(elapsed, MAX_RECORD_SEC);
  const m = Math.floor(shown / 60);
  const s = Math.floor(shown % 60);
  $("timerText").textContent = `${m}:${String(s).padStart(2, "0")}`;
  $("timerProgress").style.strokeDashoffset = String(
    RING_CIRCUMFERENCE * (1 - shown / MAX_RECORD_SEC)
  );
  if (elapsed >= MAX_RECORD_SEC) stopRecording();
}

$("startRecBtn").addEventListener("click", () => {
  if (!state.stream || typeof MediaRecorder === "undefined") return;
  deleteRecording();
  state.recordedChunks = [];
  const mime = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((t) =>
    MediaRecorder.isTypeSupported(t)
  );
  state.recorder = new MediaRecorder(state.stream, mime ? { mimeType: mime } : undefined);
  state.recorder.addEventListener("dataavailable", (e) => {
    if (e.data.size > 0) state.recordedChunks.push(e.data);
  });
  state.recorder.addEventListener("stop", onRecordingStopped);
  state.recorder.start();
  state.recordStartedAt = Date.now();
  $("startRecBtn").hidden = true;
  $("stopRecBtn").hidden = false;
  $("recBadge").hidden = false;
  announce("Recording");
  focusById("stopRecBtn");
  resetTimer();
  state.recordTimer = setInterval(tickTimer, 200);
});

$("stopRecBtn").addEventListener("click", stopRecording);

function stopRecording() {
  if (state.recordTimer) clearInterval(state.recordTimer);
  state.recordTimer = null;
  if (state.recorder && state.recorder.state !== "inactive") state.recorder.stop();
}

function onRecordingStopped() {
  if (state.ignoreRecordingStop) {
    state.ignoreRecordingStop = false;
    state.recordedChunks = [];
    return;
  }
  announce("Recording stopped");
  const moveFocus =
    document.activeElement === $("stopRecBtn") ||
    document.activeElement === document.body;
  $("recBadge").hidden = true;
  $("stopRecBtn").hidden = true;
  const type = state.recordedChunks[0]?.type || "video/webm";
  state.recordedBlob = new Blob(state.recordedChunks, { type });
  state.recordedChunks = [];
  state.recordedUrl = URL.createObjectURL(state.recordedBlob);
  $("recordedPreview").src = state.recordedUrl;
  $("recordPrivacy").innerHTML =
    `<span class="lock" aria-hidden="true">${LOCK_SVG}</span> Sent to Sign-Speak to get the text. Deleted from this device after.`;
  $("cameraStage").hidden = true;
  $("recordedPanel").hidden = false;
  stopCamera();
  if (moveFocus) focusById("recordedPanel");
}

// The temporary recording lives in memory only. Deleting drops the blob
// and revokes its object URL so nothing playable remains.
function deleteRecording() {
  if (state.recordedUrl) URL.revokeObjectURL(state.recordedUrl);
  state.recordedUrl = null;
  state.recordedBlob = null;
  state.recordedChunks = [];
  const preview = $("recordedPreview");
  preview.pause();
  preview.removeAttribute("src");
  preview.removeAttribute("aria-describedby");
  preview.load();
}

$("retakeBtn").addEventListener("click", async () => {
  deleteRecording();
  $("recordedPanel").hidden = true;
  await openCamera();
  if (!$("cameraStage").hidden) announce("Recording deleted");
});

$("recordTranscribeBtn").addEventListener("click", async () => {
  const ok = await runLiveTranscription($("recordTranscribeBtn"), state.recordedBlob);
  if (!ok) return; // keep the recording so the user can retry live
  // Privacy promise kept in code: recording deleted after transcription.
  deleteRecording();
  $("recordedPreview").hidden = true;
  $("recordPrivacy").textContent = "Recording deleted.";
  announce("Recording deleted");
  $("retakeBtn").hidden = true;
  $("recordTranscribeBtn").hidden = true;
});

/* ---------- Transcription: live for your video, sample only by choice ---------- */

async function runLiveTranscription(btn, blob) {
  if (!blob) {
    showLiveError(new Error("live_unreachable"));
    return false;
  }
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  const old = btn.textContent;
  btn.textContent = "Working...";
  $("liveError").hidden = true;
  startWait();
  try {
    state.templateHint = null;
    state.transcript = await transcribeVideo(blob, {
      transport: createProxyTransport(),
    });
    renderTranscript();
    return true;
  } catch (error) {
    // Plain error, no silent sample fallback. The user chooses next.
    showLiveError(error);
    btn.focus({ preventScroll: true });
    return false;
  } finally {
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    btn.textContent = old;
  }
}

function renderTranscript({ focusHeading = true, scroll = true } = {}) {
  if ($("draftSubject").value.trim() || $("draftBody").value.trim()) {
    state.draftNeedsRecheck = true;
    runFactCheck({ announceTransition: false });
  }
  const t = state.transcript;
  $("transcriptSource").textContent =
    t.source === "sign-speak"
      ? "Live result from Sign-Speak. This is your video."
      : "Sample text. This is not your video.";
  const box = $("phrases");
  box.innerHTML = "";
  t.phrases.forEach((phrase, index) => box.appendChild(phraseChip(phrase, index)));

  const u = uncertainty(t);
  const banner = $("uncertaintyBanner");
  if (u.level === "low") {
    banner.hidden = false;
    banner.innerHTML = "\u25B2 Check: some parts may be wrong. Look at the Check parts.";
  } else {
    banner.hidden = true;
  }
  $("transcriptPanel").hidden = false;
  $("uploadPreview").setAttribute("aria-describedby", "phrases");
  $("recordedPreview").setAttribute("aria-describedby", "phrases");
  $("toFactsBtn").disabled = false;
  stopWait();
  unlockTo("text");
  if (focusHeading) announce("Your words are ready");
  if (focusHeading) focusById("yourWordsHeading");
}

function phraseChip(phrase, index) {
  const low = phrase.confidence !== null && phrase.confidence < 0.75;
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip" + (low ? " low" : "");
  const confidenceText =
    phrase.confidence === null
      ? ""
      : `. ${Math.round(phrase.confidence * 100)} percent sure`;
  chip.setAttribute(
    "aria-label",
    `Fix this part: ${phrase.text}${confidenceText}${low ? ". Check this part." : ""}`
  );

  const hand = document.createElement("span");
  hand.className = "chip-hand";
  hand.setAttribute("aria-hidden", "true");
  hand.innerHTML = HAND_SVG;
  chip.appendChild(hand);

  if (low) {
    const warn = document.createElement("span");
    warn.className = "chip-warn";
    warn.setAttribute("aria-hidden", "true");
    warn.textContent = "\u25B2";
    chip.appendChild(warn);
  }
  const text = document.createElement("span");
  text.className = "chip-text";
  text.textContent = phrase.text;
  chip.appendChild(text);

  if (low) {
    const label = document.createElement("span");
    label.className = "chip-check-label";
    label.textContent = "Check";
    chip.appendChild(label);
  }
  const conf = document.createElement("span");
  conf.className = "chip-conf";
  conf.textContent =
    phrase.confidence === null ? "" : `${Math.round(phrase.confidence * 100)}%`;
  chip.appendChild(conf);

  const edit = document.createElement("span");
  edit.className = "chip-edit";
  edit.setAttribute("aria-hidden", "true");
  edit.innerHTML = PENCIL_SVG;
  chip.appendChild(edit);

  chip.addEventListener("click", () => editChip(chip, phrase, index));
  return chip;
}

function editChip(chip, phrase, index) {
  const row = document.createElement("div");
  row.className = "chip-edit-row";
  const input = document.createElement("input");
  input.type = "text";
  input.value = phrase.text;
  input.setAttribute("aria-label", `Fix this part: ${phrase.text}`);
  const done = document.createElement("button");
  done.type = "button";
  done.className = "big-action";
  done.textContent = "Done";
  const finish = () => {
    phrase.text = input.value.trim() || phrase.text;
    // User correction wins; confidence no longer applies to edited text.
    phrase.confidence = null;
    state.transcript.fullText = state.transcript.phrases.map((p) => p.text).join(" ");
    renderTranscript({ focusHeading: false, scroll: false });
    relockTo("text");
    $("phrases").querySelectorAll(".chip")[index]?.focus({ preventScroll: true });
  };
  done.addEventListener("click", finish);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish();
  });
  row.append(input, done);
  chip.replaceWith(row);
  input.focus();
  input.select();
}

/* ---------- Step 2: fact rows ---------- */

$("toFactsBtn").addEventListener("click", () => {
  state.transcript.fullText = state.transcript.phrases.map((p) => p.text).join(" ");
  const result = extractFacts(state.transcript, state.templateHint);
  state.template = result.template;
  state.behavior = result.behavior || "extract";
  state.questions = result.questions || [];
  state.refuseMessage = result.refuseMessage || null;
  state.facts = result.facts;
  state.draftNeedsRecheck = false;
  $("templateLabel").textContent = TEMPLATE_LABELS[state.template];
  renderFacts();
  unlockTo("facts");
  focusById("step2-h");
});

function renderFacts() {
  const refuseBox = $("refuseBox");
  const clarifyBox = $("clarifyBox");
  if (state.behavior === "refuse-honest") {
    refuseBox.textContent =
      state.refuseMessage ||
      "Briefhands cannot draft this one. It only drafts work messages.";
    refuseBox.hidden = false;
  } else {
    refuseBox.hidden = true;
    refuseBox.textContent = "";
  }
  if (state.behavior === "ask-clarification" && state.questions.length) {
    clarifyBox.innerHTML = "";
    const head = document.createElement("p");
    head.textContent = "Before you confirm, check these:";
    const list = document.createElement("ul");
    for (const question of state.questions) {
      const item = document.createElement("li");
      item.textContent = question.ask;
      list.appendChild(item);
    }
    clarifyBox.append(head, list);
    clarifyBox.hidden = false;
  } else {
    clarifyBox.hidden = true;
    clarifyBox.innerHTML = "";
  }
  const box = $("facts");
  box.innerHTML = "";
  state.facts.forEach((fact, index) => box.appendChild(factCard(fact, index)));
  updateGate();
}

function factCard(fact, index) {
  const card = document.createElement("div");
  card.className = "fact fact-row" + (fact.confirmed ? " confirmed" : "");
  card.dataset.factIndex = String(index);
  card.dataset.factId = fact.id;
  const kicker = document.createElement("span");
  kicker.className = "fact-kicker";
  kicker.setAttribute("aria-hidden", "true");
  kicker.textContent = {
    recipient: "Who",
    reason: "Why",
    why: "Why",
    current: "When",
    when: "When",
    deadline: "When",
    commitment: "Next",
    next_step: "Next",
  }[fact.id] || "What";
  const main = document.createElement("div");
  main.className = "fact-main";
  const rowStatus = document.createElement("span");
  rowStatus.className = "fact-status";
  rowStatus.setAttribute("aria-hidden", "true");
  card.append(kicker, main, rowStatus);

  const inputId = `fact-input-${index}`;
  const riskId = `fact-risk-${index}`;
  const q = document.createElement("label");
  q.className = "fact-q";
  q.htmlFor = inputId;
  q.textContent = fact.label;
  const status = document.createElement("span");
  if (fact.required) {
    status.className = "sr-only";
    status.textContent = " (required)";
  } else {
    status.textContent = " (you can leave this empty)";
  }
  q.appendChild(status);
  main.appendChild(q);

  let risk = null;
  const refreshRisk = () => {
    if (fact.highRisk) {
      if (!risk) {
        risk = document.createElement("span");
        risk.id = riskId;
        risk.className = "risk";
        q.after(risk);
      }
      risk.innerHTML = `${TRIANGLE_SVG} Risk: check carefully, ${fact.riskKinds.join(", ")}`;
    } else if (risk) {
      risk.remove();
      risk = null;
    }
  };
  refreshRisk();

  const input = document.createElement("input");
  input.id = inputId;
  input.type = "text";
  input.value = fact.value;
  input.dataset.factIndex = String(index);

  // Tap choices for facts with a small fixed set of answers. A tap only
  // rewrites the same value string the text field holds, and it
  // un-confirms the card exactly like typing does. The text field stays
  // for custom values, so the user's own words are never replaced.
  const groups = choiceGroupsForFact(fact, state.template);
  const choiceButtons = [];
  const refreshChoices = () => {
    for (const entry of choiceButtons) {
      const selected = entry.custom
        ? hasCustomValue(fact, groups)
        : selectedChoice(fact, entry.group) === entry.option.value;
      entry.btn.setAttribute("aria-pressed", String(selected));
      entry.btn.classList.toggle("selected", selected);
      entry.marker.textContent = selected ? "\u2713 Selected" : "";
    }
  };
  const setFactValue = (value) => {
    fact.value = value;
    input.value = value;
    fact.confirmed = false; // choosing un-confirms; user must re-confirm
    Object.assign(fact, annotateFact(fact));
    refreshCard();
    refreshChoices();
    updateGate();
  };
  for (const group of groups) {
    const groupBox = document.createElement("div");
    groupBox.className = "fact-choices";
    groupBox.setAttribute("role", "group");
    groupBox.setAttribute("aria-label", `${fact.label} ${group.label}`);
    const groupLabel = document.createElement("p");
    groupLabel.className = "fact-choices-label";
    groupLabel.textContent = group.label;
    groupBox.appendChild(groupLabel);
    const row = document.createElement("div");
    row.className =
      "fact-choice-row" +
      (group.id === "recipient" ? " contact-row" : "") +
      (group.id === "health-meaning" ? " meaning-row" : "");
    for (const option of group.options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "fact-choice" +
        (group.id === "recipient" ? " contact-choice" : "") +
        (group.id === "health-meaning" ? " meaning-choice" : "");
      btn.dataset.factIndex = String(index);
      btn.dataset.choiceGroup = group.id;
      btn.dataset.choiceValue = option.value;
      btn.setAttribute("aria-label", `${fact.label}: ${option.label}`);
      const name = document.createElement("span");
      name.className = "fact-choice-name";
      name.textContent = option.label;
      const marker = document.createElement("span");
      marker.className = "fact-choice-selected";
      if (group.id === "recipient") {
        const avatar = document.createElement("span");
        avatar.className = "contact-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = option.label === option.label.toUpperCase() ? option.label.slice(0, 2) : option.label.split(" ").map((word) => word[0]).join("").slice(0, 2).toUpperCase();
        const copy = document.createElement("span");
        copy.className = "contact-copy";
        copy.append(name, marker);
        btn.append(avatar, copy);
      } else {
        btn.append(name, marker);
      }
      btn.addEventListener("click", () => {
        const next = applyChoice(fact, group, option.value);
        if (next === null) return; // never guess a rewrite of free text
        setFactValue(next);
      });
      choiceButtons.push({ btn, marker, group, option, custom: false });
      row.appendChild(btn);
    }
    if (group.customLabel) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fact-choice custom" + (group.id === "recipient" ? " contact-choice" : "");
      btn.dataset.factIndex = String(index);
      btn.dataset.choiceGroup = group.id;
      btn.dataset.choiceValue = "custom";
      btn.setAttribute("aria-label", `${fact.label}: ${group.customLabel}`);
      const name = document.createElement("span");
      name.className = "fact-choice-name";
      name.textContent = group.customLabel;
      const marker = document.createElement("span");
      marker.className = "fact-choice-selected";
      if (group.id === "recipient") {
        const avatar = document.createElement("span");
        avatar.className = "contact-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = "+";
        const copy = document.createElement("span");
        copy.className = "contact-copy";
        copy.append(name, marker);
        btn.append(avatar, copy);
      } else {
        btn.append(name, marker);
      }
      btn.addEventListener("click", () => {
        // Keep the current value. Typing the replacement un-confirms.
        input.focus();
        input.select();
      });
      choiceButtons.push({ btn, marker, group, option: null, custom: true });
      row.appendChild(btn);
    }
    groupBox.appendChild(row);
    main.appendChild(groupBox);
  }
  const hasMeaningChoices = groups.some((group) => group.id === "health-meaning");
  if (!hasMeaningChoices) main.appendChild(input);

  // Sign this part: re-sign only this column, for a name after Ms., a
  // reason, a next step, or any custom fact. Record short here or
  // upload a short video. The live transcript replaces only this card
  // and stays unconfirmed. Typing above is the last resort.
  const signBtn = document.createElement("button");
  signBtn.type = "button";
  signBtn.className = "sign-part-btn";
  signBtn.dataset.factIndex = String(index);
  signBtn.setAttribute("aria-expanded", "false");
  signBtn.setAttribute("aria-controls", `sign-part-${index}`);
  signBtn.setAttribute("aria-label", `Sign this part: ${fact.label}`);
  signBtn.innerHTML = `${HAND_SVG} Sign this part <span class="sign-part-optional">optional</span>`;
  const signPanel = document.createElement("div");
  signPanel.id = `sign-part-${index}`;
  signPanel.className = "sign-part-panel";
  signPanel.hidden = true;
  const signHint = document.createElement("p");
  signHint.className = "sign-part-hint";
  signHint.textContent =
    fact.id === "recipient"
      ? "Sign the name only. If you tapped Mr., Mrs., Ms., or Dr., we keep that title."
      : "Sign only this part. The new words replace this row only, then you check them.";
  const signPreview = document.createElement("video");
  signPreview.className = "sign-part-preview";
  signPreview.muted = true;
  signPreview.playsInline = true;
  signPreview.setAttribute("aria-label", `Camera preview for ${fact.label}`);
  signPreview.hidden = true;
  const signRow = document.createElement("div");
  signRow.className = "sign-part-row";
  const signRecordBtn = document.createElement("button");
  signRecordBtn.type = "button";
  signRecordBtn.className = "secondary sign-part-action";
  signRecordBtn.textContent = "Record this part";
  signRecordBtn.setAttribute("aria-label", `Record this part: ${fact.label}`);
  const signUploadBtn = document.createElement("button");
  signUploadBtn.type = "button";
  signUploadBtn.className = "secondary sign-part-action";
  signUploadBtn.textContent = "Upload video for this part";
  signUploadBtn.setAttribute("aria-label", `Upload video for this part: ${fact.label}`);
  const signFile = document.createElement("input");
  signFile.type = "file";
  signFile.accept = "video/*";
  signFile.hidden = true;
  signFile.setAttribute("aria-label", `Choose a short video for ${fact.label}`);
  const signStatus = document.createElement("p");
  signStatus.className = "sign-part-status";
  signStatus.setAttribute("role", "status");
  signStatus.setAttribute("aria-live", "polite");
  signRow.append(signRecordBtn, signUploadBtn, signFile);
  signPanel.append(signHint, signPreview, signRow, signStatus);
  main.append(signBtn, signPanel);
  if (hasMeaningChoices) {
    // Typing stays available, below tap choices and Sign this part.
    // It is the last resort, never the main correction path.
    const typeNote = document.createElement("p");
    typeNote.className = "type-last-resort";
    typeNote.textContent = "Typing is a last resort.";
    input.setAttribute("aria-label", `Type instead, last resort: ${fact.label}`);
    main.append(typeNote, input);
  }

  let partStream = null;
  let partRecorder = null;
  let partChunks = [];
  let partTimer = null;
  const stopPartCamera = () => {
    if (partTimer) clearTimeout(partTimer);
    partTimer = null;
    if (partStream) for (const track of partStream.getTracks()) track.stop();
    partStream = null;
    signPreview.srcObject = null;
    signPreview.hidden = true;
  };
  const setSignBusy = (busy) => {
    signRecordBtn.disabled = busy;
    signUploadBtn.disabled = busy;
    signBtn.disabled = busy;
    signPanel.setAttribute("aria-busy", String(busy));
  };
  const runSignPart = async (blob) => {
    if (!blob) return;
    setSignBusy(true);
    signStatus.textContent = "Please wait, reading your signs for this part. Usually 20 to 40 seconds.";
    announce(`Please wait, reading your signs for ${fact.label}`);
    try {
      const result = await transcribeFactPart(fact, blob, {
        transcribe: (videoBlob) =>
          transcribeVideo(videoBlob, { transport: createProxyTransport() }),
      });
      setFactValue(result.fact.value);
      signStatus.textContent = "New words are in this row. Check them, then confirm.";
      announce(`New words for ${fact.label}. Check them, then confirm.`);
      // Focus the tap correction or Confirm, never the typing field.
      const meaningBtn = card.querySelector(".meaning-choice");
      (meaningBtn || confirmBtn).focus({ preventScroll: true });
    } catch (error) {
      // Plain error, old value stays, no sample fallback.
      signStatus.textContent = `${liveErrorMessage(error)} This row was not changed.`;
      announce(`Sign this part failed for ${fact.label}. This row was not changed.`);
    } finally {
      setSignBusy(false);
    }
  };
  signBtn.addEventListener("click", () => {
    const open = signPanel.hidden;
    signPanel.hidden = !open;
    signBtn.setAttribute("aria-expanded", String(open));
    if (!open) stopPartCamera();
    if (open) signRecordBtn.focus({ preventScroll: true });
  });
  signUploadBtn.addEventListener("click", () => signFile.click());
  signFile.addEventListener("change", async () => {
    const file = signFile.files[0];
    signFile.value = "";
    if (file) await runSignPart(file);
  });
  signRecordBtn.addEventListener("click", async () => {
    if (partRecorder && partRecorder.state !== "inactive") {
      partRecorder.stop();
      return;
    }
    try {
      partStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
    } catch {
      signStatus.textContent = "Camera is off. That is OK. You can upload a short video for this part.";
      announce("Camera is off");
      return;
    }
    signPreview.srcObject = partStream;
    signPreview.hidden = false;
    signPreview.play().catch(() => {});
    partChunks = [];
    const mime = ["video/webm;codecs=vp9", "video/webm", "video/mp4"].find((t) =>
      typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)
    );
    partRecorder = new MediaRecorder(partStream, mime ? { mimeType: mime } : undefined);
    partRecorder.addEventListener("dataavailable", (e) => {
      if (e.data.size > 0) partChunks.push(e.data);
    });
    partRecorder.addEventListener("stop", async () => {
      signRecordBtn.textContent = "Record this part";
      const type = partChunks[0]?.type || "video/webm";
      const blob = new Blob(partChunks, { type });
      partChunks = [];
      stopPartCamera();
      await runSignPart(blob);
    });
    partRecorder.start();
    signRecordBtn.textContent = "Stop recording";
    signStatus.textContent = "Recording this part. Sign now, then tap Stop recording.";
    announce(`Recording ${fact.label}`);
    partTimer = setTimeout(() => {
      if (partRecorder && partRecorder.state !== "inactive") partRecorder.stop();
    }, 30000);
  });

  const confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "confirm-btn";
  confirmBtn.dataset.factIndex = String(index);
  main.appendChild(confirmBtn);

  const refreshCard = () => {
    card.classList.toggle("confirmed", fact.confirmed);
    refreshRisk();
    confirmBtn.setAttribute("aria-pressed", String(fact.confirmed));
    confirmBtn.setAttribute(
      "aria-label",
      fact.confirmed
        ? `Confirmed: ${fact.label}`
        : `Confirm: ${fact.label} is right`
    );
    confirmBtn.innerHTML = fact.confirmed
      ? `${CHECK_CIRCLE_SVG} Confirmed`
      : "Yes, this is right";
    rowStatus.className = "fact-status" + (fact.confirmed ? " confirmed" : fact.highRisk ? " risk" : " todo");
    rowStatus.textContent = fact.confirmed ? "\u2713 Confirmed" : fact.highRisk ? "\u25B2 Risk" : "To confirm";
    if (fact.required && !fact.value.trim()) {
      input.setAttribute("aria-invalid", "true");
    } else {
      input.removeAttribute("aria-invalid");
    }
  };

  input.addEventListener("input", () => {
    fact.value = input.value;
    fact.confirmed = false; // editing un-confirms; user must re-confirm
    Object.assign(fact, annotateFact(fact));
    // Update this card in place so the caret and text composition stay put.
    refreshCard();
    refreshChoices();
    updateGate();
  });

  confirmBtn.addEventListener("click", () => {
    fact.confirmed = !fact.confirmed;
    renderFacts();
    $("facts")
      .querySelectorAll(".confirm-btn")
      [index]?.focus({ preventScroll: true });
  });

  refreshCard();
  refreshChoices();
  return card;
}

function updateConfirmAllSafe() {
  const button = $("confirmAllSafeBtn");
  const count = $("confirmAllSafeCount");
  if (!button || !count) return;
  const safeCount = safeFactsToConfirm(state.facts).length;
  count.textContent = String(safeCount);
  button.disabled = safeCount === 0;
  button.setAttribute(
    "aria-label",
    safeCount === 0
      ? "All safe facts confirmed"
      : `Confirm all safe facts, ${safeCount} ${safeCount === 1 ? "fact" : "facts"}`
  );
  button.firstChild.textContent =
    safeCount === 0 ? "All safe facts confirmed " : "Confirm all safe facts ";
}

$("confirmAllSafeBtn").addEventListener("click", () => {
  const result = confirmAllSafeFacts(state.facts);
  if (result.count === 0) return;
  renderFacts();
  announce(
    `${result.count} safe ${result.count === 1 ? "fact" : "facts"} confirmed. Risk facts still need your check.`
  );
  const nextRisk = state.facts.findIndex((fact) => !fact.confirmed && fact.highRisk);
  if (nextRisk >= 0) {
    $("facts").querySelectorAll(".confirm-btn")[nextRisk]?.focus({ preventScroll: true });
  } else if (!$("toToneBtn").disabled) {
    $("toToneBtn").focus({ preventScroll: true });
  } else {
    $("confirmAllSafeBtn").focus({ preventScroll: true });
  }
});

function updateGate() {
  const rawGate = confirmationGate(state.facts);
  // Refuse-honest and an empty fact sheet never open the draft, even
  // though an empty list would pass the confirmation gate on its own.
  const blocked = state.behavior === "refuse-honest" || state.facts.length === 0;
  const gate = blocked ? { ...rawGate, ok: false } : rawGate;
  if (!gate.ok) relockTo("facts");
  const msg = $("gateMessage");
  $("toToneBtn").disabled = !gate.ok;
  updateConfirmAllSafe();
  const unfinished = new Set([...gate.unconfirmed, ...gate.emptyRequired]);
  state.facts.forEach((fact, index) => {
    const input = $(`fact-input-${index}`);
    if (!input) return;
    const describedBy = [];
    if (fact.highRisk) describedBy.push(`fact-risk-${index}`);
    if (!gate.ok && unfinished.has(fact.id)) describedBy.push("gateMessage");
    if (describedBy.length) {
      input.setAttribute("aria-describedby", describedBy.join(" "));
    } else {
      input.removeAttribute("aria-describedby");
    }
    if (fact.required && !fact.value.trim()) {
      input.setAttribute("aria-invalid", "true");
    } else {
      input.removeAttribute("aria-invalid");
    }
  });
  if (gate.ok) {
    msg.innerHTML = `${CHECK_CIRCLE_SVG}Confirmed: all facts are right. You can go on.`;
    msg.className = "gate good";
  } else if (blocked) {
    msg.textContent =
      "▲ Briefhands cannot draft this one. Go back and sign a work message.";
    msg.className = "gate bad";
  } else {
    const left = gate.unconfirmed.length;
    msg.textContent =
      left > 0
        ? `\u25B2 Check: confirm every row to go on. ${left} left.`
        : "\u25B2 Check: fill in the empty rows to go on.";
    msg.className = "gate bad";
  }
  runFactCheck();
}

$("toToneBtn").addEventListener("click", () => {
  unlockTo("draft");
  focusById("step3-h");
});

/* ---------- Step 3: tone rows and draft sheet ---------- */

const tonesBox = $("tones");
for (const tone of TONES) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tone-btn";
  btn.dataset.tone = tone;
  btn.setAttribute("aria-pressed", String(tone === state.tone));
  const name = document.createElement("span");
  name.className = "tone-name";
  name.textContent = tone;
  const selected = document.createElement("span");
  selected.className = "tone-selected";
  selected.textContent = tone === state.tone ? "\u2713 Selected" : "";
  const example = document.createElement("span");
  example.className = "tone-example";
  example.textContent = `\u201C${TONE_EXAMPLES[tone]}\u201D`;
  btn.append(name, selected, example);
  btn.addEventListener("click", () => {
    state.tone = tone;
    for (const b of tonesBox.children) {
      const isSelected = b.dataset.tone === tone;
      b.setAttribute("aria-pressed", String(isSelected));
      b.querySelector(".tone-selected").textContent = isSelected
        ? "\u2713 Selected"
        : "";
    }
  });
  tonesBox.appendChild(btn);
}

$("draftBtn").addEventListener("click", () => {
  const gate = confirmationGate(state.facts);
  if (!gate.ok) {
    setExportAllowed(false);
    setFactCheckMessage(
      "\u25B2 Check: confirm every fact first. Copy and Save as file are locked.",
      "gate bad"
    );
    $("draftSubject").setAttribute("aria-describedby", "factCheck");
    $("draftBody").setAttribute("aria-describedby", "factCheck");
    return;
  }
  const draft = generateDraft({
    template: state.template,
    facts: state.facts,
    tone: state.tone,
  });
  $("draftSubject").value = draft.subject;
  $("draftBody").value = draft.body;
  state.draftNeedsRecheck = false;
  const allowed = runFactCheck({ announceTransition: false });
  announce(
    allowed
      ? "Your message is ready. Copy and Save as file are unlocked."
      : "Your message is ready. Copy and Save as file are locked. Fix the Risk first."
  );
});

function setExportAllowed(allowed) {
  const changed = state.exportAllowed !== allowed;
  state.exportAllowed = allowed;
  for (const id of ["copyBtn", "downloadBtn"]) {
    const btn = $(id);
    btn.disabled = !allowed;
    if (allowed) btn.removeAttribute("aria-describedby");
    else btn.setAttribute("aria-describedby", "factCheck");
  }
  return changed;
}

function setFactCheckMessage(html, className) {
  const el = $("factCheck");
  if (el.innerHTML !== html) el.innerHTML = html;
  if (el.className !== className) el.className = className;
}

function runFactCheck({ announceTransition = true } = {}) {
  const subject = $("draftSubject").value;
  const body = $("draftBody").value;
  const result = draftExportState({
    subject,
    body,
    facts: state.facts,
    needsRecheck: state.draftNeedsRecheck,
  });
  const changed = setExportAllowed(result.allowed);

  if (result.kind === "clean") {
    setFactCheckMessage(
      `${CHECK_CIRCLE_SVG}Confirmed: no new facts were added.`,
      "gate good"
    );
    $("draftSubject").removeAttribute("aria-describedby");
    $("draftBody").removeAttribute("aria-describedby");
  } else if (result.kind === "risk") {
    setFactCheckMessage(
      `${TRIANGLE_SVG}Risk: not in your facts: ${escapeHtml(result.addedFacts.join(", "))}. Fix the message, or go back and check the facts. Copy and Save as file are locked.`,
      "gate bad risk"
    );
    $("draftSubject").setAttribute("aria-describedby", "factCheck");
    $("draftBody").setAttribute("aria-describedby", "factCheck");
  } else if (result.kind === "needs-recheck") {
    setFactCheckMessage(
      "\u25B2 Check: your words changed. Check the facts again. Copy and Save as file are locked.",
      "gate bad"
    );
    $("draftSubject").setAttribute("aria-describedby", "factCheck");
    $("draftBody").setAttribute("aria-describedby", "factCheck");
  } else if (result.kind === "facts-unconfirmed") {
    setFactCheckMessage(
      "\u25B2 Check: confirm every fact first. Copy and Save as file are locked.",
      "gate bad"
    );
    $("draftSubject").setAttribute("aria-describedby", "factCheck");
    $("draftBody").setAttribute("aria-describedby", "factCheck");
  } else {
    setFactCheckMessage(
      "\u25B2 Check: write your message first. Copy and Save as file unlock when the fact check is clean.",
      "gate bad"
    );
    $("draftSubject").removeAttribute("aria-describedby");
    $("draftBody").removeAttribute("aria-describedby");
  }

  if (changed && announceTransition && (subject.trim() || body.trim())) {
    announce(
      result.allowed
        ? "Copy and Save as file are unlocked."
        : "Copy and Save as file are locked. Fix the check first."
    );
  }
  return result.allowed;
}
$("draftBody").addEventListener("input", () => runFactCheck());
$("draftSubject").addEventListener("input", () => runFactCheck());
runFactCheck({ announceTransition: false });

$("copyBtn").addEventListener("click", async () => {
  if (!runFactCheck({ announceTransition: false })) return;
  const text = `Subject: ${$("draftSubject").value}\n\n${$("draftBody").value}`;
  await navigator.clipboard.writeText(text);
  $("copyBtn").textContent = "Copied";
  announce("Copied");
  setTimeout(() => ($("copyBtn").textContent = "Copy"), 2000);
});

$("downloadBtn").addEventListener("click", () => {
  if (!runFactCheck({ announceTransition: false })) return;
  const text = `Subject: ${$("draftSubject").value}\n\n${$("draftBody").value}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "briefhands-draft.txt";
  a.click();
  URL.revokeObjectURL(url);
});

/* ---------- Clear everything ---------- */

$("clearBtn").addEventListener("click", () => {
  if (state.recorder && state.recorder.state !== "inactive") {
    state.ignoreRecordingStop = true;
  }
  stopRecording();
  stopCamera();
  deleteRecording();
  if (state.uploadUrl) URL.revokeObjectURL(state.uploadUrl);
  state.uploadUrl = null;
  state.uploadFile = null;
  state.transcript = null;
  state.template = null;
  state.templateHint = null;
  state.behavior = null;
  state.questions = [];
  state.refuseMessage = null;
  state.facts = [];
  state.draftNeedsRecheck = false;
  $("videoFile").value = "";
  $("uploadPreview").removeAttribute("src");
  $("uploadPreview").removeAttribute("aria-describedby");
  $("uploadPanel").hidden = true;
  $("recordPanel").hidden = true;
  $("recordedPanel").hidden = true;
  $("recordedPreview").hidden = false;
  $("retakeBtn").hidden = false;
  $("recordTranscribeBtn").hidden = false;
  $("transcriptPanel").hidden = true;
  $("liveError").hidden = true;
  stopWait();
  $("draftSubject").value = "";
  $("draftBody").value = "";
  runFactCheck({ announceTransition: false });
  state.unlockedTab = 0;
  showScreen("sign");
  announce("Cleared");
  focusById("step1-h");
});
