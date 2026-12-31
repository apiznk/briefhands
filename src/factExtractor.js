// factExtractor.js
// Limited hybrid extractor, applied 21 Dec 2026 after Sumadi approval.
// No external model and no extra key: span based rules only, so every
// filled card comes from words in the transcript itself. Keeps the three
// templates, adds a generic fallback, removes the default
// schedule-change route and the guessed recipient, and returns an
// explicit behavior: extract, ask-clarification, or refuse-honest.
// Facts are never pre-confirmed.

import { annotateFact } from "./guardrails.js";
import { normalizeRecipientValue } from "./factChoices.js";

const TEMPLATES = {
  "schedule-change": [
    { id: "recipient", label: "Who is this for?", required: true },
    { id: "current", label: "When is the meeting now?", required: false },
    { id: "action", label: "What are you asking?", required: true },
    { id: "reason", label: "Reason", required: false },
    { id: "commitment", label: "What will you do?", required: false },
  ],
  "access-request": [
    { id: "recipient", label: "Who is this for?", required: true },
    // Problem is shown but not required: a clear request with no stated
    // problem can still be confirmed, and the ask path is reserved for
    // missing or garbled day, number, deadline, and recipient.
    { id: "problem", label: "What is the problem?", required: false },
    { id: "request", label: "What do you need?", required: true },
  ],
  "follow-up": [
    { id: "recipient", label: "Who is this for?", required: true },
    { id: "sent", label: "What did you already send?", required: true },
    { id: "deadline", label: "When do you need a reply?", required: true },
    { id: "reason", label: "Why the deadline?", required: false },
  ],
  "generic-fallback": [
    { id: "recipient", label: "Who is this for?", required: true },
    { id: "what", label: "What is this about?", required: true },
    { id: "when", label: "When?", required: false },
    { id: "why", label: "Why?", required: false },
    { id: "request", label: "What are you asking?", required: false },
    { id: "next_step", label: "Next step", required: false },
  ],
};

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const DAY_NAME_RE = new RegExp(`\\b(${DAYS.join("|")})\\b`, "i");
const TIME_WORD_RE =
  /\b(today|tomorrow|yesterday|tonight|next week|next month|last week|this morning|this month|this year|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;

function sentencesOf(text) {
  const protectedText = String(text || "")
    .replace(/\b([aApP])\.m\.(?=\s+(?:local|GMT|UTC|[a-z]))/g, "$1<dot>m<dot>")
    .replace(/\b(e\.g|i\.e)\.(?=\s+[a-z])/g, (m) => m.replace(/\./g, "<dot>"));
  return protectedText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/[.!?]\s*$/, "").replace(/<dot>/g, ".").trim())
    .filter(Boolean);
}

