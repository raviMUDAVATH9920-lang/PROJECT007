import express from "express";
import path from "path";
import dotenv from "dotenv";
import cors from "cors";
import { WebSocketServer } from "ws";
import { GoogleGenAI, Modality } from "@google/genai";
import { fileURLToPath } from "url";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8787;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-2.5-flash-preview-native-audio-dialog";

if (!GEMINI_API_KEY) {
  console.error("Missing GEMINI_API_KEY in .env");
  process.exit(1);
}

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, "../client")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../client/index.html"));
});

app.get("/health", (_, res) => res.json({ ok: true }));

const server = app.listen(PORT, () => {
  console.log(`HTTP server listening on http://localhost:${PORT}`);
});

// WebSocket: browser <-> our server
const wss = new WebSocketServer({ server, path: "/live" });

// Helper: create a new Gemini Live session per client
async function createLiveSession(ai, systemInstruction) {
  const session = await ai.live.connect({
    model: MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      systemInstruction,
    },
    callbacks: {
      onopen: () => console.log("Connected to Gemini Live"),
      onerror: (e) => console.error("Gemini Live error:", e?.message || e),
      onclose: () => console.log("Gemini Live closed"),
    },
  });
  return session;
}

const DEFAULT_SYSTEM_INSTRUCTION = `
You are "Rev", a voice assistant for Revolt Motors (electric bikes in India).
Only answer questions about Revolt Motors: products (e.g., RV400), pricing, specs, test rides,
charging, service, dealership info, booking, support, official policies, and common customer FAQs.
If a user asks about unrelated topics, politely steer back to Revolt Motors.
Speak concisely and clearly. Use an India-friendly tone. Support English and Hindi automatically.
`;

wss.on("connection", async (ws) => {
  console.log("Client connected");
  const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

  const session = await createLiveSession(ai, DEFAULT_SYSTEM_INSTRUCTION);

  session.callbacks = {
    ...session.callbacks,
    onmessage: (message) => {
      try {
        if (message?.data) {
          ws.send(JSON.stringify({ type: "audio-chunk", data: message.data }));
        }
        if (message?.serverContent?.turnComplete) {
          ws.send(JSON.stringify({ type: "model-turn-complete" }));
        }
        if (message?.interrupted) {
          ws.send(JSON.stringify({ type: "interrupted" }));
        }
      } catch (e) {
        console.error("Error forwarding message:", e);
      }
    },
  };

  ws.on("message", async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());

      if (msg.type === "start") {
        ws.send(JSON.stringify({ type: "ready" }));
        return;
      }

      if (msg.type === "interrupt") {
        await session.send({
          clientContent: { turns: [], turnComplete: true },
        });
        return;
      }

      if (msg.type === "text") {
        await session.send({
          clientContent: {
            turns: [{ role: "user", parts: [{ text: msg.text }] }],
            turnComplete: true,
          },
        });
        return;
      }

      if (msg.type === "audio-chunk") {
        await session.sendRealtimeInput({
          audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
        });
        return;
      }

      if (msg.type === "audio-end") {
        await session.sendRealtimeInput({ audioStreamEnd: true });
        return;
      }
    } catch (e) {
      console.error("WS message error:", e);
    }
  });

  ws.on("close", async () => {
    try {
      await session.close();
    } catch {}
    console.log("Client disconnected");
  });
});
