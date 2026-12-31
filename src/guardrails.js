// guardrails.js
// Code-enforced rules. These run the same way whether the drafter is the
// placeholder template or a real LLM: model proposes, code decides.

export const HIGH_RISK_PATTERNS = {
  date: /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|next week|january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2}[\/-]\d{1,2}([\/-]\d{2,4})?)\b/i,
  time: /\b(\d{1,2}(:\d{2})?\s?(am|pm)|morning|afternoon|evening|noon|midnight)\b/i,
  number: /\b\d+([.,]\d+)?\b/,
  negation: /\b(not|no|never|cannot|can't|won't|don't|doesn't|isn't|aren't|without|no longer|over the|recovered from|free of)\b/i,
  // Health symptom wording is always checked by the user. Live sign
  // transcription can flip have fever into over the fever or no longer
  // have a fever, so a symptom fact must never ride Confirm all safe.
  health: /\b(fever|sore throat|sick|ill|illness|headache|flu|cough|pain|unwell|migraine|cold)\b/i,
};

// Which high-risk categories appear in a piece of text.
export function highRiskIn(text) {
  const found = [];
  for (const [kind, pattern] of Object.entries(HIGH_RISK_PATTERNS)) {
    if (pattern.test(text)) found.push(kind);
  }
  return found;
}

// A fact needs explicit confirmation always; high-risk facts get flagged.
const ROLE_WORDS = new Set(["team", "lead", "manager", "supervisor", "hr", "payroll", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]);

// A possible person name is high risk because sign transcription often
// gets proper names wrong at high confidence. Honorific plus name, a
// capitalised word mid sentence, or a recipient card holding a custom
// name all need the user's eyes before drafting.
export function nameRiskIn(fact) {
  const value = String(fact?.value || "").trim();
  if (!value) return false;
  if (/\b(Mr\.|Mrs\.|Ms\.|Dr\.)\s+[A-Z]/.test(value)) return true;
  if (fact?.id === "recipient") {
    return !ROLE_WORDS.has(value.toLowerCase()) && value.toLowerCase() !== "team lead";
  }
  for (const match of value.matchAll(/\b[A-Z][a-z]{2,}\b/g)) {
    if (match.index === 0) continue;
    if (!ROLE_WORDS.has(match[0].toLowerCase())) return true;
  }
  return false;
}

export function annotateFact(fact) {
  const risks = highRiskIn(fact.value);
  if (nameRiskIn(fact) && !risks.includes("name")) risks.push("name");
  return { ...fact, highRisk: risks.length > 0, riskKinds: risks };
}

// Confirm all safe facts, locked 31 Dec 2026. One tap confirms only
// filled, non-Risk, not yet confirmed cards. Risk facts, names, dates,
// numbers, negations, and empty cards always stay for the user's own
// check. Editing a confirmed safe fact unconfirms it in app.js, so it
// becomes eligible again here.
export function safeFactsToConfirm(facts) {
  return facts.filter(
    (fact) => !fact.confirmed && !fact.highRisk && String(fact.value || "").trim()
  );
}

export function confirmAllSafeFacts(facts) {
  const safe = safeFactsToConfirm(facts);
  for (const fact of safe) fact.confirmed = true;
  return { count: safe.length, confirmedIds: safe.map((fact) => fact.id) };
}

// The confirmation gate. Drafting is blocked until every fact is confirmed
// and no required fact is empty.
export function confirmationGate(facts) {
  const unconfirmed = facts.filter((f) => !f.confirmed);
  const emptyRequired = facts.filter((f) => f.required && !f.value.trim());
  return {
    ok: unconfirmed.length === 0 && emptyRequired.length === 0,
    unconfirmed: unconfirmed.map((f) => f.id),
    emptyRequired: emptyRequired.map((f) => f.id),
  };
}

