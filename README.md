<div align="center">

# Vyapaar Voice

### Your business, in your words.

A voice-first workspace for Indian shopkeepers to track customer credit, payments, expenses, and stock—with a review before every change.

[**Try the live demo**](https://vyapaar-voice-hackathon.vercel.app/demo/) · [**Watch the 2-minute walkthrough**](https://vyapaar-voice-hackathon.vercel.app/#walkthrough) · [**Start your workspace**](https://vyapaar-voice-hackathon.vercel.app/workspace)

[![Vyapaar Voice walkthrough](public/media/demo-poster.jpg)](https://vyapaar-voice-hackathon.vercel.app/#walkthrough)

**Node.js 22 · Express · PostgreSQL · Twilio · Sarvam · OpenRouter**

</div>

## What it does

Say or type **“Ramesh ko 500 udhaar diya.”** Vyapaar Voice prepares the entry, asks you to review it, and updates the ledger only after you confirm.

| Feature | What you can do |
| --- | --- |
| Voice and text commands | Record a short command or type in English/Hinglish. |
| Review before recording | Check the interpretation and explicitly confirm ordinary ledger changes. |
| Today at your shop | See confirmed credit, payments, expenses, and entry counts for the day in India time. |
| Customer ledgers | Select a customer for recent credit/payment history and running balances. |
| Stock watch | See alerts below 10 units and separate out-of-stock indicators. |
| WhatsApp voice notes | Link a personal number to a separate Twilio test bot, then review and confirm commands in chat. |
| Guest and real workspaces | Explore an isolated demo or create an account for persistent business records. |

## Start with Docker — no keys required

**Requirements:** Docker Engine/Desktop and Docker Compose v2.

```sh
git clone https://github.com/tejaswinichigurupati2003-source/vyapaar-voice-hackathon.git
cd vyapaar-voice-hackathon
docker compose up --build
```

Open **http://localhost:3000**.

Compose builds the app, starts PostgreSQL, waits for database health, and applies all pending migrations automatically. **No `.env` file, cloud database, API keys, or registration is needed to open the guest demo.** The mapped port serves the application's welcome screen.

- **Without keys:** text commands, review/confirmation, account creation, ledgers, dashboards, and stock alerts work. Voice shows an unavailable message; WhatsApp is disabled.
- **Persistence:** account records and container guest sessions use PostgreSQL in a named Docker volume.
- **Stop:** `docker compose down` preserves the database volume.
- **Credentials:** `.dockerignore` excludes private environment files, `.local/`, and deployment credentials. The bundled database password is a local setup value; its port is not published to the host.

> Verification: migrations and server startup were tested against a fresh database without an environment file or provider keys. The full Docker build/run has not been executed on the development machine because Docker is not installed there.

## A quick judging walkthrough

1. Open **Try the interactive demo**. Sample balances and inventory are ready immediately.
2. Choose **Record udhaar**, or type `Ramesh ko 500 udhaar diya`.
3. Select **Review command**. Check the customer and amount.
4. Select **Confirm and record**. Ramesh's balance and today's totals update.
5. Select Ramesh under **Customer balances** to inspect the transaction history.
6. Choose **Try a low-stock example**, review the prepared stock deduction, and confirm it to see an alert appear.
7. Use **Reset sample data** to start again, or **Use your own data** to create a business workspace.

**Voice on the hosted app:** tap the microphone, allow access, speak, then tap again to stop. The transcript appears after processing. Website recordings stop at 20 seconds. Speech availability depends on provider setup and demo quotas.

### Commands to try

| Command | Result |
| --- | --- |
| `Ramesh ko 500 udhaar diya` | Prepare ₹500 of customer credit. |
| `Sita se 1000 payment received` | Prepare a repayment against Sita's outstanding balance. |
| `700 auto expense` | Prepare a ₹700 expense. |
| `Ramesh ka balance kitna hai` | Read a customer balance. |
| `Show shirt stock` | Read inventory. |
| `Remove 2 shirts from stock` | Prepare a stock deduction. |
| `Sold 3 blouses for 900` | Prepare a sale and reduce the specified stock. |
| `Anita ko 200 udhaar diya` | Create the named customer when the credit is confirmed. |

The fallback parser supports a bounded English/Hinglish vocabulary and whole-rupee amounts. It rejects invalid numbers, ambiguous amounts, overpayments, and insufficient stock. Refunds, transfers, bank changes, and similar requests remain pending; this prototype does not move money or implement their approval workflow.

## How it works

```mermaid
flowchart LR
    Web[Website: voice or text] --> Review[Interpret and validate]
    WA[WhatsApp voice note or text] --> Twilio[Twilio webhook and queue]
    Twilio --> Speech[Sarvam transcription]
    Speech --> Review
    Review --> Confirm[Merchant reviews and confirms]
    Confirm --> DB[(PostgreSQL ledger)]
    DB --> Dashboard[Balances, history and stock alerts]
    DB --> Reply[WhatsApp text and optional voice reply]
```

The authenticated app can use OpenRouter for structured intent extraction. The guest demo uses the deterministic parser. Provider failure does not bypass validation or confirmation. The web app and linked WhatsApp account use the same business services and merchant-scoped records.

### WhatsApp setup

WhatsApp integration uses a **separate Twilio sandbox bot**. You keep your personal WhatsApp account unchanged. This is asynchronous messaging, not WhatsApp calling.

1. Activate a Twilio WhatsApp sandbox and join it from your phone.
2. Configure Twilio and speech credentials server-side using `.env.example` as a guide.
3. Set `WHATSAPP_ENABLED=true` and your public HTTPS `PUBLIC_BASE_URL`.
4. Set Twilio's incoming-message webhook to `https://YOUR-HOST/webhooks/twilio/whatsapp`, using **HTTP POST**.
5. Sign in to your workspace. Enter your phone number, consent, and generate a one-time link command.
6. Send that exact `LINK ...` command to the bot from the specified number.
7. Send a short voice note or text command. For changes, reply with `CONFIRM` and the exact code returned by the bot within five minutes.

Link commands expire after ten minutes. A generic “yes” does not confirm an entry. Send **STOP**, or disconnect in the workspace, to revoke the link. Run `npm run whatsapp:worker` for a standalone worker; Vercel also processes queued work after webhook requests.

## Run locally without Docker

Use **Node.js 22**. Install dependencies from the lockfile:

```sh
npm ci
```

**Guest demo only — no database or keys:**

```sh
npm run demo
```

Open **http://127.0.0.1:3000**. This lightweight mode serves the demo directly and holds sample data in memory until the process restarts. It does not provide authenticated account workspaces. Windows users can also run `START-DEMO.cmd` after installing dependencies.

**Full app with persistent accounts:**

```sh
npm run db:local
```

Keep that terminal running. On first use, this helper creates `.env` with the bundled database connection on port 55432. If `.env` already exists, it preserves it; make sure `DATABASE_URL` points to the database you intend to use. In a second terminal:

```sh
npm run migrate
npm start
```

Open the URL printed in the terminal; the local database helper defaults to port **3100**. Alternatively, copy `.env.example` to `.env` and supply your own PostgreSQL connection.

### Environment settings

| Setting | Purpose | Needed for key-free judging? |
| --- | --- | --- |
| `DATABASE_URL` | Persistent PostgreSQL storage | Supplied by Compose. |
| `PORT`, `HOST` | Server address | Supplied by Compose. |
| `SARVAM_API_KEY` | Speech transcription and optional spoken replies | No. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Optional structured intent extraction | No. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` | WhatsApp transport | No. |
| `WHATSAPP_ENABLED`, `PUBLIC_BASE_URL` | Enable webhooks and public callback origin | No. |
| `CRON_SECRET` | Protect the hosted recovery job | Hosted deployment only. |

See [`.env.example`](.env.example) for speech model/provider settings and optional alternatives. Keys stay on the server and must not be committed. Docker Compose deliberately uses its own key-free environment rather than loading local provider secrets into the image.

## Tests and verification

```sh
npm test
```

**38 tests passed** in the last full run, covering:

- Review without writes, confirmation expiry, retries, and duplicate protection.
- Invalid input, stock limits, overpayment checks, and guest-session isolation.
- Microphone permission handling, tap-to-record, empty recordings, and transcription failures.
- India-time daily totals, customer running balances, and merchant isolation.
- Twilio signatures, link tokens, queue retries, signed media, and STOP/disconnect.

SQL tests use the project-local database when available, or `WHATSAPP_TEST_DATABASE_URL`. They create and remove a random isolated schema. Without a configured test database, the SQL workflow test is skipped. Provider tests use mocks; synthetic speech transcription has also been checked against the deployed endpoint. An illustrated WhatsApp sequence is not evidence of a completed live phone round trip.

## Demo video

[**Watch the narrated walkthrough**](https://vyapaar-voice-hackathon.vercel.app/#walkthrough) · [MP4](public/media/vyapaar-voice-demo.mp4) · [Transcript](public/media/demo-transcript.txt)

The video runs **2 minutes 10 seconds**, with AI-generated narration and on-screen captions. It combines real website captures with clearly marked illustrative WhatsApp scenes. The microphone control has since changed to **tap to start / tap to stop**, and the dashboard/history/stock-alert features were added after filming.

## Deploying on Vercel

The existing deployment uses Node.js 22, Express, and Neon PostgreSQL. Configure environment variables in Vercel, apply migrations, and point the Twilio webhook at the stable production domain. Guest sessions and voice quotas are stored in PostgreSQL so they survive requests reaching different server instances.

Webhooks persist messages before acknowledging them and use `waitUntil` for processing. A protected daily cron recovers queued work and expires old records. Retries beyond the function time limit wait for a later invocation or standalone worker. API acceptance is not proof of delivery, and a remote reply can be duplicated after a crash even though the ledger mutation is protected against retries.

## Project map

```text
public/                 Browser UI, microphone controller, styles and demo video
views/                  Welcome page and business workspace
services/               Ledger, dashboard, speech and session services
integrations/whatsapp/  Twilio/Meta adapters, linking, queue and message processing
migrations/             Five ordered PostgreSQL migrations
scripts/                Migration, worker and local setup utilities
tests/                  Dashboard, demo, microphone and WhatsApp tests
commands.js             Shared fallback parser and validation
server.js               Authenticated app and hosted demo entry point
demo-server.js          Standalone demo and guest router
Dockerfile              Node.js app image
docker-compose.yml      App on port 3000 plus private PostgreSQL
```

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Cannot GET /` at localhost | Another or older server may own that port. Check the URL printed by this app. With Compose, inspect `docker compose ps` and `docker compose logs app`. |
| Port 3000 is already in use | Stop the conflicting process you recognize, or use another port for a local Node run: PowerShell `$env:PORT=3007; npm start`; macOS/Linux `PORT=3007 npm start`. Docker's default mapping remains 3000. |
| Microphone does nothing | Refresh, allow browser microphone access, tap once to start, then tap again to stop. Remote microphone access requires HTTPS. |
| Voice is unavailable | Expected in key-free local judging. Use text commands or configure a speech provider. |
| Database connection fails | With Compose, inspect database health/logs. For manual startup, check `DATABASE_URL` and run migrations. |
| WhatsApp commands are rejected | Join the sandbox, link the same number in your signed-in workspace, and use the exact confirmation code. |

This is a hackathon prototype. Production use needs further accounting validation, account recovery, access controls, monitoring, and operational hardening.
