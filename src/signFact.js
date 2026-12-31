// signFact.js
// Sign one fact part again without redoing the whole message. The user
// signs only this column, for example a name after Ms., a reason, or a
// next step. The live transcript replaces only that card, stays
// unconfirmed, and keeps Risk flags for negation, name, date, number.
// Typing stays the last resort, never the main path. Nothing here
// falls back to sample text.

import { annotateFact } from "./guardrails.js";
import { honorificOf, normalizeRecipientValue } from "./factChoices.js";

function cleanTranscript(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .replace(/^(he|she) said,?\s*/i, "")
    .replace(/^["“”']+|["“”']+$/g, "")
    .trim();
}

// A signed name may arrive as a short phrase. Keep the name words only,
// preserve a title the user already tapped, and capitalise only the
// first letter when the transcript clearly gives a lower case name.
export function signedRecipientValue(currentValue, transcriptText) {
  const tappedHonorific = honorificOf(currentValue);
  let text = cleanTranscript(transcriptText)
    .replace(/[.!?]+$/, "")
    .replace(/^(message|email|letter)\s+(for|to)\s+/i, "")
    .replace(/^(dear|hello|hi)\s+/i, "")
    .trim();
  const signedHonorific = text.match(/^(Mr\.|Mrs\.|Ms\.|Dr\.)\s+(.+)$/i);
  if (signedHonorific) {
    return normalizeRecipientValue(`${signedHonorific[1]} ${signedHonorific[2]}`);
  }
  // Drop filler verbs a short name clip may carry, keep the name itself.
  text = text.replace(/^(my name is|this is for|for|to)\s+/i, "").trim();
  const name = text
    ? text.charAt(0).toUpperCase() + text.slice(1)
    : "";
  if (!name) return tappedHonorific || "";
  return tappedHonorific
    ? normalizeRecipientValue(`${tappedHonorific} ${name}`)
    : name;
}

export function signedFactValue(fact, transcriptText) {
  const text = cleanTranscript(transcriptText);
  if (!text) return "";
  if (fact?.id === "recipient") return signedRecipientValue(fact.value, text);
  return text;
}

// Pure replacement, testable with a mock transcript. Only this fact
// changes, it is unconfirmed again, and Risk is re-annotated.
export function applySignedFact(fact, transcriptText) {
  const value = signedFactValue(fact, transcriptText);
  if (!value) throw new Error("sign_fact_empty");
  return annotateFact({ ...fact, value, confirmed: false });
}

// Transcribe one short clip for one fact. The caller injects the live
// transcribe function, in the app that is transcribeVideo through the
// proxy transport, in tests a mock transport. An error propagates
// plainly, the old fact value stays untouched, no sample fallback.
export async function transcribeFactPart(fact, blob, { transcribe } = {}) {
  if (!blob) throw new Error("sign_fact_no_video");
  if (typeof transcribe !== "function") throw new Error("sign_fact_no_transport");
  const transcript = await transcribe(blob);
  const text = cleanTranscript(transcript?.fullText || transcript?.text || "");
  if (!text) throw new Error("sign_fact_empty");
  return { fact: applySignedFact(fact, text), transcript };
}
