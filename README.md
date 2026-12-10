# Pokerex

[简体中文](README.zh-CN.md)

iPhone and Android mobile companion for [Rex](https://rex.superlogical.com) — control local Mac terminals and AI coding agents (**Codex**, **Claude Code**, **agy**) from your phone over mutual-TLS (LAN or relay).

> **Mac Companion CLI**: The companion daemon and `pokerex` CLI live in a dedicated repository: **[horseson2018/pokerex-cli](https://github.com/horseson2018/pokerex-cli)**.

---

## Highlights

- **Pure Monochrome UI (Light & Dark)** — Tactile monochrome keycap bubbles, `5×5` plucked-string thinking dot matrix, native SF Symbols, native haptics, and zero-clutter chat/terminal duality.
- **Dual-View Chat & Terminal** — Seamless animated toggle between structured agent conversation (with neutral collapsed tool groups, horizontal code scrolling, turn end timestamps, and inline image attachments) and live Ghostty-powered terminal canvas.
- **Adaptive Mobile Terminal** — Automatically adapts to phone viewport dimensions (`Auto · Fit Phone`) on enter and restores Mac PTY size on exit, with pinch-to-zoom 2D TUI rendering for full-screen tools (`lazygit`, `yazi`, `vim`, `htop`).
- **Synced Rex Hierarchy** — Mirrors Mac Rex sessions, tabs, and live panel titles; create new windows and split panels directly from your phone.
- **Bilingual App (EN / 中文)** — Follows the system language automatically with instant in-app switching (`System / 中文 / English`).
- **Power Tools** — Reusable command snippets for terminal and chat, an extra key row (`⌫ ^D ^Z ^L ^R ^A ^E ^U ^W`), pane maximize / “Show on Mac”, and Git fetch / unstage-all in the workbench.
- **App Lock** — Optional biometric / passcode lock with a configurable grace period and an app-switcher privacy shield.

---

## Repository Structure

```text
.
├── App.tsx       # React Native entry (RN 0.88 New Architecture)
├── src/          # Screens, tactile chat bubbles, terminal controls, i18n, state store
├── specs/        # TurboModule & Fabric component specs
├── native/       # iOS Swift & ObjC++ native modules (GridCanvas, mTLS Transport, Keychain, Haptics)
├── ios/          # Xcode project, Info.plist, LaunchScreen, AppIcon
├── android/      # Gradle project, Kotlin mTLS bridge, terminal canvas
├── scripts/      # Client unit & Jest regression suites
└── docs/         # Architecture & iteration design notes
```

---

## Quick Start

### 1. Start the Mac CLI (`pokerex-cli`)

Install and start the companion service on your Mac from **[horseson2018/pokerex-cli](https://github.com/horseson2018/pokerex-cli)**:

```bash
git clone https://github.com/horseson2018/pokerex-cli.git
cd pokerex-cli
npm install && npm link
pokerex start
pokerex pair
```

### 2. Build & Install the iOS App

Prerequisites: macOS with **Node.js >= 24**, **Xcode**, and **CocoaPods**.

```bash
npm install
cd ios && pod install && cd ..
```

Open `ios/PaneFerryRN.xcworkspace` in Xcode, select your Development Team and connected iPhone (or Simulator), and build & run (`Release` or `Debug`).

> Note: Existing pairings and Keychain credentials are keyed to bundle identifier `app.paneferry.rn`.

### 3. Build & Install the Android App

Prerequisites: **Node.js >= 24**, **JDK 21**, and an Android SDK with API 37 / build-tools 37.0.0. The Gradle wrapper downloads the rest.

```bash
npm install
npm run android
```

Or open `android/` in Android Studio and run the `app` configuration. A standalone APK can be built with `npm run build:android`.

> Android uses the same mTLS identity and JSON protocol as iOS. Push notifications are currently iOS-only; Android needs FCM **plus** mainland OEM channels (Huawei, Xiaomi, OPPO, vivo, Honor, …) or a push aggregator. Everything else (pairing, chat, terminal, media, App Lock) works on Android.

### Optional iPhone push notifications

Enable Push Notifications for `app.paneferry.rn` in an Apple Developer Program team. Build the iOS target with `PF_PUSH_ENABLED=YES` and that team's provisioning profile. Use `PF_APNS_ENV=development` for a development profile or set it to `production` for a distribution profile.

Set `apns` in the companion relay config with `teamID`, `keyID`, `keyFile` (the path to the APNs signing key), `topic` (`app.paneferry.rn`), and `production` (a boolean matching the profile). Enable the relay on the Mac, then follow the session on iPhone and grant notification permission. A successful turn from a Codex session managed by Pokerex will then send a lock-screen alert that opens its pane.

---

## Verification

```bash
npm test                    # TypeScript, ESLint (0 warnings), Prettier, history, outbox, logic & Jest suites
npm run check:logic         # Pure-logic node:test suites only (fast)
npm run format              # Apply Prettier formatting
npm run build:android       # Assemble universal + per-ABI release APKs (requires Android SDK)
```
