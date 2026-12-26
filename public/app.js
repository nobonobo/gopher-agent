const $ = id => document.getElementById(id);
const statusEl = $('status'), errorEl = $('error'), logEl = $('log');
const setStatus = s => statusEl.textContent = s;
const setError = s => errorEl.textContent = s || '';
const log = s => { logEl.textContent += s; logEl.scrollTop = logEl.scrollHeight; };
let playingAudio = false;
let speechPending = 0; // queued+playing TTS sentences (echo gate for ASR)
const ttsActive = () => playingAudio || speechPending > 0;

// --- audio output ---
let audioCtx = null, playChain = Promise.resolve();
function ensureAudio(){
  if (!audioCtx) audioCtx = new (window.AudioContext||window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(()=>{});
  return audioCtx;
}

// --- chibi-tts (browser TTS) + Gopher sprite lip-sync ---
// voiceMode: 'mio'/'yamato' = chibi-tts in browser (chibi-yomi reads the text).
const voiceMode = () => $('voiceMode').value;
let speaker = null, ttsLoading = null;
async function ensureTTS(){
  if (speaker) return speaker;
  if (!ttsLoading) ttsLoading = (async () => {
    try {
      setStatus('TTSモデル読み込み中…（初回は約10MB）');
      const { load } = await import('chibi-runtime/tts');
      // models via same-origin Worker relay (HF direct = Failed to fetch)
      speaker = await load('chibi-tts', {
        base: 'https://vagent-pwa.nobonobo.workers.dev/models',
        progress: f => setStatus('TTSモデル読み込み中… ' + Math.round(f * 100) + '%'),
      });
      setStatus('準備完了');
      return speaker;
    } catch(e){ ttsLoading = null; throw e; }
  })();
  return ttsLoading;
}
// Gopher mouth from phoneme timing: durations() gives symbols+frames
// (frameMs each), so mouth shapes line up with the audio exactly.
const VOWEL_MOUTH = { a:'a', i:'i', u:'u', e:'e', o:'o' };
let mouthTimers = [];
function setMouth(v){
  $('g-mouth').src = 'assets/gopher/mouth-' + (v || 'closed') + '.png';
}
function scheduleMouth(timings, frameMs){
  mouthTimers.forEach(clearTimeout); mouthTimers = [];
  let t = 0, cur = 'closed';
  for (const { symbols, frames } of timings)
    symbols.forEach((sym, i) => {
      const v = window.gopherMouthForPhoneme ? window.gopherMouthForPhoneme(sym) : (VOWEL_MOUTH[sym] || 'closed'); // 無声化母音A/I/U/E/O・子音・無音は閉じ
      if (v !== cur){ cur = v; mouthTimers.push(setTimeout(() => setMouth(v), t)); }
      t += frames[i] * frameMs;
    });
  mouthTimers.push(setTimeout(() => setMouth('closed'), t));
}
// blink timer (independent of mouth: sprite layers; random interval,
// occasional double blink / half-lid, like a living idle)
(function blinkLoop(){
  const wait = 2200 + Math.random() * 3200;
  setTimeout(() => {
    const eyes = $('g-eyes');
    const blink = (done) => {
      eyes.src = 'assets/gopher/eyes-half.png';
      setTimeout(() => { eyes.src = 'assets/gopher/eyes-closed.png';
        setTimeout(() => { eyes.src = 'assets/gopher/eyes-open.png'; done && done(); }, 110);
      }, 55);
    };
    if (Math.random() < 0.18) blink(() => setTimeout(() => blink(blinkLoop), 160));
    else blink(blinkLoop);
  }, wait);
})();

// --- Live2D-like procedural idle motion ---
// Head group (head+ears+eyes+mouth) sways/tilts/bobs around the neck,
// ears wiggle independently (extracted ear layers), gaze drifts,
// body breathes. Speaking adds amplitude-linked bob/nod via an
// AnalyserNode on the TTS output; listening perks the ears and
// stills the gaze. All values are smoothed (no jitter), layered
// sines act as slow noise. Lip-sync (mouth src) and blink (eyes src)
// stay independent of these transforms.
// prefers-reduced-motion or the settings toggle stops everything.
let speechAnalyser = null, speechLevel = 0;
const motionState = { x:0, y:0, rot:0, earL:0, earR:0, gazeX:0, gazeY:0, breath:0 };
const gazeTarget = { x:0, y:0 };
let nextGazeAt = 0, nextTwitchAt = 0, twitch = null, nextTiltAt = 0, tiltEvent = null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function motionEnabled(){
  const el = $('motion');
  return (!el || el.checked) && !reducedMotion.matches;
}
function clearMotion(){
  for (const id of ['g-head','g-body','g-ear-l','g-ear-r','g-eyes'])
    $(id).style.transform = '';
}
function motionFrame(now){
  requestAnimationFrame(motionFrame);
  if (!motionEnabled() || document.hidden){ clearMotion(); return; }
  const t = now / 1000;
  const unit = $('gopher').clientWidth / 1024 || 0.5; // px per sprite px
  // speaking level from TTS analyser (smoothed RMS)
  let level = 0;
  if (speechAnalyser && playingAudio){
    const buf = new Float32Array(speechAnalyser.fftSize);
    speechAnalyser.getFloatTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += v * v;
    level = Math.min(1, Math.sqrt(sum / buf.length) * 4);
  }
  speechLevel += (level - speechLevel) * 0.35;
  const speaking = speechLevel > 0.04;
  const listening = typeof micOn !== 'undefined' && micOn && !ttsActive();
  // occasional events: gaze shift, one-ear twitch, curious head tilt
  if (now > nextGazeAt){
    nextGazeAt = now + 1800 + Math.random() * 3200;
    gazeTarget.x = listening ? (Math.random() - 0.5) * 2 : (Math.random() - 0.5) * 9;
    gazeTarget.y = (Math.random() - 0.5) * 4;
  }
  if (now > nextTwitchAt){
    nextTwitchAt = now + 3500 + Math.random() * 6000;
    twitch = { side: Math.random() < 0.5 ? 'L' : 'R', start: now };
  }
  if (now > nextTiltAt){
    nextTiltAt = now + 7000 + Math.random() * 9000;
    tiltEvent = { start: now, amp: (Math.random() < 0.5 ? -1 : 1) * (1.6 + Math.random() * 1.6) };
  }
  const twitchDeg = (side) => {
    if (!twitch || twitch.side !== side) return 0;
    const e = (now - twitch.start) / 1000;
    return e > 0.7 ? 0 : Math.sin(e * 28) * 7 * Math.exp(-e * 6);
  };
  let tilt = 0;
  if (tiltEvent){
    const e = (now - tiltEvent.start) / 1000;
    if (e < 2.4) tilt = tiltEvent.amp * Math.sin(Math.min(1, e / 2.4) * Math.PI);
  }
  // targets: breathing + slow sway (layered sines) + state motion
  const breath = Math.sin(t * 1.35);
  const target = {
    x: Math.sin(t * 0.53) * 5 + Math.sin(t * 1.31 + 1.7) * 2,
    y: breath * 3.5 + (speaking ? -speechLevel * 9 + Math.sin(t * 9) * speechLevel * 2.5 : 0),
    rot: Math.sin(t * 0.41 + 0.6) * 1.5 + Math.sin(t * 1.07) * 0.5 + tilt
         + (speaking ? Math.sin(t * 5.2) * speechLevel * 1.6 : 0)
         + (listening ? Math.sin(t * 0.9) * 0.8 : 0),
    earL: Math.sin(t * 1.9 + 0.4) * 2.2 + twitchDeg('L') + (listening ? -3 : 0)
          + (speaking ? Math.sin(t * 7.3) * speechLevel * 3 : 0),
    earR: Math.sin(t * 1.7 + 2.1) * 2.2 + twitchDeg('R') + (listening ? 3 : 0)
          + (speaking ? Math.cos(t * 6.7) * speechLevel * 3 : 0),
    gazeX: gazeTarget.x, gazeY: gazeTarget.y,
    breath,
  };
  // critically-damped-ish smoothing toward target (frame-rate aware)
  const k = 1 - Math.exp(-0.016 * 7);
  for (const key of Object.keys(target))
    motionState[key] += (target[key] - motionState[key]) * k;
  const s = motionState;
  $('g-head').style.transform =
    `translate(${(s.x * unit).toFixed(2)}px, ${(s.y * unit).toFixed(2)}px) rotate(${s.rot.toFixed(3)}deg)`;
  $('g-body').style.transform = `scaleY(${(1 + s.breath * 0.004).toFixed(4)})`;
  $('g-ear-l').style.transform = `rotate(${s.earL.toFixed(3)}deg)`;
  $('g-ear-r').style.transform = `rotate(${s.earR.toFixed(3)}deg)`;
  $('g-eyes').style.transform =
    `translate(${(s.gazeX * unit).toFixed(2)}px, ${(s.gazeY * unit).toFixed(2)}px)`;
}
requestAnimationFrame(motionFrame);
function cleanForSpeech(t){
  if (window.gopherCleanForSpeech) return window.gopherCleanForSpeech(t);
  return t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '')
          .replace(/[*_`#>]/g, '').trim();
}
// Go WASM core (wasm/core.go): sentence split / speech clean / mouth map.
// JS fallback above/below keeps the app working if WASM fails to load.
(async () => {
  try {
    const go = new Go();
    const r = await WebAssembly.instantiateStreaming(fetch('main.wasm'), go.importObject)
      .catch(async () => WebAssembly.instantiate(await (await fetch('main.wasm')).arrayBuffer(), go.importObject));
    go.run(r.instance);
  } catch(e){ /* fallback to JS logic */ }
})();
function enqueueChibi(text){
  const clean = cleanForSpeech(text);
  if (!clean) return;
  speechPending++;
  onTtsGateChange();
  playChain = playChain.then(async () => {
    try {
      const sp = await ensureTTS();
      const timings = [];
      const { audio, sampleRate } = sp.speak(clean, {
        voice: voiceMode(),
        durations: ({ symbols, frames }) => { timings.push({ symbols, frames }); return frames; },
      });
      const ctx = ensureAudio(); await ctx.resume();
      const buf = ctx.createBuffer(1, audio.length, sampleRate);
      buf.copyToChannel(audio, 0);
      playingAudio = true;
      scheduleMouth(timings, sp.frameMs);
      await new Promise(res => {
        const src = ctx.createBufferSource(); src.buffer = buf;
        if (!speechAnalyser){
          speechAnalyser = ctx.createAnalyser();
          speechAnalyser.fftSize = 512;
          speechAnalyser.connect(ctx.destination);
        }
        src.connect(speechAnalyser); src.onended = res; src.start();
      });
    } catch(e){ setError('chibi-tts失敗: ' + e.message); }
    finally {
      playingAudio = false; setMouth('closed');
      speechPending = Math.max(0, speechPending - 1);
      onTtsGateChange();
    }
  });
}
// chunk text -> sentences for chibi mode (speak as sentences complete)
let speechBuf = '';
function feedSpeech(chunk){
  speechBuf += chunk;
  if (window.gopherSplitSentences){
    const { sentences, rest } = JSON.parse(window.gopherSplitSentences(speechBuf));
    sentences.forEach(enqueueChibi); speechBuf = rest; return;
  }
  let m;
  while ((m = speechBuf.match(/^[\s\S]*?[。！？!?\n]/))){
    enqueueChibi(m[0]); speechBuf = speechBuf.slice(m[0].length);
  }
}
function flushSpeech(){ if (speechBuf.trim()) enqueueChibi(speechBuf); speechBuf = ''; }


// --- chat NDJSON (TTSなし: Workerが直接ガジェットAPIへ送る) ---
// Half-duplex turn queue: utterances arriving while a reply streams
// (or TTS plays) wait their turn instead of overlapping requests.
let turnChain = Promise.resolve();
function queueChat(text){
  turnChain = turnChain.then(() => sendChat(text)).catch(()=>{});
  return turnChain;
}
async function sendChat(text){
  const token = localStorage.getItem('muse-token') || '';
  if (!token) { setError('設定でトークンを保存してください'); return; }
  setError(''); log('\nあなた: ' + text + '\nGopher: ');
  setStatus('送信中…');
  try {
    const resp = await fetch('https://muse.irieda.com/chat-text', {
      method:'POST',
      headers:{ 'Authorization':'Bearer ' + token, 'Content-Type':'application/json' },
      body: JSON.stringify({ text, wait: 300 })
    });
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' ' + (await resp.text()).slice(0,200));
    const reader = resp.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;){
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream:true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0){
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'chunk'){ log(ev.text || ''); feedSpeech(ev.text || ''); }
        else if (ev.type === 'status'){ setStatus(ev.activity + ' / ' + ev.state); }
        else if (ev.type === 'error') setError('エラー: ' + (ev.error || JSON.stringify(ev)));
        else if (ev.type === 'done'){ flushSpeech(); setStatus(micOn ? '聞き取り中…（マイク継続中）' : '準備完了'); }
      }
    }
  } catch(e){ setError('通信失敗: ' + e.message); setStatus('失敗'); }
}

// --- ASR (chibi-asr, main thread; Worker化は次段階) ---
let recognizer = null, asrLoading = null;
async function ensureASR(){
  if (recognizer) return recognizer;
  if (!asrLoading) asrLoading = (async () => {
    try {
      setStatus('ASRモデル読み込み中…（初回はダウンロード）');
      const { load } = await import('chibi-runtime/asr');
      const int4 = $('int4').checked;
      // モデルは同一オリジンのWorker経由（HF直行はFailed to fetchになるため）
      recognizer = await load(int4 ? 'chibi-asr:int4' : 'chibi-asr', {
        url: 'https://vagent-pwa.nobonobo.workers.dev/model/chibi-asr-' + (int4 ? 'int4' : 'int8') + '.gguf',
        progress: f => setStatus('ASRモデル読み込み中… ' + Math.round(f * 100) + '%'),
      });
      setStatus('準備完了');
      return recognizer;
    } catch(e){ asrLoading = null; throw e; } // 失敗時は再試行できるように
  })();
  return asrLoading;
}

// --- continuous streaming ASR (chibi-asr listen()) ---
// Mic button toggles a listening *session* only: it stays on across
// turns. Audio is pushed to listener.push() as it arrives, partial
// text is shown live, and each finalized utterance (0.6s silence
// segment) is queued as a chat turn. The mic is never turned off
// per turn; only tapping the button again ends the session.
let mediaStream = null, capture = null, listener = null;
let micOn = false, micStarting = false;
const ptt = $('ptt');
const partialEl = $('partial');
function setPartial(s){ if (partialEl) partialEl.textContent = s || ''; }
function setRecUI(){
  ptt.textContent = micStarting ? '準備中…'
    : micOn ? (ttsActive() ? 'マイクON（再生中は聞き取り一時停止）タップでOFF'
                           : 'マイクON・聞き取り中…タップでOFF')
    : 'マイクをONにして連続対話';
  ptt.classList.toggle('recording', micOn);
}
// Echo gate: while TTS is queued/playing, mic samples are dropped
// (not pushed to the recognizer) so the agent does not recognize
// its own voice. A fresh listener on gate transitions discards any
// partial built from echo or from speech cut off by playback.
let gateWasActive = false;
function onTtsGateChange(){
  const active = ttsActive();
  if (micOn && listener && active !== gateWasActive){
    try { listener = recognizer.listen(); } catch(e){ /* keep old */ }
    setPartial('');
    resetResampler();
    if (!active) setStatus('聞き取り中…（マイク継続中）');
  }
  gateWasActive = active;
  setRecUI();
}
// Streaming resample capture-rate Float32 -> 16kHz Int16, batched
// to ~0.2s pushes so listen() is not called per worklet quantum.
let rsPhase = 0, rsCarry = new Float32Array(0), pcmBatch = [], pcmBatchLen = 0;
function resetResampler(){ rsPhase = 0; rsCarry = new Float32Array(0); pcmBatch = []; pcmBatchLen = 0; }
function pushCapture(data, rate){
  const ratio = rate / 16000;
  const buf = new Float32Array(rsCarry.length + data.length);
  buf.set(rsCarry); buf.set(data, rsCarry.length);
  const out = [];
  let pos = rsPhase;
  while (pos < buf.length){
    const s = Math.max(-1, Math.min(1, buf[Math.floor(pos)]));
    out.push(s * 32767);
    pos += ratio;
  }
  const consumed = Math.min(buf.length, Math.floor(pos));
  rsCarry = buf.slice(consumed);
  rsPhase = pos - consumed;
  if (out.length){
    const pcm = Int16Array.from(out);
    pcmBatch.push(pcm); pcmBatchLen += pcm.length;
  }
  if (pcmBatchLen >= 3200) flushPcm();
}
function flushPcm(){
  if (!listener || !pcmBatchLen) { pcmBatch = []; pcmBatchLen = 0; return; }
  const pcm = new Int16Array(pcmBatchLen); let o = 0;
  for (const c of pcmBatch) { pcm.set(c, o); o += c.length; }
  pcmBatch = []; pcmBatchLen = 0;
  try {
    const r = JSON.parse(listener.push(pcm));
    setPartial(r.partial || '');
    for (const u of (r.utterances || [])){
      const text = (u.text || u.sel || '').trim();
      if (text){ setPartial(''); queueChat(text); }
    }
  } catch(e){ setError('認識失敗: ' + e.message); }
}
async function startListening(){
  ensureAudio(); // user gesture: unlock audio
  micStarting = true; setRecUI();
  try {
    await ensureASR();
    await ensureTTS().catch(()=>{}); // warm TTS so first reply is not delayed
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation:true, noiseSuppression:true, autoGainControl:true }
    });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(mediaStream);
    await ctx.audioWorklet.addModule('capture-worklet.js');
    const proc = new AudioWorkletNode(ctx, 'capture-processor');
    src.connect(proc); // output not connected: capture only, no monitoring
    capture = { ctx, proc, src };
    listener = recognizer.listen();
    resetResampler();
    gateWasActive = ttsActive();
    proc.port.onmessage = e => {
      if (!micOn || ttsActive()) return; // echo gate: drop while speaking
      pushCapture(e.data, ctx.sampleRate);
    };
    micOn = true;
    setStatus('聞き取り中…（マイク継続中）');
  } catch(e){ setError('マイク/ASR失敗: ' + e.message); }
  micStarting = false; setRecUI();
}
async function stopListening(){
  micOn = false; setRecUI(); setPartial('');
  // Flush any in-progress utterance as a final turn before closing.
  try {
    flushPcm();
    if (listener){
      const r = JSON.parse(listener.finish());
      for (const u of (r.utterances || [])){
        const text = (u.text || u.sel || '').trim();
        if (text) queueChat(text);
      }
    }
  } catch(e){ /* closing anyway */ }
  listener = null;
  if (capture){
    const { ctx, proc, src } = capture; capture = null;
    proc.port.onmessage = null;
    proc.disconnect(); src.disconnect();
    await ctx.close().catch(()=>{});
  }
  mediaStream?.getTracks().forEach(t => t.stop());
  mediaStream = null;
  setStatus('準備完了');
}
ptt.addEventListener('click', () => {
  if (micStarting) return;
  if (micOn) stopListening(); else startListening();
});
setRecUI();
function sendText(){
  const t = $('text').value.trim();
  if (t){ $('text').value=''; ensureAudio(); queueChat(t); }
}
$('send').onclick = sendText;
$('text').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229){
    e.preventDefault(); sendText();
  }
});
$('token').value = localStorage.getItem('muse-token') || '';
$('saveToken').onclick = () => { localStorage.setItem('muse-token', $('token').value.trim()); setStatus('トークン保存済み'); };
$('deleteToken').onclick = () => { localStorage.removeItem('muse-token'); $('token').value = ''; setStatus('トークン削除済み'); };
{
  const saved = localStorage.getItem('gopher-agent-voiceMode');
  if (saved === 'mio' || saved === 'yamato') $('voiceMode').value = saved;
  $('voiceMode').addEventListener('change', () => {
    localStorage.setItem('gopher-agent-voiceMode', $('voiceMode').value);
    ensureTTS().catch(e => setError('TTS読み込み失敗: ' + e.message));
  });
}
{
  const savedMotion = localStorage.getItem('gopher-agent-motion');
  if (savedMotion !== null) $('motion').checked = savedMotion === '1';
  $('motion').addEventListener('change', () =>
    localStorage.setItem('gopher-agent-motion', $('motion').checked ? '1' : '0'));
}
setStatus('準備完了（マイクON時にASRモデル取得）');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
