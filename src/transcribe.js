// 0.8: recordings become text. Attach an audio file (a lecture, a meeting, a voice memo: .mp3, .m4a, .wav, .ogg,
// .webm, .flac, .aac) and New Horizon writes down what was said with its offline speech model (whisper.cpp,
// voice.rs), in pieces of up to 3 minutes, then attaches the transcript, so you can ask for a summary, notes or
// a quiz. Nothing leaves the computer. The audio is decoded by the window (its formats depend on the system).
// Loaded after voice.js and main.js.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  const AUDIO = /\.(mp3|m4a|mp4a|wav|ogg|oga|opus|webm|flac|aac)$/i;
  const PIECE = 16_000 * 170; // samples a piece (a little under the app's 3 minutes)
  const MAX_BYTES = 200 * 1024 * 1024;
  const MAX_SECONDS = 60 * 60; // decoded audio is kept whole in memory: longer recordings are split first

  const isAudio = (f) => AUDIO.test(f?.name || "") || /^audio\//.test(f?.type || "");
  const mins = (s) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${r} s` : `${r} s`; };
  const stamp = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  /** 16 kHz mono 16-bit samples of an audio file (the window decodes it). */
  async function decode(file) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error("This window can't decode audio.");
    // Decoded straight at 16 kHz (what the speech model wants): a quarter of the memory of 48 kHz, nothing to resample.
    let ctx;
    try { ctx = new Ctx({ sampleRate: 16000 }); } catch { ctx = new Ctx(); }
    try {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      const ch = [];
      for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
      // mix to mono
      let mono = ch[0];
      if (ch.length > 1) {
        mono = new Float32Array(buf.length);
        for (const d of ch) for (let i = 0; i < d.length; i++) mono[i] += d[i] / ch.length;
      }
      return { pcm: window.NHVoice.toPcm16k([mono], buf.sampleRate), seconds: buf.duration };
    } finally { ctx.close?.(); }
  }

  /** How long a recording is, from its first bytes only (null when the window can't tell). */
  function length(file) {
    return new Promise((resolve) => {
      let url = null;
      try { url = URL.createObjectURL(file); } catch { resolve(null); return; }
      const a = document.createElement("audio");
      const done = (v) => { clearTimeout(t); try { URL.revokeObjectURL(url); } catch { /* gone */ } resolve(v); };
      const t = setTimeout(() => done(null), 4000);
      a.preload = "metadata";
      a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
      a.onerror = () => done(null);
      a.src = url;
    });
  }

  /** Reads one audio file into {name, text} (a transcript with times), or {note} when it can't. */
  async function read(file, room, progress, signal) {
    if (!call || window.NH_WEB || !window.NHVoice?.toPcm16k) return { note: `${file.name} is a recording: the app can turn it into text, the browser version can't.` };
    if (file.size > MAX_BYTES) return { note: `${file.name} is bigger than 200 MB, so it wasn't read.` };
    let info = null;
    try { info = await call("voice_info"); } catch { info = null; }
    if (!info?.available) return { note: "Turning recordings into text isn't part of this version of New Horizon." };
    if (!info.installed) return { note: `To turn ${file.name} into text, New Horizon needs its speech model first: press the microphone button and pick Download it (once; then it works offline).` };
    if (room <= 0) return { cut: true };
    const secs = file instanceof Blob ? await length(file) : null;
    if (secs && secs > MAX_SECONDS) return { note: `${file.name} is ${mins(secs)} long. Recordings of up to an hour can be written down: split it into parts first.` };
    let d;
    try { d = await decode(file); } catch { return { note: `${file.name} couldn't be opened as audio on this computer. Try saving it as .mp3 or .wav.` }; }
    if (d.seconds > MAX_SECONDS) return { note: `${file.name} is ${mins(d.seconds)} long. Recordings of up to an hour can be written down: split it into parts first.` };
    const pieces = Math.max(1, Math.ceil(d.pcm.length / PIECE));
    const lines = [];
    let failed = "", lastError = "", missed = 0;
    try {
    for (let k = 0; k < pieces; k++) {
      if (signal?.aborted) return { note: `Stopped writing down ${file.name}.` };
      progress?.(`Writing down ${file.name}: ${Math.round((k / pieces) * 100)}% of ${mins(d.seconds)}…`);
      const part = d.pcm.subarray(k * PIECE, Math.min(d.pcm.length, (k + 1) * PIECE));
      let t = "";
      const bytes = new Uint8Array(part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength));
      // One failed piece doesn't throw away the rest: it is tried once more, then marked as a gap.
      for (let attempt = 0; attempt < 2; attempt++) {
        try { t = String(await call("voice_transcribe", bytes) || "").trim(); failed = ""; break; }
        catch (e) { failed = String(e?.message || e); }
      }
      if (failed) { missed++; lines.push(`[${stamp((k * PIECE) / 16000)}] (this part couldn't be written down)`); lastError = failed; failed = ""; }
      else if (t) lines.push(`[${stamp((k * PIECE) / 16000)}] ${t}`);
    }
    } finally { progress?.(""); }
    if (missed && missed === lines.length) return { note: `${file.name} couldn't be turned into text: ${lastError}` };
    if (!lines.length) return { note: `No speech was heard in ${file.name}.` };
    let text = `Transcript of ${file.name} (${mins(d.seconds)}, written down on this computer; it can have mistakes):\n\n${lines.join("\n\n")}`;
    let cut = false;
    if (text.length > room) { text = text.slice(0, Math.max(0, room)); cut = true; }
    if (!text.trim()) return { cut: true };
    const note = missed ? `${missed === 1 ? "One part" : `${missed} parts`} of ${file.name} couldn't be written down (${lastError}); the transcript marks where.` : undefined;
    return { file: { name: `Transcript: ${file.name}`, text }, cut, note };
  }

  window.NHTranscribe = { isAudio, read };
})();