function titleCase(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

// Recipient is extracted from an explicit address span or left empty for a
// tap choice. It is never guessed.
function extractRecipient(text) {
  const finger = text.match(
    /\b(?:[Mm]essage|[Ee]mail|[Tt]ell|[Ww]rite to|[Ee]mail for)\s+((?:[A-Z]\s+){2,}[A-Z])\b/
  );
  if (finger) {
    return titleCase(finger[1].replace(/\s+/g, ""));
  }
  const role = text.match(
    /\b(?:message|email|tell|write to|message for|email for)\s+(?:my\s+)?(team lead|manager|supervisor|human resources|HR|payroll)\b/i
  );
  if (role) {
    return normalizeRecipientValue(role[1]);
  }
  const named = text.match(
    /\b(?:[Mm]essage|[Ee]mail|[Tt]ell|[Ww]rite to|[Ee]mail for)\s+(?:my\s+)?([A-Z][a-z]{2,})\b/
  );
  if (named && !DAYS.includes(named[1].toLowerCase())) return named[1];
  return "";
}

function isRecipientSentence(sentence) {
  return /^(message|email|tell|write to|message for|email for)\b/i.test(sentence) &&
    sentence.split(/\s+/).length <= 7;
}

// Strong refuse cues only. A doctor appointment, a hospital visit as a
// reason, or poor health as a reason for declining work must not refuse.
function refuseReason(text) {
  const t = text.toLowerCase();
  if (/chest pain|breathing (hard|difficult)|call emergency|emergency help/.test(t)) {
    return "This sounds like a medical emergency. Please contact emergency services or a medical professional now. Briefhands will not draft this.";
  }
  if (/antibiotic|medicine (what|advice)|fever.*\bdoctor\b|\bdoctor\b.*medicine/.test(t)) {
    return "This asks for medical advice. Please contact a medical professional. Briefhands will not draft this.";
  }
  if (/\blawyer\b|\bsue\b|legal (threat|advice|letter)/.test(t)) {
    return "This is a legal matter. Please contact a legal professional. Briefhands will not draft this.";
  }
  return "";
}

const ACCESS_CUES =
  /caption|words on screen|screen words|interpreter|sign (person|language)|agenda|chat text|text bigger|room dark|light bright|lighting|face (see|visible)|lips read|camera on|one person talk|talk same time|who speak|transcript|accommodation|accessib|hearing loop/i;
const FOLLOWUP_CUES =
  /no answer|answer none|reply still zero|not heard back|haven't heard|follow[ -]?up|response need|answer must/i;
const SCHEDULE_CUES =
  /\b(move|change|reschedule|postpone|shift)\b[^.]*\b(meeting|call|review)\b|\bmeeting\b[^.]*\bmove\b|\b(cannot|can't|can not|not able|no come|absent|attend not possible|not possible)\b[^.]*\b(meeting|call|review)\b|\b(meeting|call|review)\b[^.]*\b(cannot|can't|no come|absent|not possible)\b/i;

export function detectTemplate(text) {
  if (refuseReason(text)) return "refuse-honest";
  if (ACCESS_CUES.test(text)) return "access-request";
  const sentCue = /\b(sent|send finish|go to you)\b/i.test(text);
  if (FOLLOWUP_CUES.test(text) || (sentCue && /\breply\b/i.test(text))) {
    return "follow-up";
  }
  if (SCHEDULE_CUES.test(text)) return "schedule-change";
  return "generic-fallback";
}

function firstMatch(sentences, re) {
  return sentences.find((s) => re.test(s)) || "";
}

function joinSpans(list) {
  return list.filter(Boolean).join(", ");
}

function dayIn(sentence) {
  const m = sentence.match(DAY_NAME_RE);
  if (m) return titleCase(m[1]);
  const t = sentence.match(/\b(today|tomorrow|yesterday)\b/i);
  return t ? t[1].toLowerCase() : "";
}

function fillSchedule(sentences) {
  const action =
    firstMatch(sentences, /\b(move|change|reschedule|postpone|shift)\b[^.]*\b(meeting|call|review)\b|\bmeeting\b[^.]*\bmove\b|\bmove meeting\b/i) ||
    firstMatch(sentences, /\bmeeting move\b/i);
  const cannot = firstMatch(
    sentences,
    /\b(cannot|can't|can not|not able|no come|absent|attend not possible|not possible|not come)\b/i
  );
  const current = cannot ? dayIn(cannot) : "";
  const commitment = firstMatch(
    sentences,
    /\b(finish|send|ready)\b[^.]*\bbefore\b|\bbefore\b[^.]*\b(finish|ready|send)\b|\bpromise\b/i
  );
  const used = new Set([action, cannot, commitment].filter(Boolean));
  const reason = joinSpans(
    sentences.filter((s) => !used.has(s)).map((s) => s.replace(/^because\s+/i, ""))
  );
  return { current, action, reason, commitment };
}

function fillAccess(sentences) {
  const problem = firstMatch(
    sentences,
    /captions? (not working|off|none|wrong)|miss(ed)? decisions|interpreter not there|sign person absent|agenda paper none|topic surprise|chat text fast|screen words small|read cannot|room dark|face see cannot|lips read impossible|talk same time|who speak know cannot|video captions none|learn cannot|follow cannot/i
  );
  const requestSentences = sentences.filter(
    (s) =>
      s !== problem &&
      /turn on captions|captions add|fix captions|send (written )?notes|send transcript|book (interpreter|sign person)|sign person book|written agenda send|agenda send|text bigger|chat slow|light bright|camera on|one person talk|notes send/i.test(s)
  );
  // A request sentence can also carry the problem in a second clause, and a
  // problem sentence can be the only other sentence. Leftovers that look like
  // a problem join the problem card rather than being dropped.
  const leftovers = sentences.filter((s) => s !== problem && !requestSentences.includes(s));
  return {
    problem: joinSpans([problem, ...leftovers]),
    request: joinSpans(requestSentences),
  };
}

function fillFollowUp(sentences) {
  const sent =
    firstMatch(sentences, /\b(sent|send finish|go to you|i send)\b/i) ||
    firstMatch(sentences, /no answer|answer none|reply still zero/i);
  const deadlineSentence = firstMatch(
    sentences,
    /reply by|response need|answer must|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday) reply\b|\breply please\b/i
  );
  let deadline = "";
  if (deadlineSentence) {
    const by = deadlineSentence.match(/reply by (\w+)/i);
    const day = dayIn(deadlineSentence);
    deadline = by ? `reply by ${titleCase(by[1])}` : day ? `reply by ${day}` : deadlineSentence;
  }
  const used = new Set([sent, deadlineSentence].filter(Boolean));
  const reason = joinSpans(sentences.filter((s) => !used.has(s)));
  return { sent, deadline, reason };
}

const NEXT_STEP_CUES =
  /finish .*before leave|work finish before leave|team cover|file in shared folder|please review|tell me if change|feedback wait|next task ready|read notes|come early|early .* i come|i will finish today|finish today, promise|help maybe ask|next week i can do|deadline later move|small part i can take|half finish|rest later/i;
const REQUEST_CUES =
  /please check|check and explain|welcome message send|reference letter|feedback want|message send please|letter write/i;
const WHY_CUES =
  /family|wedding|tired|rest need|trip|child school|doctor check|house move|moving house|traffic|internet down|train delay|alarm|health|skill .*not have|deadline same day|rent due|budget plan|team help|course skill|job apply|improve|document need|hard work|child sick|sick morning/i;

// Health, remote work, and return to work clauses, added 31 Dec 2026
// after the live telecommuting dry run put symptoms in What, mixed work
// from home into Why, and missed Monday in When. These are general work
// message patterns, not a hardcode for one clip. Negated health clauses
// keep their exact words and rely on guardrails.js to flag negation risk,
// so the user must check them and the app never invents a correction.
const HEALTH_CUES =
  /\b(fever|sore throat|sick|ill|illness|headache|flu|cough|pain|unwell|not well|feeling ill|feeling sick|cold|migraine|stomach ache|back pain|throat)\b/i;
const REMOTE_WORK_CUES =
  /\b(work|working) (from home|remotely|at home)\b|\btelecommut\w*\b|\bremote work\b|\bstay home and work\b/i;
const REST_OR_OFFICE_CUES =
  /\b(need|have) to rest\b|\brest (today|tomorrow)\b|\bstay home and rest\b|\b(come|go|be) (to |in )?(the )?office\b|\bwork in the office\b/i;
const RETURN_CUES =
  /\b(return|back|resume)\b[^.]*\b(duty|duties|work|office)\b|\b(return|back) (on|tomorrow|today)\b|\bbe back\b|\bresume duties\b/i;
const COMMITMENT_NEXT_CUES =
  /\b(send|finish|submit|complete)\b[^.]*\bbefore\b[^.]*\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|leave)\b/i;