// Uncertainty surfacing: low overall confidence or any low phrase.
export function uncertainty(transcript) {
  if (!transcript) return { level: "unknown", lowPhrases: [] };
  const lowPhrases = transcript.phrases.filter(
    (p) => p.confidence !== null && p.confidence < 0.75
  );
  const overall = transcript.overallConfidence;
  const level =
    overall === null ? "unknown" : overall < 0.8 || lowPhrases.length > 0 ? "low" : "ok";
  return { level, lowPhrases };
}

// Capitalization only signals a possible name when the word is not doing
// ordinary sentence opening work. This list is deliberately narrow and it
// applies only at the start of a sentence or line. The same word capitalized
// mid sentence is still checked, so "I spoke to Moving" stays flagged.
// Ambiguous words that are also common names, such as Will, May, Grace, and
// Hope, are left out on purpose. A real name at the start of a sentence is
// therefore still caught unless it happens to be one of these common words.
const SENTENCE_STARTERS = new Set([
  "a", "an", "the", "this", "that", "these", "those", "it", "there",
  "we", "you", "my", "our", "your", "please", "thank", "thanks",
  "hello", "hi", "dear", "kind", "warm", "annual", "subject", "could", "would", "should", "can",
  "moving", "working", "writing", "following", "captions", "meeting", "request", "access",
  "after", "before", "because", "however", "also", "and", "but",
  "if", "when", "for", "to", "in", "on", "at", "as", "by", "with",
]);

function isSentenceStart(text, index) {
  const rawBefore = text.slice(0, index);
  if (/(?:^|\n)[ \t]*$/.test(rawBefore)) return true;
  const before = rawBefore.trimEnd();
  return /[.!?:;"'“”‘’()[\]]$/.test(before);
}

function tokensOfInterest(text) {
  const found = new Set();
  const patterns = [
    /\b\d+([.,]\d+)?\b/g, // numbers
    /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|yesterday|january|february|march|april|may|june|july|august|september|october|november|december)\b/gi,
    /\b(next week|last week)\b/gi,
    /\b\d{1,2}(:\d{2})?\s?(am|pm)\b/gi,
    /\b(morning|afternoon|evening|noon|midnight)\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      found.add(match[0].toLowerCase().replace(/\s+/g, " "));
    }
  }

  // Possible names and organisations. Date and time words above are checked
  // wherever they appear, including at a sentence start, so a manually added
  // Tomorrow or Friday cannot slip through the sentence starter rule.
  for (const match of text.matchAll(/\b[A-Z][a-z]{2,}\b/g)) {
    const token = match[0].toLowerCase();
    if (isSentenceStart(text, match.index) && SENTENCE_STARTERS.has(token)) {
      continue;
    }
    found.add(token);
  }
  for (const match of text.matchAll(/\b[A-Z]{2,}\b/g)) {
    const token = match[0].toLowerCase();
    if (token !== "am" && token !== "pm" && token !== "ok") found.add(token);
  }
  return found;
}

// Draft fact check: numbers, dates, times, and names in the draft must
// exist in the confirmed fact sheet. Anything else is flagged as added.
export function checkDraftFacts(draftText, confirmedFacts) {
  const allowed = new Set();
  for (const fact of confirmedFacts) {
    for (const token of tokensOfInterest(fact.value)) allowed.add(token);
    for (const word of fact.value.toLowerCase().split(/[^a-z0-9]+/)) {
      if (word) allowed.add(word);
    }
    const normalized = fact.value.toLowerCase().replace(/\s+/g, " ");
    for (const phrase of ["next week", "last week"]) {
      if (normalized.includes(phrase)) allowed.add(phrase);
    }
  }
  // Polite framing may say today for a work from home message being
  // written now. That one framing word is allowed, every other date,
  // name, and number still has to come from the confirmed facts.
  allowed.add("today");
  const added = [];
  for (const token of tokensOfInterest(draftText)) {
    if (!allowed.has(token)) added.push(token);
  }
  return { ok: added.length === 0, addedFacts: added };
}
