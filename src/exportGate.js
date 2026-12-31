// exportGate.js
// Copy and Save as file are allowed only for a present draft that has
// just passed the confirmation gate and the draft fact check. This module
// does not change fact detection. It only decides the export state.

import { checkDraftFacts, confirmationGate } from "./guardrails.js";

export function draftExportState({ subject, body, facts, needsRecheck = false }) {
  if (needsRecheck) {
    return { allowed: false, kind: "needs-recheck", addedFacts: [] };
  }

  if (!subject.trim() || !body.trim()) {
    return { allowed: false, kind: "no-draft", addedFacts: [] };
  }

  if (!facts.length || !confirmationGate(facts).ok) {
    return { allowed: false, kind: "facts-unconfirmed", addedFacts: [] };
  }

  const check = checkDraftFacts(`${subject}\n${body}`, facts);
  if (!check.ok) {
    return { allowed: false, kind: "risk", addedFacts: check.addedFacts };
  }

  return { allowed: true, kind: "clean", addedFacts: [] };
}
