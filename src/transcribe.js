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

  const isAudio = (f) => AUDIO.test(f?.name || "") || /^audio\//.test(f?.type || "");
  const mins = (s) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${r} s` : `${r} s`; };
  const stamp = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  /** 16 kHz mono 16-bit samples of an audio file (the window decodes it). */
  async function decode(file) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error("This window can't decode audio.");
    const ctx = new Ctx();
    try {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      const ch = [];
      for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
      // mix to mono
      const mono = new Float32Array(buf.length);
      for (const d of ch) for (let i = 0; i < d.length; i++) mono[i] += d[i] / ch.length;
      return { pcm: window.NHVoice.toPcm16k([mono], buf.sampleRate), seconds: buf.duration };
    } finally { ctx.close?.(); }
  }

  /** Reads one audio file into {name, text} (a transcript with times), or {note} when it can't. */
  async function read(file, room, progress) {
    if (!call || window.NH_WEB || !window.NHVoice?.toPcm16k) return { note: `${file.name} is a recording: the app can turn it into text, the browser version can't.` };
    if (file.size > MAX_BYTES) return { note: `${file.name} is bigger than 200 MB, so it wasn't read.` };
    let info = null;
    try { info = await call("voice_info"); } catch { info = null; }
    if (!info?.available) return { note: "Turning recordings into text isn't part of this version of New Horizon." };
    if (!info.installed) return { note: `To turn ${file.name} into text, New Horizon needs its speech model first: press the microphone button and pick Download it (once; then it works offline).` };
    let d;
    try { d = await decode(file); } catch { return { note: `${file.name} couldn't be opened as audio on this computer. Try saving it as .mp3 or .wav.` }; }
    const pieces = Math.max(1, Math.ceil(d.pcm.length / PIECE));
    const lines = [];
    for (let k = 0; k < pieces; k++) {
      progress?.(`Writing down ${file.name}: ${Math.round((k / pieces) * 100)}% of ${mins(d.seconds)}…`);
      const part = d.pcm.subarray(k * PIECE, Math.min(d.pcm.length, (k + 1) * PIECE));
      let t = "";
      try { t = String(await call("voice_transcribe", new Uint8Array(part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength))) || "").trim(); }
      catch (e) { return { note: `${file.name} couldn't be turned into text: ${e?.message || e}` }; }
      if (t) lines.push(`[${stamp((k * PIECE) / 16000)}] ${t}`);
    }
    progress?.("");
    if (!lines.length) return { note: `No speech was heard in ${file.name}.` };
    let text = `Transcript of ${file.name} (${mins(d.seconds)}, written down on this computer; it can have mistakes):\n\n${lines.join("\n\n")}`;
    let cut = false;
    if (text.length > room) { text = text.slice(0, Math.max(0, room)); cut = true; }
    return { file: { name: `Transcript: ${file.name}`, text }, cut };
  }

  window.NHTranscribe = { isAudio, read };
})();
