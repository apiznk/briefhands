// draftGenerator.js, tone-aware template drafter plus a generic fallback
// branch for the limited hybrid extractor.
//
// Tone changes how the same confirmed facts are written, never which
// facts appear. Direct is short, Warm is friendly, Firm is clear about a
// confirmed deadline or request, Formal uses Dear and Kind regards.
// The drafter never sends anything. There is no send path in this product.

import { normalizeRecipientValue } from "./factChoices.js";

function fact(facts, id) {
  const f = facts.find((x) => x.id === id);
  return f ? f.value.trim() : "";
}

function sentence(s) {
  if (!s) return "";
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1) + (/[.!?]$/.test(clean) ? "" : ".");
}

function question(s) {
  if (!s) return "";
  const clean = s.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  return clean.charAt(0).toUpperCase() + clean.slice(1) + "?";
}

// Formal greeting. An honorific plus name stays exactly as confirmed,
// for example Dear Ms. Carter. A role stays a role, Dear Manager,
// Dear Team lead, Dear HR. No team or title is invented.
function greeting(tone, recipient) {
  if (!recipient) return tone === "Formal" ? "Hello," : "Hi,";
  return tone === "Formal" ? `Dear ${recipient},` : `Hi ${recipient},`;
}

function signOff(tone) {
  return {
    Direct: "Thanks,",
    Warm: "Warm regards,",
    Firm: "Thank you,",
    Formal: "Kind regards,",
  }[tone] || "Thank you,";
}

// A polite closing line per tone. These are template courtesies, not
// facts, and they never add a date, name, or commitment.
function closingLine(tone, kind = "") {
  if (kind === "health") {
    return {
      Direct: "",
      Warm: "Thank you so much for your understanding.",
      Firm: "",
      Formal: "Thank you for your understanding.",
    }[tone] || "";
  }
  return {
    Direct: "",
    Warm: "Thank you so much for your understanding.",
    Firm: "",
    Formal: "Thank you for your consideration.",
  }[tone] || "";
}

// Rewrite a confirmed request sentence in the chosen tone. Only the
// request the user already confirmed is rephrased. A deadline appears
// only when it is already inside that request.
function toneRequest(request, tone) {
  const clean = request.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  if (!clean) return "";
  const replyBy = clean.match(/^(?:please\s+)?reply by (.+)$/i);
  const confirmBy = clean.match(/^(?:please\s+)?confirm(?:ation)? by (.+)$/i);
  if (replyBy) {
    const when = replyBy[1];
    if (tone === "Warm") return question(`Could you please reply by ${when}`);
    if (tone === "Firm") return sentence(`I need your reply by ${when}`);
    if (tone === "Formal") return sentence(`I would appreciate your reply by ${when}`);
    return sentence(`Please reply by ${when}`);
  }
  if (confirmBy) {
    const when = confirmBy[1];
    if (tone === "Warm") return question(`Could you please confirm by ${when}`);
    if (tone === "Firm") return sentence(`I need confirmation by ${when}`);
    if (tone === "Formal") return sentence(`I would appreciate confirmation by ${when}`);
    return sentence(`Please confirm by ${when}`);
  }
  const please = clean.match(/^please\s+(.+)$/i);
  if (please) {
    const action = please[1];
    if (tone === "Warm") return question(`Could you please ${lowerFirst(action)}`);
    if (tone === "Firm") return sentence(`I need you to ${lowerFirst(action)}`);
    if (tone === "Formal") return sentence(`I would appreciate it if you could ${lowerFirst(action)}`);
    return sentence(`Please ${lowerFirst(action)}`);
  }
  return sentence(clean);
}

