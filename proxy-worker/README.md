# Briefhands proxy, Cloudflare Worker port

Ported locally 21 Dec 2026 from the Node proxy in `../proxy/`, which
stays untouched as the local reference. Not deployed, no Cloudflare
account touched, no real key used, no Sign-Speak credit spent.
Sumadi decision 21 Dec 2026: host is Cloudflare, deploy stays
29 to 30 Dec 2026, judges get live API until 5 Jan 2027. Full
reasoning in `../../host-decision-2026-12-21.md`.

## Contract, identical to the Node proxy

- `POST /api/translations` with `{ model, input: { data, mime_type } }`.
  Defaults `iris.5.view` and `video/mp4`. Only the four iris.5 models
  and `video/mp4`, `video/webm`, `video/quicktime` pass. Data must be
  base64, at least 100 chars. Extra client fields are stripped.
- Payload cap 12 MB, refused with 413 `payload_too_large`, checked on
  the declared content length first, then on the real bytes.
- Rate limit 6 creates per sliding hour per IP, 429 `rate_limited`.
  Daily cap 50 creates per UTC day across everyone, 429
  `daily_cap_reached`. Polls never count. A create that fails
  upstream still consumed budget, same as the Node proxy.
- `GET /api/translations/:id` forwards the poll, ids limited to
  letters, digits, underscore, hyphen, max 128 chars, else 404.
- `GET /healthz` returns ok, enabled, keyConfigured, and
  limitsBackend. It never returns the key. limitsBackend is the one
  addition over the Node proxy, so smoke tests can prove KV is bound.
- Kill switch `PROXY_ENABLED=false` returns 503
  `proxy_disabled_sample_fallback` on create and poll, so the app can
  offer the labeled sample path. Missing key returns 503
  `key_not_configured`.
- Origin check: a request carrying an Origin that is not exactly
  `ALLOWED_ORIGIN` gets 403 `origin_not_allowed`. Localhost origins
  pass only while `ALLOWED_ORIGIN` is unset, for local testing.
  Requests with no Origin header pass, same as the Node proxy.
- Upstream is `https://api.sign-speak.com/v1/sign/translations` and
  `/v1/sign/translations/:id`, key sent only as the `x-api-key`
  header from the `SIGN_SPEAK_API_KEY` env binding. No key value in
  code, bodies and keys never logged.
- Upstream status and JSON pass through honestly. Timeout is 504
  `upstream_timeout`, unreachable upstream is 502
  `upstream_unreachable`, empty or non JSON upstream body keeps the
  upstream status with `upstream_empty`. Nothing falls back to
  sample text silently, the frontend decides what to show.
- One Worker only error: if KV is unreachable, create fails closed
  with 503 `limits_unavailable` instead of spending credit with no
  brake. The Node proxy cannot hit this, its counts live in process.

## Limits storage, read this before deploy

Counts persist in the KV binding `RATE_LIMIT_KV`, keys `ip:<ip>`
holding create timestamps for the sliding hour, TTL 3600 seconds,
and `day:<yyyy-mm-dd>` holding the daily count, TTL 172800 seconds.
Two KV writes per allowed create, so cap 50 means about 100 writes
per day, far under the free KV write quota.

If the KV binding is absent, counts fall back to in-memory state in
the isolate. That fallback is for local tests only. It resets when
the isolate recycles and is not shared across isolates, so in
production it is not a real brake. `/healthz` reporting
`limitsBackend: "memory"` on the deployed Worker means the binding
is missing and deploy is not done, fix it before sharing the link.

Honest limit of KV: no atomic increment, reads eventually
consistent, so a burst of truly simultaneous creates can overshoot
the caps slightly. At judge scale this is accepted. If that ever
stops being acceptable, the upgrade path is a Durable Object counter,
not a bigger cap.

Client IP comes from `CF-Connecting-IP`, which Cloudflare sets at
the edge. The `x-forwarded-for` fallback exists for local runs only.

## Tests

```sh
node --test proxy-worker/worker.test.mjs
node --test proxy/server.test.mjs
npm test
```

Worker tests run fully local with a fake upstream and a fake KV:
healthz, kill switch 503, missing key 503, foreign origin 403,
oversized payload 413, create forwarding with header and stripped
body, polling, validation, rate limit persisting in KV across
handler instances, daily cap across IPs, upstream error passing
through with no fallback, in-memory fallback labelled in healthz,
and KV failure failing closed.

## Deploy day, 29 to 30 Dec 2026, still waiting

Nothing below has been done. Do it in one session, in this order.

1. Deploy the frontend static first, record its exact origin.
   Frontend and proxy must end up on one origin, because the
   frontend transport calls `/api/translations` and `/healthz`
   relative to its own origin. Two workable shapes, pick the one
   with fewer steps on the day: one Worker serving static assets
   plus this handler, or Cloudflare Pages with Pages Functions
   wrapping this handler. A separate workers.dev origin would force
   a frontend base URL change and cross origin CORS, avoid it.
2. Create the KV namespace, put its real id into `wrangler.toml`
   replacing the placeholder, binding name `RATE_LIMIT_KV`.
3. Set the secret binding `SIGN_SPEAK_API_KEY` through the secret
   flow, value never in chat, code, or this repo.
4. Set vars: `ALLOWED_ORIGIN` to the exact frontend origin, no
   wildcard, `RATE_LIMIT` 6, `DAILY_CREATE_CAP` 50,
   `PROXY_ENABLED` true. Optional `MAX_BODY_BYTES`, default 12 MB,
   and `RATE_LIMIT_PER_HOUR` is accepted as an alias of `RATE_LIMIT`.
5. Deploy the Worker or Functions, then check `/healthz` shows
   enabled true, keyConfigured true, limitsBackend kv. Anything
   else means stop and fix before sharing the link.
6. Smoke test from a real browser, not from the VM, since VM egress
   to workers.dev is known to return empty. One short clip only,
   then check usage in the Sign-Speak portal and stop burning
   credit.
7. CPU check is part of that smoke test, not optional. Workers free
   tier allows 10 ms CPU per invocation, waiting on fetch does not
   count, but parsing and validating a multi MB base64 body does.
   Upload a realistically large clip from the browser and confirm
   the create completes. If large bodies die on CPU, the fix is
   streaming validation or a smaller payload cap, decided with
   Sumadi, never a silent sample fallback.
8. Lock the prototype link for submission, do not change the origin
   after submit, monitor until 5 Jan 2027.
9. After 5 Jan 2027, set `PROXY_ENABLED=false` or delete the Worker,
   then rotate or revoke the key in the portal.
