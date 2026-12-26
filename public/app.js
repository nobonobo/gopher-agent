const $ = id => document.getElementById(id);
const statusEl = $('status'), errorEl = $('error'), logEl = $('log');
const setStatus = s => statusEl.textContent = s;
const setError = s => errorEl.textContent = s || '';
const log = s => { logEl.textContent += s; logEl.scrollTop = logEl.scrollHeight; };
let playingAudio = false;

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
// blink timer (independent of mouth: sprite layers)
setInterval(() => {
  $('g-eyes').src = 'assets/gopher/eyes-closed.png';
  setTimeout(() => $('g-eyes').src = 'assets/gopher/eyes-open.png', 140);
}, 3400);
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
        src.connect(ctx.destination); src.onended = res; src.start();
      });
    } catch(e){ setError('chibi-tts失敗: ' + e.message); }
    finally { playingAudio = false; setMouth('closed'); }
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
        else if (ev.type === 'done'){ setStatus('準備完了'); flushSpeech(); }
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

let mediaStream = null, recorder = null, chunks = [];
let recState = 'idle'; // idle | starting | recording
const ptt = $('ptt');
function setRecUI(){
  ptt.textContent = recState === 'recording' ? '録音中…無音で自動送信／タップで即送信'
    : recState === 'starting' ? '準備中…' : 'タップして話す';
  ptt.classList.toggle('recording', recState === 'recording');
}
async function startRec(){
  ensureAudio(); // user gesture: unlock audio
  recState = 'starting'; setRecUI();
  try {
    await ensureASR();
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio:true });
    chunks = [];
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(mediaStream);
    await ctx.audioWorklet.addModule('capture-worklet.js');
    const proc = new AudioWorkletNode(ctx, 'capture-processor');
    src.connect(proc); // output not connected: capture only, no monitoring
    recorder = { ctx, proc, src };
    // 無音タイムアウト自動送信: 発話後に約1.8秒無音が続いたら停止して送信
    let speechSeen = false, lastSpeechAt = 0;
    const recStartedAt = performance.now();
    proc.port.onmessage = e => {
      const data = e.data;
      chunks.push(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      const now = performance.now();
      if (rms > 0.02) { speechSeen = true; lastSpeechAt = now; }
      if (recState === 'recording' &&
          ((speechSeen && now - lastSpeechAt > 1800) || now - recStartedAt > 60000)){
        stopRec();
      }
    };
    recState = 'recording'; setRecUI();
    setStatus('録音中…');
  } catch(e){ recState = 'idle'; setRecUI(); setError('マイク/ASR失敗: ' + e.message); }
}
async function stopRec(){
  if (!recorder) { recState = 'idle'; setRecUI(); return; }
  recState = 'idle'; setRecUI();
  const { ctx, proc, src } = recorder; recorder = null;
  proc.port.onmessage = null;
  proc.disconnect(); src.disconnect();
  mediaStream?.getTracks().forEach(t => t.stop());
  const rate = ctx.sampleRate; await ctx.close();
  // resample to 16kHz Int16
  const total = chunks.reduce((a,c)=>a+c.length,0);
  const flat = new Float32Array(total); let o = 0;
  for (const c of chunks) { flat.set(c, o); o += c.length; }
  const ratio = rate / 16000, outLen = Math.floor(total / ratio);
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++){
    const s = Math.max(-1, Math.min(1, flat[Math.floor(i * ratio)]));
    pcm[i] = s * 32767;
  }
  try {
    setStatus('認識中…');
    const r = JSON.parse(recognizer.recognize(pcm));
    const text = (r.sel || r.text || '').trim();
    if (text) sendChat(text); else { setStatus('聞き取れませんでした'); }
  } catch(e){ setError('認識失敗: ' + e.message); }
}

ptt.addEventListener('click', () => {
  if (recState === 'idle') startRec();
  else if (recState === 'recording') stopRec();
});
setRecUI();
function sendText(){
  const t = $('text').value.trim();
  if (t){ $('text').value=''; ensureAudio(); sendChat(t); }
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
setStatus('準備完了（初回録音時にASRモデル取得）');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
