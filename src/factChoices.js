// factChoices.js
// Tap choices for fact cards whose answer comes from a small fixed set,
// so an ASL first user does not have to type English for those facts.
// A choice only rewrites the fact value string. The value stays the same
// kind of string the extractor produced, so the draft generator, the
// guardrail, and the export lock see no new shape. Free text facts keep
// their text field, and every card keeps its text field for custom values.

export const DAY_CHOICES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export const TIME_CHOICES = ["today", "tomorrow", ...DAY_CHOICES];

export const DAYPART_CHOICES = ["morning", "afternoon", "evening"];

export const RECIPIENT_CHOICES = ["Team lead", "Manager", "HR"];
export const HONORIFIC_CHOICES = ["Mr.", "Mrs.", "Ms.", "Dr."];
export const RECIPIENT_LABELS = {
  "Team lead": "Team lead",
  Manager: "Manager",
  HR: "HR",
};

const RECIPIENT_ROLE_LABELS = {
  "team lead": "Team lead",
  manager: "Manager",
  supervisor: "Supervisor",
  "human resources": "HR",
  hr: "HR",
  payroll: "Payroll",
};

// Role recipients use one canonical capitalisation in the fact field and
// draft greeting. A custom name is the user's own text, so its
// capitalisation is left exactly as typed.
export function normalizeRecipientValue(value) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  const role = RECIPIENT_ROLE_LABELS[text.toLowerCase()];
  if (role) return role;
  const honorific = text.match(/^(mr|mrs|ms|dr)\.?\s+(.+)$/i);
  if (honorific) {
    const title = HONORIFIC_CHOICES.find(
      (choice) => choice.toLowerCase() === `${honorific[1].toLowerCase()}.`
    );
    const name = honorific[2].trim();
    // Only the first letter of a signed or typed name after an honorific
    // is capitalised when it arrives lower case. The rest stays exact.
    return `${title} ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  }
  const bareHonorific = text.match(/^(mr|mrs|ms|dr)\.?$/i);
  if (bareHonorific) {
    return HONORIFIC_CHOICES.find(
      (choice) => choice.toLowerCase() === `${bareHonorific[1].toLowerCase()}.`
    );
  }
  return text;
}

export function honorificOf(value) {
  const match = String(value || "").trim().match(/^(Mr\.|Mrs\.|Ms\.|Dr\.)(?:\s|$)/);
  return match ? match[1] : "";
}

// The user chooses the honorific, it is never guessed from a name. Tapping
// one keeps an existing custom name and replaces only the old honorific.
// With no custom name yet the value is just the honorific, ready for the
// user to sign or type the name after it.
export function applyHonorific(value, honorific) {
  const text = String(value || "").trim();
  const withoutHonorific = text.replace(/^(Mr\.|Mrs\.|Ms\.|Dr\.)\s*/i, "").trim();
  const isRole = Boolean(RECIPIENT_ROLE_LABELS[withoutHonorific.toLowerCase()]);
  if (!withoutHonorific || isRole) return honorific;
  return normalizeRecipientValue(`${honorific} ${withoutHonorific}`);
}

const DAY_RE = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const TIME_RE = "(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const DAYPART_RE = "(morning|afternoon|evening)";

function titleCase(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

// A time value keeps the extractor shape: today and tomorrow stay lower
// case, weekday names are capitalised.
export function normalizeTimeChoice(choice) {
  const lower = String(choice).trim().toLowerCase();
  return lower === "today" || lower === "tomorrow" ? lower : titleCase(lower);
}

// The day the action asks for. Prefer the day after "to", because the
// phrase can mention the current day first, for example
// "move the Monday meeting to Thursday morning".
export function actionDay(value) {
  const text = String(value || "");
  const afterTo = text.match(new RegExp(`\\bto ${DAY_RE}\\b`, "i"));
  if (afterTo) return titleCase(afterTo[1]);
  const any = text.match(new RegExp(`\\b${DAY_RE}\\b`, "i"));
  return any ? titleCase(any[1]) : "";
}

export function actionDaypart(value) {
  const match = String(value || "").match(new RegExp(`\\b${DAYPART_RE}\\b`, "i"));
  return match ? match[1].toLowerCase() : "";
}

// Replace only the target day inside the action phrase. The rest of the
// user's words stay untouched. Returns null when there is no day to
// replace, so the caller can leave the text alone instead of guessing.
export function setActionDay(value, day) {
  const text = String(value || "");
  const next = titleCase(day);
  const afterTo = new RegExp(`(\\bto )${DAY_RE}\\b`, "i");
  if (afterTo.test(text)) return text.replace(afterTo, `$1${next}`);
  const any = new RegExp(`\\b${DAY_RE}\\b`, "i");
  if (any.test(text)) return text.replace(any, next);
  return null;
}

// Replace the part of day, or add it right after the target day when the
// phrase has none yet. Returns null when there is no day to attach to.
export function setActionDaypart(value, daypart) {
  const text = String(value || "");
  const next = String(daypart).trim().toLowerCase();
  const existing = new RegExp(`\\b${DAYPART_RE}\\b`, "i");
  if (existing.test(text)) return text.replace(existing, next);
  const day = actionDay(text);
  if (!day) return null;
  const afterTo = new RegExp(`(\\bto ${DAY_RE})\\b`, "i");
  if (afterTo.test(text)) return text.replace(afterTo, `$1 ${next}`);
  const any = new RegExp(`(\\b${DAY_RE})\\b`, "i");
  return text.replace(any, `$1 ${next}`);
}

// The deadline value keeps the extractor shape "reply by Friday", so the
// generator sentence "Please reply by Friday." keeps working.
export function deadlineChoiceValue(choice) {
  return `reply by ${normalizeTimeChoice(choice)}`;
}

export function deadlineChoiceOf(value) {
  const match = String(value || "")
    .trim()
    .match(new RegExp(`^(?:reply by )?${TIME_RE}$`, "i"));
  return match ? normalizeTimeChoice(match[1]) : "";
}

// Health meaning choices, locked 31 Dec 2026. A Risk negation on a
// Why or Reason card must be fixable by tap, not by typing a full
// English sentence. Options are built only from symptoms already in
// the transcript value, plus the user's own correction of the meaning.
// No new symptom is invented. Tapping replaces the Why value and the
// card stays unconfirmed until the user confirms it.
const SYMPTOMS = [
  { re: /\bfever\b/i, have: "a fever", bare: "a fever" },
  { re: /\bsore throat\b/i, have: "a sore throat", bare: "a sore throat" },
  { re: /\bheadache\b/i, have: "a headache", bare: "a headache" },
  { re: /\bmigraine\b/i, have: "a migraine", bare: "a migraine" },
  { re: /\bflu\b/i, have: "the flu", bare: "the flu" },
  { re: /\bcough\b/i, have: "a cough", bare: "a cough" },
  { re: /\bcold\b/i, have: "a cold", bare: "a cold" },
  { re: /\bpain\b/i, have: "pain", bare: "pain" },
];

export function healthMeaningChoices(fact) {
  if (!fact || !["why", "reason"].includes(fact.id)) return [];
  const value = String(fact.value || "");
  const found = SYMPTOMS.filter((s) => s.re.test(value));
  const stateWord =
    /\b(?:i am|i'm|i feel|feeling)\s+(?:not\s+)?(sick|ill|unwell)\b/i.exec(value)?.[1]?.toLowerCase() ||
    (/\bnot\s+(sick|ill|unwell)\b/i.exec(value)?.[1]?.toLowerCase() ?? undefined);
  if (!found.length && !stateWord) return [];
  const negation =
    /\b(not|no|never|don't|doesn't|isn't|aren't|without|no longer|over the|recovered from|free of|done with)\b/i.test(
      value
    );
  if (!negation && !fact.highRisk) return [];
  let positive;
  let negative;
  if (found.length) {
    const list = found.map((s) => s.have);
    const joined =
      list.length === 1
        ? list[0]
        : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
    const joinedOr =
      list.length === 1
        ? list[0]
        : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
    positive = `I have ${joined}`;
    negative = `I do not have ${joinedOr}`;
  } else {
    positive = `I am ${stateWord}`;
    negative = `I am not ${stateWord}`;
  }
  const options = [positive, negative];
  if (/\b(feel good|feeling good|feel well|feeling well|well enough|i'm fine|i am fine|work from home|working from home)\b/i.test(value)) {
    options.push(`${positive}, but I feel well enough to work from home`);
  }
  options.push("I need to rest today");
  return [...new Set(options)].slice(0, 4);
}

function timeGroup(id, label, customLabel) {
  return {
    id,
    label,
    customLabel,
    options: TIME_CHOICES.map((choice) => ({
      value: choice,
      label: choice === "today" || choice === "tomorrow" ? titleCase(choice) : choice,
    })),
  };
}

// Choice groups for one fact card. An empty array means the fact is free
// text only. The action card only gets choices when its phrase already
// names a target day, because then a tap can swap that day safely. A
// phrase without a day is never rewritten by guessing.
export function choiceGroupsForFact(fact, template) {
  if (!fact) return [];
  if (fact.id === "recipient") {
    return [
      {
        id: "recipient",
        label: "Tap a contact",
        customLabel: "Type a name",
        options: RECIPIENT_CHOICES.map((choice) => ({ value: choice, label: RECIPIENT_LABELS[choice] })),
      },
      {
        id: "honorific",
        label: "Or tap a title, then sign or type the name",
        customLabel: null,
        options: HONORIFIC_CHOICES.map((choice) => ({ value: choice, label: choice })),
      },
    ];
  }
  if (fact.id === "current") {
    return [timeGroup("current", "Tap when it is now", "Type another time")];
  }
  if (fact.id === "deadline") {
    return [timeGroup("deadline", "Tap the reply day", "Type another time")];
  }
  if (fact.id === "when") {
    return [timeGroup("deadline", "Tap the day", "Type another time")];
  }
  if (fact.id === "why" || fact.id === "reason") {
    const meanings = healthMeaningChoices(fact);
    if (meanings.length) {
      return [
        {
          id: "health-meaning",
          label: "Tap what you mean",
          customLabel: "Type instead, last resort",
          options: meanings.map((choice) => ({ value: choice, label: choice })),
        },
      ];
    }
    return [];
  }
  if (fact.id === "action" && template === "schedule-change") {
    if (!actionDay(fact.value)) return [];
    return [
      {
        id: "action-day",
        label: "Tap the new day",
        customLabel: null,
        options: DAY_CHOICES.map((choice) => ({ value: choice, label: choice })),
      },
      {
        id: "action-daypart",
        label: "Tap the time of day",
        customLabel: null,
        options: DAYPART_CHOICES.map((choice) => ({
          value: choice,
          label: titleCase(choice),
        })),
      },
    ];
  }
  return [];
}

// Which option in a group matches the current fact value, or "" when the
// value is custom text. Matching is case insensitive for whole values.
export function selectedChoice(fact, group) {
  const value = String(fact?.value || "").trim();
  if (!value) return "";
  if (group.id === "action-day") return actionDay(value);
  if (group.id === "action-daypart") return actionDaypart(value);
  if (group.id === "deadline") return deadlineChoiceOf(value);
  if (group.id === "honorific") return honorificOf(value);
  if (group.id === "current") {
    return new RegExp(`^${TIME_RE}$`, "i").test(value)
      ? normalizeTimeChoice(value)
      : "";
  }
  const match = group.options.find(
    (option) => option.value.toLowerCase() === value.toLowerCase()
  );
  return match ? match.value : "";
}

// True when the card holds a non empty value that no tap option matches.
// That value is the user's own words and must stay visible in the text
// field, never replaced by a preset.
export function hasCustomValue(fact, groups) {
  const value = String(fact?.value || "").trim();
  if (!value || !groups.length) return false;
  const recipientGroup = groups.find((group) => group.id === "recipient");
  if (recipientGroup) return !selectedChoice(fact, recipientGroup);
  return groups.every((group) => !selectedChoice(fact, group));
}

// The new fact value after tapping one option, or null when the tap
// cannot be applied safely to the current text.
export function applyChoice(fact, group, optionValue) {
  if (group.id === "honorific") return applyHonorific(fact.value, optionValue);
  if (group.id === "action-day") return setActionDay(fact.value, optionValue);
  if (group.id === "action-daypart") return setActionDaypart(fact.value, optionValue);
  if (group.id === "deadline") return deadlineChoiceValue(optionValue);
  if (group.id === "current") return normalizeTimeChoice(optionValue);
  return optionValue;
}