// A short signed health message becomes a complete email. Polite
// framing is added, facts are not. The health clause, the well enough
// clause, work from home, and the return day all come from the cards.
function healthParagraphs({ what, why, nextStep, tone }) {
  const whyClean = why.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  const butParts = whyClean.split(/,?\s+but\s+/i);
  const health = (butParts[0] || whyClean).trim();
  const rest = butParts.slice(1).join(", but ").trim();
  const healthSentence = sentence(
    health.replace(/^i have\b/i, "I have").replace(/^i don't have\b/i, "I don't have")
  );
  const wellEnough = /well enough/i.test(rest)
    ? "I feel well enough to work"
    : /feel good|feel well/i.test(rest)
      ? "I feel well enough to work"
      : "";
  const remote = /work from home/i.test(`${what} ${why}`)
    ? "I will work from home today"
    : /work remotely|working remotely/i.test(`${what} ${why}`)
      ? "I will work remotely today"
      : "";
  const middle = [wellEnough, remote].filter(Boolean).join(", so ");
  const returnLine = sentence(
    nextStep
      .replace(/return to duty/i, "return to my duties")
      .replace(/^i expect/i, "I expect")
  );
  let opener = "";
  if (tone === "Formal" || tone === "Firm") {
    opener = sentence(`I am writing to let you know that ${healthSentence.replace(/[.!]+$/, "").replace(/^I\b/,"I").replace(/^(?!I\b)(.)/, (m,c)=>c.toLowerCase())}`);
  } else if (tone === "Warm") {
    opener = sentence(`I wanted to let you know that ${healthSentence.replace(/[.!]+$/, "").replace(/^I\b/,"I").replace(/^(?!I\b)(.)/, (m,c)=>c.toLowerCase())}`);
  } else {
    opener = healthSentence;
  }
  const second = middle ? sentence(middle) : "";
  // If the why card had no but clause, keep its remaining words rather
  // than dropping a confirmed fact.
  const extra = !wellEnough && rest ? sentence(rest) : "";
  return [[opener, extra, second, returnLine]];
}

export function generateDraft({ template, facts, tone }) {
  const recipient = normalizeRecipientValue(fact(facts, "recipient"));
  let subject = "";
  let paragraphs = [];
  let closingKind = "";

  if (template === "schedule-change") {
    const action = fact(facts, "action");
    const current = fact(facts, "current");
    const reason = fact(facts, "reason");
    const commitment = fact(facts, "commitment");
    const day = (
      action.match(/\bto (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i) ||
      action.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i) ||
      ["", ""]
    )[1];
    const currentMeeting = currentMeetingPhrase(current);
    subject = day
      ? `Moving ${currentMeeting} to ${capitalize(day.toLowerCase())}`
      : "Request to change the meeting";
    const cleanAction = lowerFirst(action)
      .replace(/^move meeting\b/i, "move the meeting")
      .replace(/\s+please$/i, "");
    const cannot = reason
      ? `I can't make ${currentMeeting} because ${lowerFirst(reason)}`
      : `I can't make ${currentMeeting}`;
    if (tone === "Formal") {
      paragraphs = [
        [
          sentence(`I am writing to request a change to ${currentMeeting}`),
          sentence(cannot.replace("can't", "cannot")),
          cleanAction
            ? sentence(`I would appreciate it if we could ${cleanAction} instead`)
            : "",
        ],
        [sentence(commitment)],
      ];
    } else if (tone === "Firm") {
      paragraphs = [
        [sentence(cannot), cleanAction ? sentence(`I need to ${cleanAction} instead`) : ""],
        [sentence(commitment)],
      ];
    } else {
      paragraphs = [
        [sentence(cannot), cleanAction ? question(`Could we ${cleanAction} instead`) : ""],
        [sentence(commitment.replace(/^i will/i, "I'll"))],
      ];
    }
  } else if (template === "access-request") {
    const problem = fact(facts, "problem");
    const request = fact(facts, "request");
    const wantsCaptions = /captions?/i.test(`${problem} ${request}`);
    const wantsNotes = /notes/i.test(request);
    subject = wantsCaptions
      ? wantsNotes
        ? "Captions and notes for team meetings"
        : "Captions for team meetings"
      : "Request for access";
    const needLine =
      tone === "Firm" || tone === "Formal"
        ? "This is what I need to do my job on equal footing."
        : "This helps me follow decisions and do my work well.";
    if (tone === "Formal") {
      paragraphs = [
        [sentence("I am writing to request access support"), sentence(problem)],
        [toneRequest(request, tone), needLine],
      ];
    } else {
      paragraphs = [[sentence(problem)], [toneRequest(request, tone), needLine]];
    }
  } else if (template === "generic-fallback") {
    const what = fact(facts, "what");
    const why = fact(facts, "why");
    const request = fact(facts, "request");
    const when = fact(facts, "when");
    const remoteWork = /\b(work|working) (from home|remotely|at home)\b|\btelecommut\w*\b/i;
    const leave = /\b(annual leave|leave request|take leave|request leave|on leave)\b/i;
    const allFacts = facts.map((f) => f.value).join(" ");
    // Subject words must come from confirmed facts, otherwise the export
    // guardrail correctly treats a generic subject as an added fact and
    // locks Copy. Build the subject from the What or Why span itself.
    const subjectSource = /^(in addition|as a result|however|therefore)$/i.test(what.trim())
      ? why
      : what || why;
    if (leave.test(allFacts)) {
      const range = allFacts.match(
        /\b(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+)?(\d{1,2}(?:\s+(?:january|february|march|april|may|june|july|august|september|october|november|december))?)\s+to\s+(?:(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),?\s+)?(\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{4})?)\b/i
      );
      subject = range
        ? `Annual leave request, ${range[1]} to ${range[2]}`
        : "Annual leave request";
    } else {
      subject = remoteWork.test(`${what} ${why}`)
        ? "Working from home today"
        : /\bwork\b/i.test(allFacts)
          ? "Work message"
          : subjectSource
              .replace(/\s+/g, " ")
              .trim()
              .split(/\s+/)
              .slice(0, 7)
              .join(" ")
              .replace(/[.!?]+$/, "");
    }
    subject = subject ? subject.charAt(0).toUpperCase() + subject.slice(1) : "Message";
    // If the user corrected the reason into a sentence that already says
    // they can work from home, do not repeat the same commitment from
    // the What card. The meaning stays in the confirmed Why sentence.
    const whatLine = remoteWork.test(what) && remoteWork.test(why) ? "" : sentence(what);
    const nextStep = fact(facts, "next_step")
      .replace(/^return\b/i, "I will return")
      .replace(/^expect\b/i, "I expect")
      .replace(/^send\b/i, "I will send")
      .replace(/^finish\b/i, "I will finish")
      .replace(/^submit\b/i, "I will submit")
      .replace(/^complete\b/i, "I will complete");
    const healthOrRemote =
      remoteWork.test(`${what} ${why}`) ||
      /\b(fever|sore throat|sick|ill|headache|flu|cough|pain|unwell)\b/i.test(why);
    const main = healthOrRemote
      ? [sentence(why), whatLine]
      : [whatLine, sentence(why)];
    // A When fact that is not already inside the main sentences gets its
    // own short line, so a confirmed day is never dropped silently.
    const mainText = main.join(" ").toLowerCase();
    const whenLine =
      when && !mainText.includes(when.toLowerCase()) && !nextStep.toLowerCase().includes(when.toLowerCase())
        ? sentence(`This is for ${lowerFirst(when)}`)
        : "";
    if (healthOrRemote && /\b(fever|sore throat|sick|ill|headache|flu|cough|pain|unwell)\b/i.test(why)) {
      closingKind = "health";
      paragraphs = healthParagraphs({ what, why, nextStep, tone });
      if (request) paragraphs.push([toneRequest(request, tone)]);
      if (whenLine) paragraphs[0].push(whenLine);
    } else {
      paragraphs = [
        [...main, whenLine],
        [toneRequest(request, tone), sentence(nextStep)],
      ];
    }
  } else {
    // follow-up
    const sent = fact(facts, "sent");
    const reason = fact(facts, "reason");
    const deadline = fact(facts, "deadline");
    const sentSubject = sent
      .replace(/^i sent\s+/i, "")
      .replace(/\s+and have not heard back$/i, "")
      .replace(
        /\s+(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today)$/i,
        ""
      )
      .trim();
    subject = sentSubject ? `Following up: ${lowerFirst(sentSubject)}` : "Following up";
    const ask = deadline ? toneRequest(`Please ${lowerFirst(deadline)}`, tone) : "";
    if (tone === "Formal") {
      paragraphs = [
        [sentence("I am writing to follow up on my earlier message"), sentence(sent)],
        [sentence(reason), ask],
      ];
    } else if (tone === "Firm") {
      paragraphs = [[sentence(sent), sentence(reason)], [ask]];
    } else {
      paragraphs = [[sentence(sent)], [sentence(reason), ask]];
    }
  }

  const bodyParagraphs = paragraphs
    .map((lines) => lines.filter(Boolean).join(" "))
    .filter(Boolean);
  const closing = closingLine(tone, closingKind);
  if (closing) bodyParagraphs.push(closing);
  const body = [greeting(tone, recipient), "", bodyParagraphs.join("\n\n"), "", signOff(tone)].join("\n");
  return { subject, body, placeholder: true };
}

function currentMeetingPhrase(current) {
  const value = current.trim();
  if (!value) return "the meeting";
  if (/^(tomorrow|today)$/i.test(value)) return `${value.toLowerCase()}'s meeting`;
  if (/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(value)) {
    return `the meeting on ${capitalize(value.toLowerCase())}`;
  }
  if (/^(on|at|next week|last week)\b/i.test(value)) return `the meeting ${lowerFirst(value)}`;
  return `the meeting on ${value}`;
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
function lowerFirst(s) {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}
