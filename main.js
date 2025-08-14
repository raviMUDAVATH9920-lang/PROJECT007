// Minimal client for Rev-like voice chat
// - Streams mic audio (PCM16 @16kHz) to Node server via WebSocket
// - Plays back PCM16 @24kHz from server
// - Supports 'Interrupt' to barge-in

const WS_URL = `ws://localhost:8787/live`;

const btnConnect = document.getElementById('btnConnect');
const btnStart = document.getElementById('btnStart');
const btnStop = document.getElementById('btnStop');
const btnInterrupt = document.getElementById('btnInterrupt');
const wsState = document.getElementById('wsState');
const micState = document.getElementById('micState');
const logEl = document.getElementById('log');
const textInput = document.getElementById('textInput');
const langInput = document.getElementById('lang');

let ws;
let audioCtx;
let micStream;
let scriptNode;
let playing = false;
let playbackQueue = []; // Int16Array chunks at 24kHz

function log(msg) {
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(line);
}

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  ws = new WebSocket(WS_URL);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    wsState.textContent = 'connected';
    log('connected to backend');
    ws.send(JSON.stringify({ type: 'start' }));
    btnStart.disabled = false;
    btnInterrupt.disabled = false;
  };
  ws.onclose = () => {
    wsState.textContent = 'disconnected';
    log('disconnected');
    btnStart.disabled = true;
    btnStop.disabled = true;
    btnInterrupt.disabled = true;
  };
  ws.onerror = (e) => log('ws error: ' + e.message);
  ws.onmessage = (evt) => {
    try {
      const m = JSON.parse(evt.data);
      if (m.type === 'audio-chunk') {
        // base64 -> Int16Array (24kHz mono)
        const buf = Uint8Array.from(atob(m.data), c => c.charCodeAt(0)).buffer;
        const i16 = new Int16Array(buf);
        playbackQueue.push(i16);
        if (!playing) drainPlayback();
      } else if (m.type === 'model-turn-complete') {
        log('model turn complete');
      } else if (m.type === 'interrupted') {
        log('model interrupted');
        // Drop queued audio
        playbackQueue = [];
      }
    } catch (e) {
      // ignore non-JSON (shouldn't happen here)
    }
  };
}

btnConnect.onclick = connect;

async function startMic() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const source = audioCtx.createMediaStreamSource(micStream);

  // ScriptProcessor to access PCM float32 frames at the AudioContext rate (48k)
  scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
  source.connect(scriptNode);
  scriptNode.connect(audioCtx.destination); // required by some browsers, volume is zero

  scriptNode.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0); // Float32 48k
    const pcm16_16k = floatTo16kPCM(input, audioCtx.sampleRate); // Int16Array 16k mono
    const b64 = i16ToBase64(pcm16_16k);
    ws?.send(JSON.stringify({ type: 'audio-chunk', data: b64 }));
  };

  micState.textContent = 'on';
  btnStart.disabled = true;
  btnStop.disabled = false;
}

function stopMic() {
  if (scriptNode) {
    scriptNode.disconnect();
    scriptNode.onaudioprocess = null;
    scriptNode = null;
  }
  if (micStream) {
    micStream.getTracks().forEach(t => t.stop());
    micStream = null;
  }
  micState.textContent = 'off';
  btnStart.disabled = false;
  btnStop.disabled = true;
  ws?.send(JSON.stringify({ type: 'audio-end' }));
}

btnStart.onclick = startMic;
btnStop.onclick = stopMic;

btnInterrupt.onclick = () => {
  playbackQueue = [];
  ws?.send(JSON.stringify({ type: 'interrupt' }));
  log('interrupt sent');
};

// Optional: send a text message by pressing Enter
textInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const text = textInput.value.trim();
    if (!text) return;
    const lang = langInput.value.trim();
    const msg = lang ? `[${lang}] ${text}` : text;
    ws?.send(JSON.stringify({ type: 'interrupt' })); // cut any speech
    ws?.send(JSON.stringify({ type: 'text', text: msg }));
    textInput.value = '';
  }
});

// ------- Audio helpers (resample + playback) -------

// Convert Float32Array at inputSampleRate (likely 48k) to Int16Array at exactly 16kHz mono
function floatTo16kPCM(float32Array, inputSampleRate) {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const newLength = Math.floor(float32Array.length / ratio);
  const output = new Int16Array(newLength);
  let pos = 0;
  let idx = 0;
  while (idx < newLength) {
    const nextPos = Math.min(float32Array.length, Math.round((idx + 1) * ratio));
    let sum = 0;
    let count = 0;
    while (pos < nextPos) {
      sum += float32Array[pos++];
      count++;
    }
    const avg = sum / count;
    const s = Math.max(-1, Math.min(1, avg));
    output[idx++] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return output;
}

function i16ToBase64(i16) {
  const bytes = new Uint8Array(i16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// Playback: schedule chunks as small AudioBuffers at 24kHz
async function drainPlayback() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  if (playing) return;
  playing = true;
  while (playbackQueue.length) {
    const chunk = playbackQueue.shift();
    await playPCM16At24000(chunk);
  }
  playing = false;
}

async function playPCM16At24000(int16) {
  // Convert to Float32 and upsample from 24k to AudioContext rate
  const srcRate = 24000;
  const dstRate = audioCtx.sampleRate;
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) float32[i] = Math.max(-1, int16[i] / 0x8000);

  const duration = float32.length / srcRate;
  const offline = new OfflineAudioContext(1, Math.ceil(duration * dstRate), dstRate);
  const buffer = offline.createBuffer(1, float32.length, srcRate);
  buffer.copyToChannel(float32, 0);

  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();

  const node = audioCtx.createBufferSource();
  node.buffer = rendered;
  node.connect(audioCtx.destination);
  node.start();
  // Wait for this buffer to finish before allowing next chunk
  await new Promise(res => setTimeout(res, (rendered.length / rendered.sampleRate) * 1000));
}
