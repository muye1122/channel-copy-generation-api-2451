# Channel Copy Generation API

One request turns one set of highlights into channel-specific L2 drafts. Single-channel and one-draft multi-channel batches are supported. Child jobs run in parallel; a failed channel does not block its siblings. Every draft lands in an in-memory review queue only.

## Honest scope statement

This is a **runnable, self-contained implementation with an in-memory data layer and a mock model gateway**, not a production deployment.

- Implemented for real: request validation, parent/child job creation, parallel child execution, per-channel failure isolation, job aggregation, review queue, daily cap counted by channels, OpenAPI document, React demo workbench, API/integration tests, browser flow tests.
- Mocked by design (the upstream model gateway and AI review queue are external dependencies): `mock-server/generate.js` produces deterministic **synthetic** copy after a fixed latency, and `mock-server/index.js` exposes the gateway contract. No network call, no real model, no real organization data.
- Deliberately absent: persistence, authentication, rate-limit storage, real publish/send parameters, real client name, and any amount calculation. Cost wording is copied from the assembler-supplied `cost_text` field; the generator never computes a number.
- All example content is fictional/synthetic. No real personal or enterprise information is included.

## Stack

Node 22+, Express 4, in-memory `Map` stores, Playwright with the system-installed Microsoft Edge (`channel: 'msedge'`), React 18, Vite 6.

No browser download is needed: the browser tests drive the installed Edge. During installation you can set `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` to make that explicit.

## Run

```bash
npm install
npm run build          # produces dist/ consumed by the Express server
npm start              # http://127.0.0.1:3000
```

For the React dev server with an API proxy, run `npm run dev` (Vite at 5173 proxies `/api` to 3000; start `npm start` first).

## Test

```bash
npm test               # unit/integration tests, then Playwright flow tests
npm run test:unit      # node:test API and concurrency tests
npm run test:e2e       # Playwright tests in msedge; builds and starts the server
```

The Playwright web server runs on port 4173 by default; set `E2E_PORT` to override it.

## API

### `POST /api/ops/channel-copy/generate`

```json
{
  "event_id": "EVT-SYN-1001",
  "channels": ["wechat_article", "xiaohongshu", "community", "notice"],
  "highlights": [
    "Synthetic salon opens member registration",
    "Fictional firms share collaboration cases",
    "Review queue keeps drafts private until cleared"
  ],
  "tone": "formal",
  "notice_type": "event",
  "cost_text": "Cost wording is supplied by the assembler."
}
```

Rules: `event_id` **or** `manual_inputs` is required; `channels` holds 1–4 unique values from `wechat_article`, `xiaohongshu`, `community`, `notice`; `highlights` has exactly 3 non-empty strings of at most 50 characters; `tone` is `formal` or `casual`; `notice_type` is required when `notice` is selected. Invalid input returns `422` with a `details` array. Exceeding the channel-based daily cap returns `429`.

Response `202`:

```json
{
  "parent_job_id": "…uuid…",
  "children": [
    { "channel": "wechat_article", "job_id": "…uuid…" },
    { "channel": "xiaohongshu", "job_id": "…uuid…" }
  ]
}
```

In this mock build the parallel batch settles before the `202` response is emitted, so the aggregation endpoint is immediately observable. Child execution uses `Promise.all` over the shared generation pipeline — the Node equivalent of a `gather` — with one child job and one L2 draft per channel.

### `GET /api/ops/jobs/{parent_job_id}`

Returns `parent_job_id`, aggregate `status` (`running`, `drafted`, `partially_drafted`, `failed`), a `summary` of drafted/failed/total, and each child's `channel`, `job_id`, `status`, `draft_id`, and `error` when present. Unknown id returns `404`.

### Other endpoints

- `GET /api/ops/review-queue` — all pending drafts.
- `GET /api/ops/usage` — channels consumed today and the configured cap.
- `GET /api/openapi.json` — OpenAPI 3.0 document for the generate and aggregation endpoints.
- `GET /api/health` — health probe used by the browser test web server.

There is no publish, send, or amount-computation endpoint.

## Configuration

Environment variables: `PORT` (default `3000`), `DAILY_CHANNEL_CAP` (default `100`), `MOCK_LATENCY_MS` (default `150`). For deterministic tests only, the request headers `x-mock-latency-ms` and `x-mock-fail-channels` override the mock gateway behaviour; they are not part of the production API contract.

## Acceptance mapping

| Criterion | Evidence |
| --- | --- |
| Four channels, four drafts, elapsed below the serial sum | `tests/generate.test.js` (fixed-latency integration test), `tests/flow.spec.js` (UI flow) |
| Only XiaoHongShu fails, other three stay drafted | `tests/generate.test.js`, `tests/flow.spec.js` |
| `notice` without `notice_type` returns `422` | `tests/generate.test.js`, `tests/flow.spec.js` |
| Duplicate channels return `422` | `tests/generate.test.js`, `tests/flow.spec.js` |

Actual command output is recorded in `验证记录.md`.

## Integration points

`mock-server/index.js` implements the gateway contract used by the API. Replacing it with the real S5-GW adapter requires the same `generate(request)` shape returning one L2 draft; the review queue can be swapped at the `drafts`/`reviewQueue` stores in `server.js`. All business identifiers are UUIDs; no monetary value is stored or computed.

## File map

- `server.js` — Express app, validation, job aggregation, OpenAPI document, static demo hosting.
- `mock-server/index.js`, `mock-server/generate.js` — gateway stub and synthetic channel templates.
- `src/App.jsx`, `src/main.jsx`, `src/styles.css` — React demo workbench.
- `index.html`, `vite.config.js`, `playwright.config.js` — build and browser test configuration.
- `tests/generate.test.js`, `tests/flow.spec.js` — API/integration and browser flow tests.