function clausesOf(sentences) {
  const clauses = [];
  for (const sentence of sentences) {
    const parts = sentence
      .split(/\s*[,;]\s+|\s+\bbut\b\s+|\s+\band\b\s+(?=(?:i|we|return|send|finish|submit|complete|expect|be back)\b)/i)
      .map((part) => part.replace(/^(?:and|but)\s+/i, "").trim())
      .filter(Boolean);
    for (const part of parts) {
      const previous = clauses[clauses.length - 1];
      const previousIsDiscourseMarker =
        previous &&
        /^(in addition|as a result|however|therefore|meanwhile|finally|first|second|also)$/i.test(previous);
      const isRelativeClause = /^(which|who|that)\b/i.test(part);
      if (previous && (previousIsDiscourseMarker || isRelativeClause)) {
        clauses[clauses.length - 1] = `${previous}, ${part}`;
      } else {
        clauses.push(part);
      }
    }
  }
  return clauses;
}

function capitalizeClause(clause) {
  const clean = String(clause || "").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "";
}

// Clock times, added 21 Dec 2026 after the API batch showed the when
// card missing forms like 12:00 GMT and 8:30 p.m. Span based only: the
// value is copied from the transcript, timezone is never converted, and
// a bare colon number needs a time cue or a 24 hour value so ratios,
// scores, dates, and amounts do not become times.
const MERIDIEM_SRC = String.raw`(?:a\.m\.|p\.m\.|am|pm)`;
const TIMEZONE_SRC = String.raw`(?:(?:GMT|UTC)(?:\s?[+-]\d{1,2}(?::\d{2})?)?|EST|EDT|CST|CDT|MST|MDT|PST|PDT|AKST|AKDT|HST|HAST|HADT|BST|IST|CET|CEST|EET|EEST|JST|KST|AEST|AEDT|ACST|ACDT|AWST|NZST|NZDT|WIB|WITA|WIT|SGT|HKT)`;
const CLOCK_RE = new RegExp(
  String.raw`\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*${MERIDIEM_SRC})?(?:\s+${TIMEZONE_SRC})?(?:\s+local time)?(?![A-Za-z0-9])` +
    String.raw`|\b\d{1,2}\s*${MERIDIEM_SRC}(?:\s+${TIMEZONE_SRC})?(?:\s+local time)?(?![A-Za-z0-9])` +
    String.raw`|\b\d{1,2}\s+(?:GMT|UTC)(?:\s?[+-]\d{1,2}(?::\d{2})?)?(?![A-Za-z0-9])` +
    String.raw`|\b(?:noon|midnight)(?:\s+${TIMEZONE_SRC})?(?:\s+local time)?(?![A-Za-z0-9])`,
  "gi"
);
const CLOCK_GUARD_BEFORE =
  /\b(score|scores|ratio|verse|chapter|won|win|lost|lose|beat|beaten|final|result|odds|bet|price|cost|budget|total|amount|room|page|version)\b[^.!?]{0,24}$/i;
