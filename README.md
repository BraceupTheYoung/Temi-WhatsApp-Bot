# Témí — AI for Teachers (WhatsApp bot)

Témí is a WhatsApp training bot for teachers, run by the Brace Up The Young Foundation. It delivers two self-paced courses, quizzes, and in-chat PDF certificates. Outbound messaging uses the **official Meta WhatsApp Cloud API** (Graph API); inbound messages arrive through a webhook. There is no browser / whatsapp-web.js session.

## Features

- Onboarding: welcome, Terms & Conditions, name, email, state, country, community, gender, age and language.
- Two courses: **AI Tools for Teachers** (ChatGPT, Magic School AI, Edu Aide) and **Using AI to Write Lesson Plans & Notes** (3 modules).
- Slides with optional audio, per-module quizzes with feedback, progress resume (`CONTINUE`), and skip/retake handling.
- Pass marks: 4 of 7 for AI Tools and 5 of 7 for Lesson Planning. A teacher can move through every module, and the pass mark is checked when they ask for the certificate (`DONE`). Any module still below the pass mark is listed with a **Retake Quiz** option.
- **Retake Quiz** opens the first module that is still below the pass mark. The certificate step lists every module still below the pass mark, and the certificate is issued only when none is. After a retake, the result screen offers **Get Certificate**, and the certificate step then lists any module that is still below the pass mark. A normal first pass through the course always offers **Next Module**.
- Tap buttons (WhatsApp interactive messages): **Next** and **Main Menu** on lesson steps, **Take The Quiz**, **Next Module**, **Get Certificate**, **Retake Quiz**, **Yes, Use This Name**, **Skip**, **Share**, **Start Course** and **Continue**. Typing the matching word (`NEXT`, `QUIZ`, `DONE`, `RETAKE` and so on) always still works, and if WhatsApp refuses a button message the bot sends the typed version instead. Buttons are controlled by the feature switches below.
- Old buttons are handled safely: a quick double tap on **Next** is ignored, and a tap on a button from an earlier step gets a short note and does not skip a lesson.
- Automatic certificate generation (PDF) delivered in chat after name confirmation. The certificate is not emailed and is never sent manually. If generation fails, the teacher is told and can reply `DONE` to try again.
- After a course, a button offers the next course. When every course is done, the teacher gets a **Visit Our Website** link (`MORE_COURSES_URL`) followed by the main menu.
- Feedback prompt with Google Form link and in-chat feedback capture.
- Admin dashboard with registration stats (including gender percentages and a count of users per state), user search and CSV export.
- Dedupe of retried webhook deliveries, per-user and global serial send queues, and pacing tuned to avoid Meta error `131056`.

## Requirements

- Node.js 20 or newer and npm. Production runs Node.js 20.20.2. The `Dockerfile` sets the version used for Docker builds.
- A Meta Business app with WhatsApp Cloud API access: phone number ID, access token, verify token, and a public HTTPS webhook URL.

## Setup

```bash
npm install
cp .env.example .env      # fill in the values described below
```

Configure the webhook in Meta dashboard → WhatsApp → Configuration:

- Callback URL: `https://your-domain:3001/webhook`
- Verify token: the same string as `META_VERIFY_TOKEN`
- Subscribe to the `messages` field.
- Optionally set `META_APP_SECRET` to enable `X-Hub-Signature-256` validation on inbound POSTs.

### Environment variables

| Variable | Purpose | Default |
|---|---|---|
| `META_PHONE_ID` | Cloud API phone number ID (required) | — |
| `META_ACCESS_TOKEN` | Graph API bearer token (required) | — |
| `META_VERIFY_TOKEN` | Secret used for the webhook handshake | — |
| `META_APP_SECRET` | Enables webhook signature validation when set | — |
| `META_GRAPH_VERSION` | Graph API version | `v22.0` |
| `BOT_PORT` | Webhook / health HTTP port | `3001` |
| `ADMIN_ENABLED` | Set to `0` to disable the admin dashboard | `1` |
| `PORT` | Admin dashboard port (bound to `127.0.0.1`) | `3000` |
| `ADMIN_USER`, `ADMIN_PASS_HASH` | Dashboard login. Generate hash with `npm run admin:hash -- "your-password"` | — |
| `SESSION_SECRET` | Long random string for admin sessions | — |
| `NODE_ENV` | `production` sets secure admin cookies | — |

`OPENAI_API_KEY` and `ADMIN_NUMBER` in `.env.example` are legacy placeholders; the bot core does not use them.

### Feature switches

These are all **off by default**. With none of them set, the bot behaves as it did before the button and speed work. They are read once at startup, so after changing one in `.env` restart the bot (`pm2 restart temi --update-env` in production).

| Variable | What it does | Default |
|---|---|---|
| `FAST_PACING` | Set to `on` so each teacher's pause happens outside the shared send queue. Teachers no longer wait behind each other's pauses. Messages still go out in order. | off |
| `NEXT_BUTTONS` | Set to `on` to show **Next** and **Main Menu** buttons on lesson steps, and **Take The Quiz** on quiz intro slides. | off |
| `NEXT_COURSE_BUTTON` | Set to `on` to offer the next course as a button after a course is finished. | off |
| `MORE_BUTTONS` | Set to `on` for buttons on the remaining screens: quiz result, retake, certificate name check and retry, feedback (**Skip** and **Share**), course intro (**Start Course**) and the welcome back card (**Continue**). | off |
| `MORE_COURSES_URL` | Full `https://` address opened by the **Visit Our Website** button once every course is done. If empty, the bot sends only the main menu. | empty |
| `CHUNK_MIN_MS`, `CHUNK_MAX_MS` | Pause range between bubbles of the same message, in milliseconds. | `1200`, `1500` |
| `HUMAN_MIN_MS`, `HUMAN_MAX_MS` | Pause range before a new reply, in milliseconds. | `500`, `1000` |

