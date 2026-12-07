# Streakr on iPhone, free (no App Store)

This is the **same Streakr app** as on Android, built for iPhone. It's installed with your own free Apple ID instead of the App Store.

**You need:** an iPhone, its USB cable, a Windows laptop, and an Apple ID. A spare Apple ID is safest, but your normal one works.

**The catch:** a free Apple ID signature lasts **7 days**. After that the app won't open until you refresh it (step D, 2 minutes). Your data stays.

---

## A. One-time setup on the laptop (15 min)
1. Install **iTunes** and **iCloud** from Apple's website, **not** from the Microsoft Store:
   - iTunes: https://www.apple.com/itunes/download/win64
   - iCloud: https://support.apple.com/en-us/103232
   Sideloadly doesn't work with the Microsoft Store versions.
2. Install **Sideloadly** from https://sideloadly.io (the official site only).

## B. Get the app file
1. Open https://github.com/bhavyapatel137/stepup-ios/releases/latest
2. Under **Assets**, download **StepUp.ipa**.

## C. Install on the iPhone (5 min)
1. Plug the iPhone into the laptop. Unlock it, tap **Trust**, and enter your passcode.
2. Open **Sideloadly**. Your iPhone appears at the top.
3. Drag **StepUp.ipa** into Sideloadly.
4. Type your **Apple ID** email and click **Start**. Enter your Apple ID password, and the 6-digit code if Apple sends one.
5. Wait for **Done**.
6. On the iPhone, go to **Settings → General → VPN & Device Management**, tap your Apple ID, then tap **Trust**.
7. Still on the iPhone, go to **Settings → Privacy & Security → Developer Mode**, turn it **On**, and restart when asked. This is only needed the first time.
8. Open **Streakr** and allow **Apple Health** when it asks.

## D. Every 7 days: refresh
- **Easiest:** plug in the phone, open Sideloadly, and do **C3–C5** again with the same StepUp.ipa and the same Apple ID. The app and your data stay as they are.
- **Hands-free option:** in Sideloadly, turn on **auto-refresh** (Wi-Fi refresh). Then it re-signs by itself whenever the laptop and phone are on the same Wi-Fi.
- **No-laptop option (advanced):** **SideStore** refreshes from the phone itself. Setup needs the laptop once and is fiddlier: https://docs.sidestore.io

## E. When there's a new version
A new iPhone file is only built when you ask for it (it uses GitHub's limited free Mac minutes):
GitHub → **Actions** → **Build iPhone app** → **Run workflow**. About 30 minutes later, download the new
**StepUp.ipa** from the Releases link (B) and repeat **C3–C5**. Your data is kept.

---

## Good to know
- Works: steps from Apple Health (iPhone + Apple Watch), challenges, points, rewards, groups, workouts, and daily reminders.
- Doesn't work on the free version: automatic in-app updates (download a new .ipa instead) and notifications sent from the server.
- A free Apple ID can have at most **3** sideloaded apps per phone.
- Every tester installs with **their own** laptop and Apple ID. For many testers, the $99/yr Apple account and TestFlight is the way.
