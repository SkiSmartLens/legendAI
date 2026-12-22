// 0.8: record a lecture or a meeting. Go anywhere → "Record a lecture or meeting" (or the + menu) records the
// microphone for up to 3 hours and writes it down as it goes, in pieces of a little under 3 minutes, with the
// offline speech model (voice.rs); the sound itself isn't kept. Stop, and the transcript can be attached to a
// message, opened in the canvas or saved as a text file. Nothing leaves the computer. In the app only.
(() => {
  "use strict";
  const call = window.__TAURI__?.core?.invoke;
  if (!call || window.NH_WEB) return;
  const MAX_SECONDS = 3 * 60 * 60;
  let PIECE_SECONDS = 170;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const stamp = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = Math.floor(s % 60); return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`; };

  let rec = null; // {stream, ctx, src, proc, chunks, samples, rate, started, pieceAt, lines, queue, timer, failed, missed}
  let bar = null;
  let starting = false; // the microphone is being opened (a second start waits)
  // What was written down so far, kept on this computer as it goes, so closing the app (or a crash) doesn't
  // lose an hour's transcript: offered again at the next start until it is used or thrown away.
  const KEEP = "nh-recording";
  const keep = (v) => { try { if (v) localStorage.setItem(KEEP, JSON.stringify(v)); else localStorage.removeItem(KEEP); } catch { /* full */ } };
  const kept = () => { try { const v = JSON.parse(localStorage.getItem(KEEP) || "null"); return v && Array.isArray(v.lines) && v.lines.length ? v : null; } catch { return null; } };

  function showBar(text, buttons, live) {
    if (!bar) {
      bar = el("div", "voice-line rec-bar");
      bar.setAttribute("role", "status");
      const att = document.getElementById("attachment");
      att?.parentElement?.insertBefore(bar, att.nextSibling);
    }
    bar.innerHTML = "";
    bar.hidden = !text;
    bar.classList.toggle("live", !!live);
    if (!text) return;
    if (live) bar.append(el("span", "rec-dot"));
    bar.append(el("span", "voice-text", text));
    for (const [label, fn] of buttons || []) { const b = el("button", "link-btn", label); b.type = "button"; b.onclick = fn; bar.append(b); }
  }
  const words = () => rec.lines.map((l) => l.text).join(" ").split(/\s+/).filter(Boolean).length;

  /** Writes down the sound recorded since the last piece (in the background, one piece at a time). Pieces
   *  are cut by the amount of sound, not the clock, so a window in the background (slow timers) still cuts
   *  them in time. A piece that fails is tried once more at the end, and marked in the transcript if it
   *  still can't be written down. */
  function cutPiece() {
    const chunks = rec.chunks;
    rec.chunks = [];
    const at = rec.pieceAt;
    rec.pieceAt = rec.samples / rec.rate;
    if (!chunks.length) return;
    const pcm = window.NHVoice.toPcm16k(chunks, rec.rate);
    const r = rec;
    r.queue = r.queue.then(() => writeDown(r, pcm, at, false));
  }
  async function writeDown(r, pcm, at, again) {
    try {
      const t = String(await call("voice_transcribe", new Uint8Array(pcm.buffer)) || "").trim();
      if (t) { r.lines.push({ at, text: `[${stamp(at)}] ${t}` }); r.lines.sort((a, b) => a.at - b.at); }
    } catch (e) {
      r.failed = String(e?.message || e);
      if (!again) r.retry.push({ pcm, at });
      else { r.missed++; r.lines.push({ at, text: `[${stamp(at)}] (this part couldn't be written down)` }); r.lines.sort((a, b) => a.at - b.at); }
    }
    if (!r.cancelled) keep({ started: r.started, lines: r.lines.map((l) => l.text), done: false });
  }

  function tick() {
    if (!rec) return;
    const s = (Date.now() - rec.started) / 1000;
    if (s >= MAX_SECONDS || rec.samples / rec.rate >= MAX_SECONDS) { stop(); return; }
    const n = words();
    showBar(`Recording ${stamp(s)}${n ? ` · ${n.toLocaleString()} words written down so far` : ""}${rec.failed ? ` · a piece couldn't be written down: ${rec.failed}` : ""}`, [["Stop", stop], ["Cancel", cancel]], true);
  }

  let stopping = null; // the recording whose last pieces are being written down
  async function start() {
    if (stopping) { setToast("Wait a moment: the last recording is still being written down.", 5000); return; }
    if (rec || starting) return;
    starting = true;
    try { await open(); } finally { starting = false; }
  }
  async function open() {
    if (kept() && !confirm("The transcript of your last recording is still here (see the bar under the message box). Start a new recording and throw it away?")) return;
    let info = null;
    try { info = await call("voice_info"); } catch { info = null; }
    if (!info?.available) { setToast("Recording to text isn't part of this version of New Horizon.", 6000); return; }
    if (!info.installed) { setToast("Recording to text needs the speech model first: press the microphone under the message box and pick Download it (once; then it works offline).", 9000); return; }
    if (!navigator.mediaDevices?.getUserMedia) { setToast("This window doesn't allow the microphone.", 6000); return; }
    if (window.NHVoice?.talking) window.NHVoice.endTalk();
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) {
      const n = e?.name || "";
      setToast(n === "NotAllowedError" || n === "SecurityError" ? "New Horizon isn't allowed to use the microphone. Allow it in your computer's privacy settings, then try again." : "The microphone couldn't start. Check that one is plugged in and no other app is using it.", 8000);
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    keep(null);
    rec = { stream, ctx, src, proc, chunks: [], samples: 0, rate: ctx.sampleRate, started: Date.now(), pieceAt: 0, lines: [], queue: Promise.resolve(), failed: "", retry: [], missed: 0 };
    proc.onaudioprocess = (e) => {
      if (rec?.proc !== proc) return;
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      rec.chunks.push(d);
      rec.samples += d.length;
      if (rec.samples / rec.rate - rec.pieceAt >= PIECE_SECONDS) cutPiece();
    };
    src.connect(proc);
    proc.connect(ctx.destination);
    rec.timer = setInterval(tick, 1000);
    tick();
  }

  function release(r) {
    clearInterval(r.timer);
    try { r.src.disconnect(); r.proc.disconnect(); } catch { /* gone */ }
    r.stream.getTracks().forEach((t) => t.stop());
    r.ctx.close().catch(() => {});
  }
  function cancel() {
    if (!rec) return;
    if (rec.lines.length && !confirm("Stop and throw away what was written down?")) return;
    const r = rec;
    rec = null;
    r.cancelled = true; // a piece still being written down doesn't save it again
    release(r);
    keep(null);
    showBar("");
  }

  async function stop() {
    if (!rec) return;
    cutPiece(); // the last part
    const r = rec;
    rec = null;
    release(r);
    const secs = r.samples / r.rate || (Date.now() - r.started) / 1000;
    stopping = r;
    showBar("Writing down the last part…", [["Cancel", () => {
      if (r.lines.length && !confirm("Stop and throw away what was written down?")) return;
      r.cancelled = true; stopping = null; keep(null); showBar("");
    }]], false);
    try {
      await r.queue;
      // The pieces that failed get one more try now that nothing else is waiting.
      for (const x of r.retry.splice(0)) { if (r.cancelled) break; await writeDown(r, x.pcm, x.at, true); }
    } finally { if (stopping === r) stopping = null; }
    if (r.cancelled) return;
    if (!r.lines.length || r.lines.every((l) => / \(this part couldn't be written down\)$/.test(l.text))) {
      keep(null);
      showBar(r.failed ? `The recording couldn't be written down: ${r.failed}` : "No speech was heard in the recording.", [["Close", () => showBar("")]]);
      return;
    }
    finish(r.lines.map((l) => l.text), secs, new Date(r.started), r.missed);
  }
  /** The result bar for a transcript (just recorded, or kept from before the app closed). */
  function finish(lines, secs, when, missed = 0) {
    const day = when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const name = `Recording ${day}`;
    const text = `Transcript of a ${secs ? stamp(secs) + " " : ""}recording (${day}, written down on this computer; it can have mistakes):\n\n${lines.join("\n\n")}`;
    last = { name, text };
    keep({ started: when.getTime(), secs, lines, done: true });
    const n = lines.join(" ").split(/\s+/).length;
    const gaps = missed ? ` ${missed === 1 ? "One part" : `${missed} parts`} couldn't be written down (marked in the transcript).` : "";
    showBar(`Written down: ${n.toLocaleString()} words${secs ? ` from ${stamp(secs)}` : ""}.${gaps}`, [
      ["Make notes", () => { if (attach()) { els.prompt.value = "Make clear notes from this recording: the main ideas in order, the key terms with short definitions, and 5 questions to check myself."; els.prompt.dispatchEvent(new Event("input")); els.prompt.focus(); } }],
      ["Attach to my message", () => attach()],
      ["Open in the canvas", () => { if (typeof openCanvas === "function") { if (typeof NHShell === "object") NHShell.go("chat"); openCanvas({ text, code: false }); used(); } }],
      ["Save as text", () => saveText(typeof fileNameFor === "function" ? fileNameFor(`${name} transcript`, "txt") : "Transcript.txt", text).then(used, (e) => setToast(String(e?.message || e), 6000))],
      ["Throw away", () => { if (confirm("Throw away this transcript? Attached or saved copies stay.")) { keep(null); last = null; showBar(""); } }],
      ["Close", () => showBar("")],
    ]);
  }
  let last = null;
  /** The transcript was used (attached, saved, opened): it isn't offered again after a restart. */
  function used() { keep(null); }
  // A transcript from before the app last closed (or crashed): offered again.
  setTimeout(() => {
    const k = kept();
    if (!k || rec) return;
    finish(k.lines, k.done ? k.secs || 0 : 0, new Date(k.started || Date.now()));
    if (!k.done && bar) bar.querySelector(".voice-text").textContent = `New Horizon closed during a recording. What was written down is kept: ${k.lines.length} part${k.lines.length > 1 ? "s" : ""}.`;
  }, 1500);
  /** Attaches the transcript to the next message; false when it couldn't. */
  function attach() {
    if (!last) return false;
    if (typeof mode !== "undefined" && mode === "work") { setToast("Switch to Chat to attach the transcript.", 5000); return false; }
    if (attachments.length >= MAX_FILES) { setToast(`A message can have up to ${MAX_FILES} files: remove one first.`, 6000); return false; }
    const room = roomLeft();
    if (room <= 0) { setToast("There's no room left in this message: send it first, or remove an attachment.", 6000); return false; }
    attachments.push({ name: `Transcript: ${last.name}`, text: last.text.slice(0, room) });
    renderAttachments(last.text.length > room ? "The transcript is long, so only the first part is attached. Open it in the canvas or save it to keep all of it." : "");
    if (last.text.length <= room) used(); // all of it went with the message
    updateSend();
    els.prompt.focus();
    return true;
  }

  window.NHRecord = { start, stop, cancel, get recording() { return !!rec; }, get last() { return last; }, set pieceSeconds(v) { PIECE_SECONDS = v; } };
})();
