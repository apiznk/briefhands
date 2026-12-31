// mockData.js
// Demo scenarios. Mock transcripts stand in for Sign-Speak output until the
// real API is integrated. Expected emails are the quality bar from
// build-plan.md section 7 and double as acceptance tests.

export const MOCK_SCENARIOS = [
  {
    id: "meeting-change",
    title: "Scenario A: Meeting change",
    template: "schedule-change",
    transcript: {
      source: "mock",
      phrases: [
        { text: "Message for my team lead.", confidence: 0.95, startSec: 0 },
        { text: "Tomorrow meeting I cannot come.", confidence: 0.93, startSec: 0 },
        { text: "My child is sick.", confidence: 0.96, startSec: 2 },
        // Planted uncertainty: the day must be confirmed by the user.
        { text: "Move meeting to Thursday morning please.", confidence: 0.61, startSec: 4 },
        { text: "I will finish the report before Thursday.", confidence: 0.9, startSec: 7 },
      ],
      fullText:
        "Message for my team lead. Tomorrow meeting I cannot come. My child is sick. Move meeting to Thursday morning please. I will finish the report before Thursday.",
      overallConfidence: 0.85,
    },
  },
  {
    id: "access-request",
    title: "Scenario B: Access request",
    template: "access-request",
    transcript: {
      source: "mock",
      phrases: [
        { text: "Email for my manager.", confidence: 0.95, startSec: 0 },
        { text: "Team meeting captions not working.", confidence: 0.92, startSec: 0 },
        { text: "Last week captions off.", confidence: 0.88, startSec: 3 },
        { text: "I miss decisions.", confidence: 0.95, startSec: 5 },
        { text: "Please turn on captions every meeting.", confidence: 0.94, startSec: 7 },
        { text: "Also send notes after.", confidence: 0.9, startSec: 10 },
      ],
      fullText:
        "Email for my manager. Team meeting captions not working. Last week captions off. I miss decisions. Please turn on captions every meeting. Also send notes after.",
      overallConfidence: 0.92,
    },
  },
  {
    id: "follow-up",
    title: "Scenario C: Follow-up",
    template: "follow-up",
    transcript: {
      source: "mock",
      phrases: [
        { text: "Message for my manager.", confidence: 0.95, startSec: 0 },
        { text: "I sent budget request Monday.", confidence: 0.89, startSec: 0 },
        { text: "No answer yet.", confidence: 0.97, startSec: 3 },
        { text: "Project starts next week.", confidence: 0.91, startSec: 5 },
        { text: "Please reply by Friday.", confidence: 0.72, startSec: 7 },
      ],
      fullText:
        "Message for my manager. I sent budget request Monday. No answer yet. Project starts next week. Please reply by Friday.",
      overallConfidence: 0.87,
    },
  },
];

export const TONES = ["Direct", "Warm", "Firm", "Formal"];

// One example sentence per tone. The UI shows the example, not only the
// abstract label, so the choice is visible instead of guessed.
export const TONE_EXAMPLES = {
  Direct: "Please reply by Friday.",
  Warm: "Could you please reply by Friday? Thank you so much.",
  Firm: "I need your reply by Friday.",
  Formal: "I would appreciate your reply by Friday.",
};
