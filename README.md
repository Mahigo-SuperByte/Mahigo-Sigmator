# Sigmator — Cloud Website Emulator

**Sigmator** is a production-grade, real-time cloud website emulator powered by a dedicated Puppeteer Chromium virtual machine, Turbo FPS screencast streaming, **WebAudeer** virtual stereo speakers, hardware-accelerated WebGL graphics, and **Fast 4G** network emulation.

Type any website domain or URL to emulate it live with interactive mouse, keyboard, audio, and right-click support.

---

## Key Features

### 1. Turbo FPS Chromium Streaming
* **Real-time CDP Screencasting**: Streams video frames directly from Chromium via Chrome DevTools Protocol (`Page.startScreencast`) to an HTML5 canvas at up to 60 FPS.
* **Low Latency & High Fidelity**: WebP / JPEG frame encoding with adaptive bitrate measurement and real-time latency diagnostics.
* **Aspect-Ratio Preserving Viewport**: Auto-scales to fit the user's display cleanly across desktop and mobile screens.

### 2. WebAudeer Custom Speakers
* **Real-Time Stereo Audio**: Captures WebAudio and HTML5 media element output inside the Chromium VM and streams raw PCM audio packets over WebSocket.
* **AudioWorklet & Continuous Resampling**: High-performance `AudioWorklet` processor with cubic Hermite resampling for glitch-free playback between 44.1 kHz and 48 kHz.
* **Live Acoustic Telemetry**: Master volume control, mute toggle, dynamic stereo RMS meters, and real-time active AudioContext / MediaElement monitoring.

### 3. Graphics Acceleration & 3D WebGL
* **Hardware Acceleration**: WebGL 2.0 acceleration enabled via ANGLE SwiftShader and GPU rasterization flags.
* **Stress-Tested Rendering**: Runs complex 3D scenes (Three.js, WebGL Aquarium) and interactive web games smoothly.

### 4. Fast 4G Network & Cloudflare Turnstile Ready
* **Realistic CDP Network Emulation**: Configured with standard Chromium Fast 4G conditions (8.1 Mbps download, 1.35 Mbps upload, 165ms RTT).
* **Anti-Bot & Stealth Hardening**: Launches Chromium without automation flags (`--disable-blink-features=AutomationControlled`, omitting `--enable-automation`), injects consistent Chrome `User-Agent` and Client Hints across all frames and sub-workers, and eliminates request interception latency so **Cloudflare Turnstile** and bot challenges verify cleanly without infinite loops.

### 5. Lambdafiles File Explorer & VM Downloads
* **Emulated Downloads**: Automatically captures downloads triggered inside the Chromium VM (`Browser.setDownloadBehavior`) or fetched via direct URL into **Lambdafiles**.
* **Smart Organization**: Classifies files into `Downloads`, `Documents`, `Media`, and `Archives` with MIME detection and SHA-256 checksums.
* **Preview & Local Export**: In-app previews for images and text files, rename/move tools, and one-click export to your local computer.
* **Path-Confined Storage**: Secure storage confined to isolated session directories (`/tmp/sigmator-vm-downloads`) preventing path traversal attacks.

### 6. Zetammations (Zeta Gammations) Cloud Persistence
* **Account Authorization**: Sign up or log in with **Zetammations** via Email/Password or Continue with Google (Zetammations SSO).
* **Firestore Sync**: Automatically flushes session downloads into Firestore with atomic transactions and strict owner-scoped security rules.