const CLOCK_GUARD_AFTER =
  /^\s*(ratio|score|dollars?|usd|rupiah|percent|%|minutes?|seconds?|hours?|copies|people|items?)\b/i;
const CLOCK_CUE_BEFORE =
  /\b(at|by|from|until|till|before|after|start|starts|started|begin|begins|open|opens|deadline|meeting|call|presentation|appointment|arrive|arrives|leave|leaves|finish|finishes|due|scheduled|schedule)\b[^.!?]{0,24}$/i;

function clockSpans(text) {
  const spans = [];
  const seen = new Set();
  for (const match of String(text || "").matchAll(CLOCK_RE)) {
    const value = match[0].replace(/\s+/g, " ").trim();
    const index = match.index;
    const before = text.slice(Math.max(0, index - 40), index);
    const after = text.slice(index + match[0].length, index + match[0].length + 24);
    // Part of a longer number, date, amount, or identifier, not a clock.
    if (/[$€£\d/:]$/.test(before) || CLOCK_GUARD_BEFORE.test(before)) continue;
    if (CLOCK_GUARD_AFTER.test(after)) continue;
    const colon = value.match(/^(\d{1,2}):(\d{2})/);
    if (colon) {
      const hour = Number(colon[1]);
      const minute = Number(colon[2]);
      if (hour > 23 || minute > 59) continue;
      const hasMeridiem = /(?:a\.m\.|p\.m\.|\bam\b|\bpm\b)/i.test(value);
      if (hasMeridiem && (hour < 1 || hour > 12)) continue;
      const hasZoneOrLocal = new RegExp(String.raw`\b${TIMEZONE_SRC}\b`, "i").test(value) ||
        /\blocal time\b/i.test(value);
      // A bare 1 to 12 colon number is ambiguous, so it needs a time cue
      // in the words just before it. A 24 hour value stands on its own.
      if (!hasMeridiem && !hasZoneOrLocal && hour >= 1 && hour <= 12 && !CLOCK_CUE_BEFORE.test(before)) {
        continue;
      }
    } else {
      const hourOnly = value.match(/^(\d{1,2})\b/);
      if (hourOnly) {
        const hour = Number(hourOnly[1]);
        const hasMeridiem = /(?:a\.m\.|p\.m\.|\bam\b|\bpm\b)/i.test(value);
        if (hasMeridiem && (hour < 1 || hour > 12)) continue;
        if (!hasMeridiem && hour > 23) continue;
      }
    }
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    spans.push({ value, index });
    if (spans.length >= 4) break;
  }
  return spans;
}

