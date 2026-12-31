# Briefhands

Sign your message. Send a real email.

Briefhands helps a Deaf worker turn a short signed ASL message into a
complete work email draft, not just a transcript. The user owns the
meaning. Briefhands helps compose the full email in a Direct, Warm,
Firm, or Formal tone, adding polite framing while never inventing
facts. The user confirms every fact, can confirm all safe facts with
one tap while Risk facts still need their own check, can optionally
sign a single part again on its own card only if that fact is wrong or
empty, then copies the draft and sends it from their own email.
Briefhands never sends the email. There is no send button anywhere.

- Live prototype: https://briefhands.dekapizz.workers.dev/
- Demo video: https://youtu.be/aGrz3W_h5Ko

Built for the IRIS 5 Hackathon with the Sign-Speak API.

## How it works

1. Sign. Upload a video or record now, or open a clearly labelled
   sample to see the flow.
2. Text. The Sign-Speak API reads the signs through
   `POST /v1/sign/translations` and polling, and returns a transcript.
   The wait screen shows honest elapsed time, about 20 to 40 seconds
   for a short clip. Low confidence parts are marked Check.
3. Facts. Briefhands proposes fact cards only from words present in
   the transcript. Confirm all safe facts confirms only filled
   non-Risk cards. Risk facts, names, dates, numbers, negations, and
   empty cards still need the user's own check. A Risk negation on a
   health card can be fixed by tapping what they mean. Typing is the
   last resort. The recipient is asked about, never guessed.
4. Sign this part, optional. Every fact card can be signed again on
   its own, only if that fact is wrong or empty. The new transcript
   replaces only that card and returns to unconfirmed.
5. Draft. The user picks a tone and gets a complete email built only
   from confirmed facts. Copy stays locked until every fact is
   confirmed and the fact check finds no new name, date, or number.

## Run it

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. Sample cards work with no video
leaving the browser. Live transcription needs the proxy in `proxy/`
locally or the Cloudflare Worker in `proxy-worker/`, with the
Sign-Speak secret key held server side as `SIGN_SPEAK_API_KEY`. The
key never ships in frontend code and is not in this repository.

## Test it

```sh
npm test
node --test proxy-worker/worker.test.mjs
node --test proxy/server.test.mjs
```

App tests 126 of 126, Worker proxy tests 13 of 13, Node proxy tests
6 of 6 on the final build.

## Layout

- `index.html`, `styles.css`: the four step page, Sign, Text, Facts,
  Draft.
- `src/signSpeakClient.js`: the only module that talks to Sign-Speak,
  through the proxy transport.
- `src/factExtractor.js`: bounded hybrid transcript to fact cards.
- `src/factChoices.js`: tap what you mean choices for health
  negation, built only from symptoms already in the transcript.
- `src/guardrails.js`: confirmation gate, Risk flags, draft fact
  check. Code decides, wording only proposes.
- `src/draftGenerator.js`: tone aware complete email from confirmed
  facts only.
- `proxy-worker/`: Cloudflare Worker, frontend plus proxy in one
  origin, rate limit, daily cap, origin check, kill switch, polling
  retry.
- `proxy/`: local Node proxy reference.

## Honest limitations

Briefhands has not yet been validated with Deaf users or fluent ASL
signers, and we do not claim that validation. The Sign-Speak API can
read negation and proper names wrong, sometimes with high confidence,
so checking every fact is mandatory. The first version is for short
work emails. It is not an interpreter and not for medical or legal
emergencies.

## Attribution

The signed clip in the demo video comes from the FLEURS-ASL dataset,
licensed under CC BY-SA 4.0. The signer face is blurred in the demo.