### 7. In-VM Right-Click & Context Actions
* **Native Context Menus**: Dispatches standard mouse events (`button: 'right'`) to let in-page custom menus (e.g. TurboWarp / Scratch blocks) render normally.
* **Sigmator Quick Actions**: Falls back to Sigmator's contextual menu for links, images, and pages:
  * *Save Link to Lambdafiles*
  * *Save Image to Lambdafiles*
  * *Save Media to Lambdafiles*
  * *Copy Selected Text*
  * *Back / Forward / Reload*

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                       Browser Client                        │
│  React 19 + Vite + Tailwind CSS v4                          │
│  - Canvas Screencast Renderer                               │
│  - WebAudeer AudioWorklet Deck                              │
│  - Lambdafiles File Explorer                                │
│  - Zetammations Auth & Settings Modal                       │
└──────────────────────────────┬──────────────────────────────┘
                               │ WebSocket (/ws/emulator)
                               │ + HTTP REST (/api/*)
┌──────────────────────────────▼──────────────────────────────┐
│                  Express & WebSocket Server                 │
│  server.ts + BrowserSession.ts                              │
│  - Video & Audio multiplexing (WS_FRAME_VIDEO, AUDIO)       │
│  - URL Guard (SSRF validation + DNS resolution check)       │
│  - Confined Downloads Store (/tmp/sigmator-vm-downloads)    │
│  - DNS-over-HTTPS (Google DoH) & System Resolver            │
└──────────────────────────────┬──────────────────────────────┘
                               │ CDP (Chrome DevTools Protocol)
┌──────────────────────────────▼──────────────────────────────┐
│                    Puppeteer Chromium VM                    │
│  chrome-headless-shell (Linux x86_64)                       │
│  - Fast 4G Network Conditions (Network.emulate)             │
│  - Page Screencasting (Page.startScreencast)                │
│  - WebAudeer PCM driver (__webaudeerPcm binding)            │
│  - WebGL 2.0 ANGLE SwiftShader Graphics Acceleration        │
└─────────────────────────────────────────────────────────────┘
```

---

## Project Structure

```
├── .env.example                # Environment variable templates
├── eslint.config.mjs           # ESLint configuration with Firebase security rules plugin
├── firebase-applet-config.json # Firebase connection parameters
├── firebase-blueprint.json     # Schema blueprint for Firestore collections
├── firestore.rules             # Hardened security rules with owner isolation & transaction safety
├── package.json                # Project dependencies and run scripts
├── server.ts                   # Full-stack server entry point (Express + ws + Vite middlewares)
├── server/
│   ├── browserSession.ts       # Puppeteer VM lifecycle, CDP screencast, input & download capture
│   ├── downloadsStore.ts       # Path-confined VM storage, checksums, and remote URL fetching
│   ├── keyboardMap.ts          # Physical-to-virtual Windows virtual key code mapping (Backspace, Enter, etc.)
│   ├── networkProfiles.ts      # Fast 4G / Slow 4G / 3G presets, stealth User-Agent & identity script
│   ├── urlGuard.ts             # SSRF protection, loopback/metadata IP blocking & domain normalization
│   └── webaudeerDriver.ts      # In-VM WebAudio / MediaElement hook script for WebAudeer streaming
├── src/
│   ├── audio/                  # WebAudeerClient, AudioWorklet node, continuous-phase resampler
│   ├── components/             # UI views: Emulator, Lambdafiles, WebAudeer, Network & GPU, Settings
│   ├── firebase.ts             # Firebase client SDK initialization & error handlers
│   ├── services/               # Lambdafiles Firestore synchronization & file management
│   ├── types/                  # TypeScript interface definitions for emulator, telemetry, and files
│   └── utils/                  # Telemetry formatting and quick launch sites
└── tsconfig.json               # TypeScript compiler configuration
```

---

## Getting Started

### Prerequisites
* **Node.js**: v20 or higher (v22 recommended)
* **Chromium**: Headless Chromium / Chrome binary installed

### Installation
```bash
npm install
```

### Running Locally
To start the full-stack dev server (Express backend + Vite client on port 3000):
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### Running Unit Tests
Sigmator includes comprehensive unit tests across network profiles, keyboard mappings, URL guards, download confinement, and audio resampling:
```bash
npx tsx --test server/downloadsStore.test.ts server/networkProfiles.test.ts server/urlGuard.test.ts server/keyboardMap.test.ts src/audio/resampler.test.ts src/utils/telemetry.test.ts
```

### Verification & Linting
```bash
# Typecheck TypeScript
npm run lint

# Build for production
npm run build
```

---

## Security & Defense-in-Depth

* **SSRF Mitigation**: Validates every navigation URL and performs async DNS lookups before navigation to reject private IPs (e.g. `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), loopback (`127.0.0.1`), and cloud metadata services (`169.254.169.254`, `metadata.google.internal`).
* **Subresource Protection**: Employs native CDP `Network.setBlockedURLs` to block loopback and cloud metadata requests directly in the browser engine without event-loop overhead.
* **Path Confinement**: All downloads are restricted to a randomized session directory under `/tmp/sigmator-vm-downloads` with strict path prefix assertions.
* **Zero-Trust Firestore Rules**: User documents in `users/{userId}/private/account` and `users/{userId}/lambdafiles/{fileId}` are strictly gated by `request.auth.uid == userId` with required email verification, strict key allowlists, and immutable creation timestamps.
