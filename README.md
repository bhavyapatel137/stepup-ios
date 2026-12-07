> **This repo is Bhavya's own copy of Jainil's app** (`jainil2205/stepup`, now Streakr), copied with Jainil's OK on 7 Dec 2026
> so Bhavya can test and change it independently. Jainil's repo is left unchanged.
> - **Android:** "Streakr Test" installs next to Jainil's app and updates itself. Setup and install: **[INSTALL-ANDROID-TEST.md](INSTALL-ANDROID-TEST.md)**.
>   Its own settings (name, package, server, Expo project) are in `variants/android-test.json`, applied on the build machine only,
>   so `app.json` stays like Jainil's and his later changes merge easily.
> - **iPhone:** free sideload build, see **[INSTALL-IPHONE.md](INSTALL-IPHONE.md)**. Actions → Build iPhone app → Run workflow.
>   Copy changes in `app.json`: iPhone bundle ID, server push off, in-app updates off on iPhone.

# Streakr — step challenge app (Android + iPhone)

First working version of a BetFit-style step app, built on the Project Run model:
stake on yourself, hit your daily step goal, get your stake back plus points, swap points for gift cards.

**Test mode:** no real money moves and gift-card codes are fake (`TEST-...`) until a lawyer signs off.

## How steps are counted (accuracy)

| | iPhone | Android |
|---|---|---|
| Source of truth | Apple Health (HealthKit) | Health Connect |
| Phone + watch merged without double counting | Yes (HealthKit statistics query) | Yes (Health Connect aggregate) |
| Live counter while app is open | Motion sensor (Expo Pedometer) | Step sensor (Expo Pedometer) |

Anti-cheat built in:
- Steps typed in by hand are excluded (`HKWasUserEntered` on iPhone, `RECORDING_METHOD_MANUAL_ENTRY` on Android).
- Samples faster than 250 steps/min (phone shaking) are excluded.
- Only **verified steps** decide a challenge. Distance and calories are estimates from height and weight, shown for info only.

Android needs Health Connect: built into Android 14+, a free Play Store app on Android 9–13.
Steps reach Health Connect from Google Fit / Fitbit / Samsung Health / the phone itself, depending on the device.

## Screens

- **Today**: live steps (auto-refresh: 15 s on phones, 30 s on web, and on reopen), goal progress, calories
  (measured active energy from Apple Health / Health Connect, otherwise estimated), streak, best day,
  weekly total, today's workouts, last 7 days.
- **Workout**: gym / treadmill / walk / run / cycling / HIIT / yoga; live timer, live steps, live calories
  (MET × weight × time), pause/resume, keeps the screen on; steps re-checked against Health at the end; history.
- **Challenges**: goal 6k / 8k / 10k, 5 or 7 days, stake ₹0–₹1,000 per day, 2 sick days a month.
- **Rewards**: points balance, progress to next reward, redeem (from 50 pts = ₹10), code history.
- **Group challenges** (Challenges tab): create a group (name, daily goal, 3–30 days), share a 6-letter
  invite code, live leaderboard ranked by goal days then total steps. Free, no money. Phone app uploads
  verified steps to the server; web users' steps arrive via the Shortcut.
- **Run** (run rooms): create a room with a start time (4 a.m.–9 p.m., 15-minute steps), distance (2/3/4/5/10 km),
  days (Mon–Fri, every day, Sat–Sun) and length (1/2/4 weeks); each runner picks their own deposit per run (Free–₹1,000, test mode)
  or joins free. 6-letter invite code, next-run countdown, runners list, run calendar. During the 60-minute run window,
  "Start run" opens a GPS run on the Workout screen. Nobody sees anyone else's deposit; a missed run's deposit is kept by the
  company and never reaches other runners. Room runs are not settled yet (no deposit is kept until that is built).
- **Profile**: name (shown on leaderboards), daily step and calorie goals, height/weight, daily reminder
  (phone app), account code (copy / move to a new phone), step-source access, stake summary.

