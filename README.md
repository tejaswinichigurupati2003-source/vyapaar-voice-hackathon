# Vyapaar Voice

A mobile-friendly business workspace for recording udhaar, repayments, expenses, sales, and stock changes. This folder is a separate working copy of the supplied hackathon ZIP. The original ZIP is unchanged. The ZIP’s private `.env` was deliberately excluded.

## Hackathon judging: start with one command

From a fresh public GitHub clone, with Docker Engine and Docker Compose installed:

```sh
docker compose up --build
```

Open **http://localhost:3000**. This serves the real welcome screen, its interactive guest demo, and account workspaces. No `.env` file, API keys, cloud database, or manual migrations are required. Compose builds the app, starts its bundled PostgreSQL database, waits for database health, and automatically applies migrations before exposing the app on port 3000. Customer accounts and records persist in a named Docker volume.

Text commands, confirmation, the daily dashboard, customer histories, and stock alerts work without keys. Voice displays an unavailable message until a speech provider is configured; WhatsApp is disabled by default. The bundled `change-me` database password is only a local setup value, and PostgreSQL is not exposed as a host port. `.dockerignore` excludes local credentials and environment files from the image. `.env.example` documents optional manual configuration.

Stop with `docker compose down`. This preserves the database volume. Docker verification on the development machine is limited because Docker is not installed; migration and server startup are checked separately against a fresh database without an environment file or API keys.

## Try it now — no accounts or API keys

Requires Node.js 20 or newer. Dependencies from the supplied archive are included in this local copy.

Double-click **START-DEMO.cmd**, or open a terminal in this folder and run:

```powershell
npm run demo
```

Open **http://127.0.0.1:3000**. If dependencies are missing after copying the project elsewhere, run `npm install` first.

The demo is bound to your computer’s loopback address. Each browser cookie gets an isolated sample workspace. No registration, PostgreSQL instance, paid API, or WhatsApp account is needed. **Sample data is held in memory and disappears when the server restarts.** Use the reset button to restore the sample workspace. Refreshing the page retains data while the same server and browser session remain active.

Try these commands in the text box:

- `Ramesh ko 500 udhaar diya`
- `Sita se 1000 payment received`
- `700 auto expense`
- `Ramesh ka balance kitna hai`
- `Show shirt stock`
- `Remove 2 shirts from stock`
- `Sold 3 blouses for 900`
- `Anita ko 200 udhaar diya`
- `Ramesh ko 2000 refund kar do`

Select **Review command**, check the interpreted details, then **Confirm and record**. Read-only queries answer directly. Refunds and similar requests create pending records; this app does not move money or provide a separate approval interface.

Audio capture is enabled in the hosted demo when the server-side speech key is configured. Clips stop after 20 seconds, are limited to 3 MB, and require browser microphone permission. Typed commands use a deliberately limited English/Hinglish parser. It rejects negative values, decimal amounts, ambiguous multiple amounts, and oversized numbers rather than silently truncating them. Commands are entered in whole rupees; stored balances use paise. This is a hackathon prototype, not an accounting-grade ledger.

## Hackathon judges: no login required

The connected server now opens a public welcome page at /. Its main action launches /demo/ immediately, without registration or provider keys. Each browser gets isolated sample balances, stock, and entries. Guests can review and confirm commands, reset their workspace, and inspect an explicitly illustrative WhatsApp conversation. Demo voice uses the configured server-side speech provider with usage limits (five clips per visitor per day and fifty total per day). The WhatsApp preview sends no real messages.

Use /workspace for the authenticated merchant app. Its sign-in screen also includes a prominent Try the interactive demo link. The restricted public tunnel exposes the welcome page and the demo only; connected account APIs and the credential setup page remain private.

A Cloudflare quick-tunnel link is a temporary preview: the computer and tunnel must stay running, and the URL can change after a restart. Use stable hosting before submitting a permanent judging URL.

## What was built in this pass

- Responsive workspace with balance and inventory summaries, sample commands, customer cards, activity history, and a sample-data reset.
- An independent, immediately runnable local demo with shared parsing and mutation validation.
- Server-owned confirmation drafts: the confirmed amount and operation come from the stored draft, not browser-supplied intent fields. Drafts expire after five minutes and are single-use.
- Stable retry keys in the browser and idempotent confirmations; the PostgreSQL path also serializes concurrent retries and customer creation.
- Validation for supported mutation types, positive amounts/quantities, available stock, and repayments exceeding outstanding balances.
- Stale confirmations are cleared when the transcript changes. Recording handles release during microphone permission, actual recorder MIME types, keyboard control, and stopped microphone tracks.
- 26 automated tests covering the demo, Twilio signatures, speech adapters, and PostgreSQL-backed WhatsApp workflow.

