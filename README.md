# reactiv3

Turn phone calls into reviewed, actionable tasks.

A call enters the system — as an uploaded recording, a live Twilio call, a
pasted transcript, or a call the AI agent places itself — gets transcribed, and
Claude extracts the commitments buried in it. You review what it found, then
accepted tasks sync to Google Tasks and go out in an email or Slack digest.

## How it fits together

```
        ┌─ upload (audio)      ─┐
        ├─ Twilio recording    ─┤
inputs ─┤                       ├─→ Call ──→ Transcript ──→ Claude ──→ Task[]
        ├─ pasted transcript   ─┤     (job queue: transcribe → extract → sync)
        └─ Vapi agent call     ─┘                                       │
                                                            ┌───────────┼───────────┐
                                                         dashboard  Google Tasks  digest
```

Every ingest path converges on a single `Call` row, so everything downstream is
shared and a new input source is one adapter rather than a new pipeline. The
agent-call path is the exception worth knowing: Vapi's end-of-call report
already contains a transcript, so it skips transcription entirely.

**Why a job queue.** Transcribing a 30-minute call takes longer than any
serverless request budget allows, so the pipeline runs as a DB-backed queue
rather than inline work. Ingest enqueues a job and kicks the worker with
`after()`; a cron hits the same endpoint every minute to retry anything dropped
or abandoned. Jobs are claimed with a conditional update behind
`SELECT … FOR UPDATE SKIP LOCKED`, so two workers can never run the same job,
and a job whose worker died is reclaimed after ten minutes.

**Why every task carries a quote.** Extraction returns a verbatim `sourceQuote`
for each task, and the pipeline checks that the quote actually appears in the
transcript. A quote it cannot locate usually means the model paraphrased, so the
task is flagged in the review UI rather than dropped — a signal to look closer,
not proof it is wrong. That link is what makes reviewing fast: you check one
line, not the whole call.

## Stack

Next.js 15 (App Router) · TypeScript · Tailwind · Prisma + Postgres ·
Auth.js v5 · Claude (`claude-opus-5`) · OpenAI Whisper · Google Tasks &
Calendar · Twilio · Vapi · Resend · Deployed on Vercel

## Local setup

```bash
npm install
cp .env.example .env        # fill in at minimum the "Core" block
npx prisma migrate dev
npm run dev
```

The core block — Postgres, a Google OAuth client, an Anthropic key, and a jobs
secret — is enough to paste a transcript and get tasks back. Everything else is
optional and inert until configured.

### Google OAuth (required)

Create a Web application OAuth client, add
`http://localhost:3000/api/auth/callback/google` as an authorized redirect URI,
and enable the **Google Tasks API** and **Google Calendar API** on the project.
Sign-in requests the Tasks and Calendar scopes up front, so there is no second
consent screen later.

One thing worth knowing: Google only issues a refresh token on the _first_
consent unless you force the prompt. Sign-in sets `access_type=offline` and
`prompt=consent` for exactly this reason — without it, an account that has
signed in before comes back with an access token that dies in an hour and no
way to renew it. The settings page flags this if it ever happens.

### Transcription (optional)

Set `OPENAI_API_KEY` for audio upload and Twilio calls. Whisper rejects uploads
over 25 MB, so long recordings are split on container frame boundaries — WAV at
sample-frame boundaries, MP3 at MPEG frame boundaries. Other formats that exceed
the limit get a clear error rather than a corrupt upload; convert them first.

### Twilio (optional)

Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, and
`APP_URL`, then in the Twilio console point your number at:

| Twilio setting      | URL                          |
| ------------------- | ---------------------------- |
| A call comes in     | `$APP_URL/api/twilio/voice`  |
| Call status changes | `$APP_URL/api/twilio/status` |

Add your number under **Settings → Phone calls** so inbound calls route to your
account. Webhooks are rejected unless they carry a valid `X-Twilio-Signature`,
and the signature is verified against `APP_URL` — so that variable must match
these URLs exactly, including scheme. Locally that means a tunnel URL, not
`localhost`.

Recording is always preceded by a spoken disclosure, on outbound calls as well
as inbound. Many jurisdictions require all-party consent and the other side has
no other way to learn a recording is running, so the text can be reworded but
not removed.

### Vapi agent calls (optional)

Set `VAPI_API_KEY`, `VAPI_PHONE_NUMBER_ID`, and `VAPI_WEBHOOK_SECRET`. The
webhook at `$APP_URL/api/vapi/webhook` refuses every request when no secret is
configured rather than failing open. The agent is instructed never to invent
facts or make commitments on your behalf, to leave a short voicemail if it
reaches one, and to end the call if asked.

### Digests (optional)

`RESEND_API_KEY` + `DIGEST_FROM_EMAIL` for email. For Slack, a **bot token**
with `chat:write` plus a channel ID — not an incoming-webhook URL, which
carries its secret in the path where it lands in logs and error reports.

### Deploying

Set the same variables in Vercel, plus `BLOB_READ_WRITE_TOKEN` for uploads.
Environment variables are read per request, but running instances keep the
environment they started with — redeploy after saving them.

Until the required variables are set, every page renders a setup screen naming
exactly which ones are missing, and the cron endpoints answer `503` with the
same list instead of a stack trace. That is the expected look of a deployment
that has never been configured; it is not a build failure.

Vercel's cron sends `Authorization: Bearer $CRON_SECRET`. Both `CRON_SECRET` and
`JOBS_SECRET` are accepted, so setting either one works — but `JOBS_SECRET` is
still required, because it is what the app presents to itself when `after()`
kicks the queue on ingest.

### Database connections

Two URLs, because they have different jobs:

- **`DATABASE_URL`** — what the app runs on. In production it points at a
  connection pooler. Serverless scales to many short-lived instances, and if
  each opens its own direct Postgres connection you exhaust the server's limit
  long before traffic gets interesting. On Supabase that means port **6543**,
  the `postgres.<ref>` username, the `pooler.supabase.com` host, and
  `?pgbouncer=true&connection_limit=1`.
- **`DIRECT_URL`** — migrations only, port **5432**. A pooler in transaction
  mode can't run the session-level statements DDL needs. Nothing else reads
  this: the client, `prisma generate`, `next build`, and the whole test suite
  work with `DATABASE_URL` alone, so it can stay unset until you migrate.

If the database is shared with another app, append `?schema=<name>` to both so
the tables land in their own namespace instead of `public`.

## Scripts

| Command              | What it does                                    |
| -------------------- | ----------------------------------------------- |
| `npm run dev`        | Dev server                                      |
| `npm run build`      | Production build (runs `prisma generate` first) |
| `npm run typecheck`  | `tsc --noEmit`                                  |
| `npm run lint`       | ESLint                                          |
| `npm test`           | Vitest                                          |
| `npm run db:migrate` | Create and apply a migration                    |
| `npm run db:studio`  | Prisma Studio                                   |

## Tests

The default suite is offline and free. Two groups opt in:

- **Database tests** (queue claiming, the extract pipeline, Google sync) run
  when `DATABASE_URL` is set. The no-double-claim guarantee lives in SQL, so
  asserting it in TypeScript alone would prove nothing.
- **Live API test** runs with `RUN_LIVE_API_TESTS=1` and an Anthropic key:

  ```bash
  RUN_LIVE_API_TESTS=1 ANTHROPIC_API_KEY=... npx vitest run test/extract.live.test.ts
  ```

  It checks the things fixtures cannot: that a real response parses, that a
  Friday deadline on a Tuesday call resolves to a real date, and that every
  `sourceQuote` is genuinely verbatim.