## Run

```bash
npm start          # starts webhook server (+ admin dashboard unless disabled)
npm run admin      # admin dashboard only (useful for local inspection)
```

Endpoints:

- `GET /health` — health check (reports whether Meta credentials are configured).
- `GET /webhook` — Meta verification handshake.
- `POST /webhook` — inbound messages; returns 200 immediately, handling is async.
- `http://localhost:3000/admin` — dashboard (localhost only; reach it over SSH tunnel: `ssh -L 3000:localhost:3000 <host>`).

Docker:

```bash
docker build -t temi-bot .
docker run --env-file .env -p 3001:3001 temi-bot
```

## Deploying changes (production)

In production the bot runs under pm2 as `temi`, next to separate tunnel processes. Restart only the bot, never `pm2 restart all`.

1. Back up first: `teacher-bot.js`, `users_db.json` and any other file you are about to change, into a dated folder such as `~/backups-temi/`.
2. Check that no teacher is mid conversation (look at the last `Message from` lines in `~/.pm2/logs/temi-out.log`).
3. `git fetch`, then `git diff --stat HEAD origin/master` to see exactly which files will change.
4. `git pull --ff-only`, then `node --check teacher-bot.js`. It must print nothing.
5. `pm2 restart temi --update-env`, then `curl -s http://localhost:3001/health`. It should return `{"ok":true,"meta":true}`.
6. Send `hello temi` from a phone, and watch the logs for about ten minutes: `pm2 logs temi --lines 100 --nostream | grep -E "131056|code=|Reply failed|Error"`. Nothing printed is good.

A restart clears the conversation state held in memory. A teacher who was in the middle of a lesson types `hello temi` and then `CONTINUE`. Their progress is saved. To undo a change, restore the backed up file and restart, or remove a switch from `.env` and restart.

## Content

- `content-db.js` registers topics, registration prompts, menus and completion copy.
- Each `content/*.js` module exports `{ id, title, slides: [...], questions: [...] }`. A slide has `text` (array of bubbles), optional `audio`, `delivery` (`text` | `audio` | `both`) and optional `media`.
- Media assets live in `media/` (`welcome.jpeg`, `tools list  intro.jpeg`, `*-step*.mp3`, `module*-complete.jpeg`, `certificate-template.pdf`). Missing media falls back to text where possible.
- `certificate.js` renders the PDF from `media/certificate-template.pdf`; generated files are written to `certificates/`.
- Registration state lives in `users_db.json` and `opted_in_users.json` (back these up before deployments).

## Tests

```bash
npm test
```

This runs the syntax check plus `test-webhook-fixture.js`, which mocks the Graph API and exercises onboarding, registration, terms, menus, quiz batching, certificate/feedback merging, and the webhook routes without touching real user data or requiring credentials.

More tests cover the feature switches. Each works in a temporary folder with a mocked WhatsApp, so it never touches `users_db.json` or sends a real message:

```bash
node test-new-changes.js                       # switches off: proves nothing changed
NEXT_BUTTONS=on FAST_PACING=on NEXT_COURSE_BUTTON=on MORE_BUTTONS=on node test-new-changes.js
MORE_BUTTONS=on NEXT_BUTTONS=on node test-retake.js          # retake opens each failed module in turn
MORE_BUTTONS=on NEXT_BUTTONS=on node test-retake-result.js   # the screen after a quiz and after a retake
```

Each ends with a line starting `ALL PASSED` or `PASSED`. A line starting `FAILED` means a check broke. These tests use the real lesson files in `content/`.

## Messaging cost and pacing

Outbound sends go through a global serial queue. Delays: **0.5–1 s** for a new reply and **1.2–1.5 s** between bubbles of the same logical message (defaults at the top of `teacher-bot.js`, overridable with the `*_MS` variables above). The spacing keeps per-recipient bursts below Meta's rate limit while feeling responsive on the Cloud API.

With `FAST_PACING=on`, each teacher's pause runs on their own, and only the quick WhatsApp send itself goes through the shared queue. In a test with three teachers writing at once, the wait per reply dropped from about 1.5 s to about 0.5 s. This does not change how long WhatsApp takes to deliver. The first time an audio file is sent after a restart the bot uploads it to Meta, which can take several seconds. Later sends reuse the upload.

Messages are batched aggressively: quiz feedback + next question, final quiz feedback + completion card, Terms link + buttons, certificate hints + feedback prompt, and acknowledgements + main menu each travel in one payload. An instrumented full journey (both courses, all quizzes passed, two certificates) sends **~152 billable service messages**, about **$1.02 per teacher** at Meta's Nigeria service rate of **$0.0067/message** (effective 1 Oct 2026; rates change, verify in the Meta dashboard). Each phone number gets 1,000 free service messages per month, so the first few teachers per month are free.

That count was measured before the button screens. With `MORE_BUTTONS=on`, quiz results, the feedback step and course intros each send one extra short message that carries the buttons. Re-measure before quoting a cost per teacher.

## License

ISC