## Run with persistent PostgreSQL and voice

Stop the demo first if using the same port.

```powershell
Copy-Item .env.example .env
# Edit .env with your own database URL and provider keys.
npm run db:local
# Use the local database connection created by that command, or your own PostgreSQL.
npm run migrate
npm start
```

Docker is optional if you already have PostgreSQL elsewhere. The migration runner applies every pending SQL file in the migrations directory. Run migrations before using this version of the connected server. Open http://localhost:3000 and register your merchant account. The database and each merchant’s records are separated by authenticated server-side tenant filters.

- `DATABASE_URL` is required for `npm start`, not for `npm run demo`.
- `GROQ_API_KEY` enables audio transcription. Without it, type commands.
- `OPENROUTER_API_KEY` enables structured AI intent extraction; otherwise the shared parser runs. Set `OPENROUTER_MODEL` to a model available in your account. The supplied default model was retained and has not been live-verified in this build.
- Provider keys stay on the server. Use HTTPS when hosting to enable microphone access outside localhost.

The connected path uses the existing Groq and OpenRouter integrations. No live provider calls, real merchant data, or existing credentials were used for development. A project-local PostgreSQL instance is available through npm run db:local. All five migrations and the WhatsApp workflow have now been integration-tested in an isolated PostgreSQL schema. Live speech and WhatsApp verification still require the configured accounts.

## Tests

```powershell
npm test
```

The suite covers review without writes, stored confirmation details, concurrent retry handling, consumed drafts, balance/stock lookups, high-risk blocking, insufficient inventory, overpayments, session isolation, reset, successful ordinary operations, and invalid numeric inputs. Tests need permission to open and connect to localhost ports.

## WhatsApp: Twilio + Sarvam

The selected transport is Twilio's trial WhatsApp environment. Your personal WhatsApp stays unchanged and messages a separate test bot number. Meta Cloud API transport is retained as an alternative.

Implemented: official Twilio signature verification, durable inbound queue, duplicate protection, retries and leases, phone-bound one-time linking with consent, exact confirmation codes, shared ledger services, Sarvam transcription and Ogg/Opus replies, signed audio links, delivery checkpoints, and STOP/disconnect handling. The 26-test suite covers the demo, provider adapters, and the actual PostgreSQL workflow.

### Startup

Run these in separate terminals in this project folder as needed:

1. `npm run db:local` — optional PostgreSQL on port 55432. Preserves existing .env and its database URL.
2. `npm run migrate` — applies all five migrations to the configured database.
3. `npm run setup:local` — private credential page at http://127.0.0.1:3101.
4. `node scripts/whatsapp-tunnel.js` — Windows x64 helper downloads Cloudflare's official client, publishes the restricted bridge, and saves the temporary HTTPS origin to .env.
5. `npm start` — connected app at the PORT in .env, currently http://127.0.0.1:3100.
6. `npm run whatsapp:worker` — start one worker for the trial's rate limit.

Restart the app and worker after changing configuration. Keep the tunnel running. Its URL changes on restart, requiring an update in Twilio's **Receive a message → Auto-reply settings → Custom → Webhook URL**, using `https://YOUR-TUNNEL/webhooks/twilio/whatsapp` and **HTTP POST**.

The public tunnel allows the judge welcome page, isolated guest demo, signed webhooks, and token-protected audio downloads. It does not publish connected workspaces or the credential page. Private credentials and local database files are ignored by Git.

### Credentials

- Twilio Account SID, existing Auth Token, and the exact sandbox sender shown in your account.
- PUBLIC_BASE_URL: generated by the tunnel helper.
- SARVAM_API_KEY: enables Sarvam speech-to-text and, when WHATSAPP_TTS_ENABLED=true, spoken replies.
- Gemini is optional. The existing AI intent path uses OPENROUTER_API_KEY and OPENROUTER_MODEL; a direct Gemini API key is not currently used. Basic English/Hinglish commands work without an LLM key.
- Groq STT and OpenAI TTS remain optional alternatives selected through speech-provider settings.

Bolna and Vaani are not needed for this selected voice-note implementation. This is asynchronous messaging, not live WhatsApp calling.

### Link and test

Sign into the connected app, find **Connect your personal WhatsApp**, enter your number with country code, accept the consent checkbox, and generate a one-time code. Send the exact LINK command from that number to the Twilio bot. The code expires in 10 minutes and is bound to the number entered. Only owners and managers can link.

Try `Ramesh ka balance kitna hai` or `Ramesh ko 500 udhaar diya`. For writes, review the result and reply with the exact `CONFIRM` code within five minutes. A generic yes never records an entry. Refunds and transfers remain pending. Send STOP to revoke the connection.