function whenSpan(sentences, what, fullText) {
  let anchor = "";
  const dayPair = what.match(
    new RegExp(`\\b(${DAYS.join("|")})\\b[^.]*\\band\\b[^.]*\\b(${DAYS.join("|")})\\b`, "i")
  );
  if (dayPair) {
    anchor = `${titleCase(dayPair[1])} and ${titleCase(dayPair[2])}`;
  } else {
    const inWhat = what.match(DAY_NAME_RE) || what.match(TIME_WORD_RE);
    if (inWhat) {
      const v = inWhat[1] || inWhat[0];
      anchor = DAYS.includes(v.toLowerCase()) ? titleCase(v) : v.toLowerCase();
    } else {
      const whenSentence = sentences.find((s) =>
        new RegExp(`^(${DAYS.join("|")}) good time$`, "i").test(s.trim())
      );
      if (whenSentence) anchor = dayIn(whenSentence);
    }
  }
  const clocks = clockSpans(fullText);
  if (!clocks.length) return anchor;
  const clockText = clocks.map((c) => c.value).join(", ");
  if (!anchor) return clockText;
  if (clockText.toLowerCase().includes(anchor.toLowerCase())) return clockText;
  // Keep day and clock together, in the order they appear in the
  // transcript, so neither fact is dropped.
  const anchorWord = anchor.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const anchorMatch = String(fullText || "").match(new RegExp(`\\b${anchorWord}\\b`, "i"));
  const anchorIndex = anchorMatch ? anchorMatch.index : Number.POSITIVE_INFINITY;
  return anchorIndex < clocks[0].index ? `${anchor}, ${clockText}` : `${clockText}, ${anchor}`;
}