Rules (in `src/lib/rules.ts`, tested in `src/lib/rules.test.ts`):
10 points per goal day, +20 for completing every day, points identical for free and staked users,
missed day = that day's stake forfeited (kept by the company).

## Commands

```
npm install --legacy-peer-deps
npm test            # rule tests
npm run typecheck
```

## Put it on a phone

Health apps cannot run in Expo Go. You need a development build, made in the cloud by EAS (works from Windows):

1. Create a free account at expo.dev.
2. `npx eas-cli@latest login`
3. Android: `npx eas-cli@latest build --profile development --platform android` → install the APK from the link.
4. iPhone: `npx eas-cli@latest build --profile development --platform ios` — needs a paid Apple Developer account (HealthKit requires it).
5. On your PC run `npx expo start`, open the app on the phone and connect to it.

Before publishing, change `com.example.stepup` in `app.json` to your own package/bundle ID.

## iPhone users without the App Store: web app on Render

The same app also runs as a website. iPhone users open it in Safari (and can "Add to Home Screen").
Browsers cannot read Apple Health, so a free **Apple Shortcut** on the iPhone sends daily steps to the server.

- `server/index.mjs`: Express server. Serves the web app from `dist/` and the API (accounts, steps, groups):
  - `POST /api/register` → `{ token }` (the user's sync code, created automatically by the web app)
  - `POST /api/steps` `{ token, date: "YYYY-MM-DD", steps }` ← called by the Shortcut
  - `GET /api/steps?date=…` with `Authorization: Bearer <token>` ← called by the web app
  - `GET/PATCH /api/me`, `GET/POST /api/groups`, `POST /api/groups/join`, `GET /api/groups/:id`, `POST /api/groups/:id/leave`
  - Run rooms: `GET/POST /api/rooms`, `POST /api/rooms/join`, `GET /api/rooms/:id`, `PATCH /api/rooms/:id/deposit`,
    `POST /api/rooms/:id/leave`, `POST /api/rooms/:id/start` (only inside the run window, server clock),
    `POST /api/rooms/:id/runs` (raw GPS + steps; checked by `server/runcheck.mjs`), `POST /api/rooms/:id/sick`,
    `GET /api/run-points` (settled room points with stable ids, added to the phone's points once)
- Run the server tests against a real Postgres: set `PG_TEST_URL` before `npm test`.
- Storage: Postgres when `DATABASE_URL` is set, otherwise in memory (local testing only).
- The in-app **iPhone setup** page shows the sync code, sync address and how to build the Shortcut.

Run locally:
```
npm run build:web
npm run serve        # http://localhost:3000
```

Deploy on Render: push this folder to a GitHub repo, then in Render choose **New → Blueprint** and pick the repo.
`render.yaml` creates the web service and a Postgres database. Check Render's current free-tier limits
(free web services sleep when idle, and free databases may expire).

Limits of the web/Shortcut route: steps update when the Shortcut runs (not live); the user could edit
the Shortcut to send any number, so this is fine for testing but not for real money; typed-in Health
steps are not filtered out yet.

## Not done yet (needed before real users)

- **Server**: today everything is stored on the phone, so a user could tamper with it. Challenges, stakes, points and redemptions must move to a backend.
- **Payments**: escrow via a payment aggregator, switched on only after the lawyer's written opinion.
- **Gift cards**: connect a provider API (GIFQ / Giftport / Hubble, or RazorpayX for Amazon Pay).
- **Group challenges and leaderboard**, login, push reminders.
- **Store approvals**: Google Play health-data declaration for Health Connect; Apple review for HealthKit.

## Updating the Android app

- **Most changes (screens, features, fixes):** `npm run update:app -- --message "what changed"`.
  Phones download it in the background and show a "Restart" banner. No reinstall.
- **Native changes** (new permissions, new native libraries, `app.json` plugin changes): bump `version` in
  `app.json` (e.g. 0.2.0 → 0.3.0), build a new APK (`eas build -p android --profile preview`), then put the
  new version and APK link in `public/app-version.json` and push. Older apps show a "Download" banner.