### Verification and limits

All five migrations and the queue/link/confirmation/retry/media workflow have been exercised against real PostgreSQL. Provider tests use mocks and do not send messages. Live voice verification still requires a valid speech key, linked merchant workspace, and a phone round trip. The test suite uses the local database described in .local/database.json when present, otherwise an explicit WHATSAPP_TEST_DATABASE_URL; keep that local DB running for SQL tests. It creates a random isolated schema and removes only that schema afterward.

The business operation and reply checkpoint commit together. Remote replies are at-least-once: a crash after Twilio accepts a send but before its ID is saved can duplicate the reply, but cannot repeat the ledger operation. Retries are bounded; trial limits, speech credits, and provider outages can prevent delivery. Receipts are recorded separately; API acceptance is not proof of delivery.

Keep clips short (one command, ideally under 30 seconds). The configured STT mode returns transliterated text for the existing parser. The initial reply language is en-IN; native-script localization remains a refinement for better Hindi/regional voice quality.

## Files

- `public/`: web interface and browser behavior.
- `commands.js`: shared deterministic parsing, descriptions, and mutation contracts.
- `demo-server.js`: isolated in-memory demo server.
- `server.js`: existing authenticated PostgreSQL backend, now using confirmation drafts.
- `intent-ai.js`: schema-constrained OpenRouter intent extraction.
- `migrations/`: schema and confirmation-draft migration.
- `tests/demo.test.js`: automated demo workflow and parser tests.
- `START-DEMO.cmd`: Windows launch shortcut.

Before production, further work is needed on accounting invariants, identity recovery/MFA, roles, rate limits, retention, monitoring, and a real approval workflow. Neither the demo nor the existing financial model should be treated as production banking software.

## Deploy on Vercel

The Express app exports a serverless entry point and uses Neon-backed guest sessions, so demo data and confirmations survive requests reaching different instances. Vercel environment variables hold provider keys and DATABASE_URL; no private .env files are committed or deployed. The Vercel project uses Node.js 22 and a five-minute function limit.

Incoming WhatsApp webhooks persist the job before acknowledging it, then use Vercel waitUntil to process queued work. A protected daily cron is a recovery sweep for stuck work and expires old demo/media records. Retries that exceed the function time window remain in the database for a later invocation or the standalone worker. This is a hackathon implementation, not a guarantee of immediate recovery during long provider outages.

Required production settings: DATABASE_URL, WHATSAPP_PROVIDER, WHATSAPP_ENABLED, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM, SARVAM_API_KEY, SPEECH_STT_PROVIDER, SPEECH_TTS_PROVIDER, WHATSAPP_TTS_ENABLED, and CRON_SECRET. OPENROUTER_API_KEY and OPENROUTER_MODEL enable optional Gemini interpretation. PUBLIC_BASE_URL must be the production HTTPS origin; VERCEL_PROJECT_PRODUCTION_URL takes precedence on Vercel. Update the Twilio callback to the stable production URL after deployment.

## Demo and real workspace entry points

The public home page offers Try the interactive demo as the primary action and Start your workspace as the second action. Sign in opens /workspace?mode=signin. Guest demos also include Use your own data, which opens account creation for a persistent, tenant-isolated workspace.

New merchant accounts start without sample customers or inventory by default. Select the optional starter-data checkbox during registration to prefill examples. Confirmed credit commands create explicitly named new customers in the signed-in merchant’s own workspace. The guest demo keeps its own isolated sample records.

## Narrated product walkthrough

The home page includes a 2 minute 10 second walkthrough at `/#walkthrough`. The downloadable H.264/AAC MP4 is in `public/media/vyapaar-voice-demo.mp4`, with progressive playback, burned-in English captions, a poster, and a text transcript. The voiceover is AI-generated with Sarvam. Website scenes are captures of the deployed application; the WhatsApp conversation and connection steps are clearly marked illustrations rather than recordings of a live WhatsApp exchange. All names, amounts, and confirmation codes in those illustrations are examples.


## Dashboard and stock watch

Both guest demos and real workspaces include Today at your shop: confirmed credit, payments received, expenses, and entry count for the current day in Asia/Kolkata. These totals use the full day of operations rather than the eight-entry activity preview. Refresh pulls in the latest entries, including those confirmed via WhatsApp.

Stock watch flags products below 10 units, with separate out-of-stock styling. The guest demo offers a low-stock example that prepares a stock deduction; the user must still review and confirm it. Click a customer balance to see up to 50 recent confirmed credit/payment entries, running balances, and the balance preceding that history. Opening/sample balances are identified separately. Account history queries always require the signed-in merchant and customer ID.
