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
        └─ Vapi outbound agent ─┘                                       │
                                                            ┌───────────┼───────────┐
                                                         dashboard  Google Tasks  digest
```

Every ingest path converges on a single `Call` row, so everything downstream is
shared and a new input source is one adapter rather than a new pipeline.

Transcribing a 30-minute call takes longer than any serverless request budget
allows, so the pipeline runs as a DB-backed job queue rather than inline work.
Ingest enqueues a job and kicks the worker with `after()`; a Vercel cron hits
the same endpoint every minute to retry anything dropped or abandoned. Handlers
are idempotent and keyed on `(callId, type)`, so a retry after a partial
failure never double-creates tasks.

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

You need a Postgres database, a Google OAuth client (with the Tasks and
Calendar APIs enabled on the project), and an Anthropic API key to get as far
as pasting a transcript and seeing tasks come back. Everything else —
Whisper, Blob storage, Twilio, Vapi, Resend — is optional and inert until
configured.

### Google OAuth

Create a Web application OAuth client and add
`http://localhost:3000/api/auth/callback/google` as an authorized redirect URI.
Sign-in requests the Tasks and Calendar scopes up front, so there is no second
consent screen later.

One thing worth knowing: Google only issues a refresh token on the _first_
consent unless you force the prompt. Sign-in sets `access_type=offline` and
`prompt=consent` for exactly this reason — without it, an account that has
signed in before comes back with an access token that dies in an hour and no
way to renew it. The settings page flags this if it ever happens.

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