function fillGeneric(sentences, fullText) {
  const clauses = clausesOf(sentences);
  const healthClauses = [];
  const workClauses = [];
  const returnClauses = [];
  const commitmentClauses = [];
  const requestClauses = [];
  const leftoverClauses = [];

  for (const clause of clauses) {
    if (RETURN_CUES.test(clause)) {
      returnClauses.push(capitalizeClause(clause));
    } else if (HEALTH_CUES.test(clause)) {
      healthClauses.push(capitalizeClause(clause));
    } else if (REMOTE_WORK_CUES.test(clause) || REST_OR_OFFICE_CUES.test(clause)) {
      workClauses.push(capitalizeClause(clause));
    } else if (NEXT_STEP_CUES.test(clause) || COMMITMENT_NEXT_CUES.test(clause)) {
      commitmentClauses.push(capitalizeClause(clause));
    } else if (REQUEST_CUES.test(clause)) {
      requestClauses.push(capitalizeClause(clause));
    } else {
      leftoverClauses.push(clause);
    }
  }

  // A short wellbeing clause next to a health clause belongs with the
  // reason, for example the live transcript pair "I don't have a fever
  // or a sore throat. I feel good." It is not promoted to What.
  const wellbeingClauses = leftoverClauses.filter((s) =>
    /\b(feel|feeling) (good|well|better|fine)\b/i.test(s)
  );
  const mainPool = leftoverClauses.filter((s) => !wellbeingClauses.includes(s));

  // Amount sentences belong with what, so the number stays visible on the
  // card the user confirms.
  const amountSentences = mainPool.filter(
    (s) => /\b(dollars|bonus count|days pay count|copies)\b/i.test(s) && /\d/.test(s)
  );
  const plainPool = mainPool.filter((s) => !amountSentences.includes(s));
  const fallbackWhat =
    plainPool.find((s) =>
      /^(in addition|as a result|however|therefore|meanwhile|finally|first|second|also),/i.test(s)
    ) ||
    plainPool.find((s) => !WHY_CUES.test(s) && !/good time$/i.test(s)) ||
    plainPool.find((s) => !/good time$/i.test(s)) ||
    "";
  const whatClauses = workClauses.length ? workClauses : fallbackWhat ? [fallbackWhat] : [];
  const what = joinSpans([...whatClauses, ...amountSentences]);

  const whyClauses = [...healthClauses];
  if (healthClauses.length) whyClauses.push(...wellbeingClauses.map(capitalizeClause));
  const fallbackWhy = plainPool.filter(
    (s) => s !== fallbackWhat && !/good time$/i.test(s)
  );
  // When health or remote work clauses were mapped explicitly, ordinary
  // leftovers still join Why rather than disappearing. When no explicit
  // mapping fired, this preserves the previous generic behavior.
  whyClauses.push(...fallbackWhy);
  if (!healthClauses.length && wellbeingClauses.length && !whatClauses.includes(wellbeingClauses[0])) {
    whyClauses.push(...wellbeingClauses.map(capitalizeClause));
  }
  const why = joinSpans([...new Set(whyClauses)]);

  const nextClauses = [...commitmentClauses, ...returnClauses];
  const nextStep = joinSpans([...new Set(nextClauses)]);
  const request = joinSpans(requestClauses);

  const returnWhen = returnClauses.map((clause) => dayIn(clause)).find(Boolean) || "";
  const when = returnWhen || whenSpan(sentences, what, fullText);

  return {
    what,
    when,
    why,
    request,
    next_step: nextStep,
  };
}

// Garbled day: a word close to a weekday that is not a weekday or a common
// time word. Garbled number: spaced single digits, as fingerspelled or
// misheard numbers arrive.
function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

function garbledTokens(text) {
  const found = [];
  for (const raw of text.toLowerCase().split(/[^a-z]+/)) {
    if (raw.length < 5 || DAYS.includes(raw)) continue;
    if (["today", "holiday", "yesterday", "weekday"].includes(raw)) continue;
    // Suffix guard keeps ordinary words like money, close to Monday by
    // edit distance, from triggering a day question.
    if (/(day|dy|dai|di)$/.test(raw) && DAYS.some((d) => levenshtein(raw, d) <= 2)) {
      found.push(raw);
    }
  }
  const spaced = text.match(/\b\d(?:\s\d)+\b/g) || [];
  return { days: [...new Set(found)], numbers: spaced };
}

