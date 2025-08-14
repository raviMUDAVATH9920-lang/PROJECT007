# Rev-like Voice Chat (Gemini Live, server-to-server)

This is a minimal starter that replicates the **Rev** voice chatbot flow using **Gemini Live API** with a **server-to-server** architecture.

- Backend: Node.js + Express + `ws` + `@google/genai` Live API (WebSocket)
- Frontend: Vanilla JS + Web Audio (record/play), clean minimal UI
- Features: barge-in (interruptions), low-latency streaming audio, multilingual
- Models: defaults to `gemini-2.5-flash-preview-native-audio-dialog` (native audio). You can switch to `gemini-live-2.5-flash-preview` or `gemini-2.0-flash-live-001` for development.

## Quick Start

1) **Prereqs**
   - Node 18+
   - A Gemini API key from https://aistudio.google.com (free tier works)

2) **Configure env**

```bash
cd server
cp .env.example .env
# edit .env and paste your key
```

3) **Install + run backend**

```bash
npm i
npm run dev
```

4) **Open the UI**

Open `client/index.html` in a local server (e.g. VS Code Live Server) or run any static file server from the project root:

```bash
# from project root
python3 -m http.server 5173
# then browse http://localhost:5173/client/
```

> Tip: On Windows use `npx http-server client -p 5173`.

The UI connects to the backend at `ws://localhost:8787/live` by default. Adjust in `client/main.js` if needed.

## How it works (Server-to-Server)

- The browser streams mic audio to **your Node server**, not to Google.
- Node opens a **Gemini Live** session via `@google/genai` and **pipes audio/text both ways**.
- We set `responseModalities: ['AUDIO']` and a Revolt-only **system instruction**.
- **Barge-in/interrupt**: when the user clicks *Interrupt* (or starts talking), the server sends a `clientContent`  message which **cuts off** the current generation (see "BidiGenerateContentClientContent interrupts current generation" in docs).

## Useful docs

- Live API Get Started (models + arch + tokens): https://ai.google.dev/gemini-api/docs/live
- WebSockets API reference (messages, interruptions): https://ai.google.dev/api/live
- Models list: https://ai.google.dev/gemini-api/docs/models

## Demo video checklist

- Start recording, ask a question, let AI answer
- While AI is speaking, press **Interrupt** and speak another question
- Show latency ~1–2s between end of your speech and start of reply
- Show multi-lingual response (try English & Hindi)

## Notes

- Input audio: 16-bit PCM, 16kHz, mono; output: 24kHz PCM (the code handles browser resampling to 16k PCM and plays 24k PCM).
- Free tier rate limits can be tight on `native-audio-dialog`; switch to `gemini-live-2.5-flash-preview` while testing.
