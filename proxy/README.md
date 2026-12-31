# Briefhands proxy, deploy checklist

Built and tested locally 18 Dec 2026. Not deployed, no credit spent.
Plan agreed with Sumadi 18 Dec 2026: sample mode for testing now,
deploy this proxy publicly only near hackathon close, about 29 to
30 Dec 2026, before the 31 Dec 2026 11:59 PM ET submit deadline.
Judges get live API through judging until 5 Jan 2027, and the window
where strangers could burn the $100 credit stays short.

## What it does

- `POST /api/translations` validates model, mime type, and payload
  size, applies per IP rate limit and a daily create cap, then
  forwards to `POST https://api.sign-speak.com/v1/sign/translations`
  with the Secret key from the server environment only.
- `GET /api/translations/:id` forwards the poll. Polls do not count
  against the create budget.
- `GET /healthz` reports enabled and whether a key is configured.
  It never returns the key.
- `PROXY_ENABLED=false` is the kill switch. The app then receives
  503 `proxy_disabled_sample_fallback` and should show sample mode.
- Bodies and keys are never logged.

## Tests

```sh
node --test proxy/server.test.mjs
```

6 of 6 pass with a fake upstream on 18 Dec 2026: forwarding shape,
poll by id, validation before upstream, kill switch, rate limit,
daily cap, foreign origin refusal, oversized body 413.

## Deploy day, about 29 to 30 Dec 2026

1. Pick the host and set environment variables there, never in code
   or chat: `SIGN_SPEAK_API_KEY` (the Briefhands Secret key from
   client.sign-speak.com), `ALLOWED_ORIGIN` (exact prototype origin,
   no wildcard), optionally `RATE_LIMIT_PER_HOUR` (default 6),
   `DAILY_CREATE_CAP` (default 50), `MAX_BODY_BYTES` (default 12 MB).
2. Start with `node proxy/server.mjs`, check `/healthz` shows
   enabled true and keyConfigured true.
3. Wire the frontend transport to the proxy. The adapter already
   accepts a caller supplied transport, so the shape is:

```js
const transport = async (method, path, body) => {
  const res = await fetch(PROXY_BASE + path.replace("/sign", ""), {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
```

   On a 503 from the proxy, fall back to the labeled sample path.
4. One live smoke test with the short sample clip only, confirm
   usage in the portal, then leave it. Do not burn credit iterating.
5. After 5 Jan 2027, set `PROXY_ENABLED=false` or delete the
   service and revoke or rotate the key in the portal.

## Still open before deploy

- Host choice and its cost, needs Sumadi verdict. Free tiers that
  sleep are risky during judging, a sleeping proxy reads as broken.
- Dollar counting per input second is still unverified, so the
  daily cap is the real credit brake, tune it once portal usage
  from the smoke test is visible.
- Retention and sample caching terms still unverified in the portal.

## Local live test, 20 Dec 2026

Run `python3 proxy/local_dev.py` from the app folder. It serves the
app and the proxy on one origin at http://127.0.0.1:8787, forwarding
with the registered connector credential server side. Local only, do
not deploy this file. Verified live through the UI upload path on
20 Dec 2026, see ../../api-usage-log.md.