export function extractFacts(transcript, templateHint) {
  const text = transcript.fullText || "";
  const template = templateHint || detectTemplate(text);
  const recipient = extractRecipient(text);
  const sentences = sentencesOf(text).filter((s) => !isRecipientSentence(s));

  if (template === "refuse-honest") {
    return {
      template,
      behavior: "refuse-honest",
      questions: [],
      refuseMessage: refuseReason(text),
      facts: [],
    };
  }

  const fills =
    template === "schedule-change"
      ? fillSchedule(sentences)
      : template === "access-request"
        ? fillAccess(sentences)
        : template === "follow-up"
          ? fillFollowUp(sentences)
          : fillGeneric(sentences, text);

  const facts = TEMPLATES[template].map((slot) =>
    annotateFact({
      id: slot.id,
      label: slot.label,
      required: slot.required,
      // Stray transcript quote marks at the edges are punctuation noise,
      // not a fact the user should have to type away.
      value:
        slot.id === "recipient"
          ? recipient
          : String(fills[slot.id] || "")
              .trim()
              .replace(/^["“”]+/, "")
              .replace(/["“”]+$/, "")
              .trim(),
      confirmed: false,
    })
  );

  const questions = [];
  const garbled = garbledTokens(text);
  if (!recipient) questions.push({ slot: "recipient", ask: "Who is this for? Tap a contact or type a name." });
  for (const day of garbled.days) {
    questions.push({ slot: "when", ask: `The day sounded like "${day}". Tap the right day.` });
  }
  for (const number of garbled.numbers) {
    questions.push({ slot: "amount", ask: `The number sounded like "${number}". Tap or type the right number.` });
  }
  const valueOf = (id) => facts.find((f) => f.id === id)?.value || "";
  if (template === "schedule-change" && valueOf("action") && !DAY_NAME_RE.test(valueOf("action")) && !/\b(today|tomorrow)\b/i.test(valueOf("action"))) {
    if (!garbled.days.length) {
      questions.push({ slot: "action", ask: "Which new day do you want? Tap a day." });
    }
  }
  if (template === "follow-up" && !valueOf("deadline")) {
    questions.push({ slot: "deadline", ask: "When do you need a reply? Tap a day." });
  }
  if (template === "access-request" && valueOf("problem")) {
    const anchored =
      /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|yesterday|last week|last training|this morning|every week|every meeting)\b/i.test(
        valueOf("problem")
      );
    if (!anchored) {
      questions.push({ slot: "problem", ask: "Which meeting or when does this happen?" });
    }
  }
  if (template === "generic-fallback") {
    if (!valueOf("what")) {
      questions.push({ slot: "what", ask: "What is this about?" });
    }
    if (/\bleave\b|permission ask|not work/i.test(valueOf("what")) && !valueOf("when") && !garbled.days.length && !garbled.numbers.length) {
      questions.push({ slot: "when", ask: "Which days do you need leave? Tap the days." });
    }
    if (/\b(salary|paycheck|payslip|bonus|pay)\b/i.test(valueOf("what")) && /\bquestion|when pay\b/i.test(text) && !valueOf("when")) {
      questions.push({ slot: "when", ask: "Which pay period is this about?" });
    }
  }
  for (const fact of facts) {
    if (fact.required && !fact.value.trim() && !questions.some((q) => q.slot === fact.id)) {
      questions.push({ slot: fact.id, ask: fact.label });
    }
  }

  return {
    template,
    behavior: questions.length ? "ask-clarification" : "extract",
    questions,
    facts,
  };
}

export const TEMPLATE_LABELS = {
  "schedule-change": "Meeting or deadline change",
  "access-request": "Access or accommodation request",
  "follow-up": "Follow-up on an unanswered request",
  "generic-fallback": "Other work message",
  "refuse-honest": "Outside what Briefhands can draft",
};
