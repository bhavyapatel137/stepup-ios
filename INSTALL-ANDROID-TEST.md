# Streakr Test on Android (your own app, with run rooms)

**Streakr Test** is your own copy of Jainil's Streakr (with GPS runs) plus the new **Run** tab (run rooms). It installs **next to** Jainil's Streakr, has its own server and accounts, and you can change it without him.
It updates itself the same way his does: when something changes, the app shows **"A new version is ready → Restart"**.

Everything below is done in a browser. Nothing to install on a laptop. It takes about 15 minutes, once.

---

## A. Expo account (sends the updates to your phone), 5 min
1. Sign up free at https://expo.dev/signup.
2. Open https://expo.dev/settings/access-tokens → **Create token** → name it `github` → copy it.
3. Open https://github.com/bhavyapatel137/stepup-ios/settings/secrets/actions → **New repository secret**.
   Name: `EXPO_TOKEN`. Secret: paste the token. **Add secret**.
4. Add one more secret the same way. Name: `ANDROID_KEYSTORE_PASSWORD`. Secret: make up a long password (20+ characters) and save it in your password manager.
   It protects the key that signs the app. If it is ever lost, phones need to uninstall and reinstall the app once.

Never paste the token or the password in a chat. They go only into GitHub's secret boxes.

## B. Your own server (so friends can join your rooms), 10 min
1. Sign up free at https://render.com with **"Sign in with GitHub"**, and allow Render to see the `stepup-ios` repository.
2. In Render: **New → Blueprint** → pick `bhavyapatel137/stepup-ios` → **Apply**. This creates the `stepup` server and its database (both free).
3. When it shows **Live**, copy the server address at the top, like `https://stepup-abcd.onrender.com`, and send it to Claude.
   (Or put it yourself in `variants/android-test.json` → `"apiUrl"`.)

That address also opens the app in any browser, so iPhone friends can join a room from the website.

## C. Install the app
After A and B, GitHub builds the app by itself (**Actions → Android test app**). The first build takes 20–60 minutes because Expo's free build queue can be slow.
1. Open the finished run on https://github.com/bhavyapatel137/stepup-ios/actions/workflows/android-test.yml. The **APK link** is at the top of the run summary.
2. Open the link **on your Android phone** → download → tap the file → allow "Install unknown apps" for your browser → **Install**.
3. Open **Streakr Test** → **Run** tab → enter your name → **Create room**.

Friends install from the same link.

## D. Updates
- **Screens and features** (most changes): automatic. Open the app and you'll see **"A new version is ready → Restart"**.
- **New phone permissions or native parts**: Actions → Android test app → Run workflow → tick **Build a new APK** (bump `version` in `variants/android-test.json` first). The app then shows **"Download"**.
- Every change is typechecked and tested first. If a check fails, nothing reaches phones.

## Good to know
- **Test mode:** deposits are not real money. Real money only after the lawyer's written opinion, through a payment-aggregator escrow.
- Render's free server **sleeps after 15 minutes** without use, so the first open after a break can take about a minute.
- Render's free database is **deleted after 30 days** (Render emails you first). For longer testing, upgrade the database (about $7 a month).
- This app has its own accounts and data, separate from Jainil's Streakr.
- To pull in Jainil's newest changes later, ask Claude to "sync with Jainil's repo".
