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

  let rec = null; // {stream, ctx, src, proc, chunks, rate, started, pieceAt, lines, queue, timer, failed}
  let bar = null;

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
  const words = () => rec.lines.join(" ").split(/\s+/).filter(Boolean).length;

  /** Writes down the sound recorded since the last piece (in the background, one piece at a time). */
  function cutPiece() {
    const chunks = rec.chunks;
    rec.chunks = [];
    const at = rec.pieceAt;
    rec.pieceAt = (Date.now() - rec.started) / 1000;
    if (!chunks.length) return;
    const pcm = window.NHVoice.toPcm16k(chunks, rec.rate);
    const r = rec;
    r.queue = r.queue.then(async () => {
      try {
        const t = String(await call("voice_transcribe", new Uint8Array(pcm.buffer)) || "").trim();
        if (t) r.lines.push(`[${stamp(at)}] ${t}`);
      } catch (e) { r.failed = String(e?.message || e); }
    });
  }

  function tick() {
    if (!rec) return;
    const s = (Date.now() - rec.started) / 1000;
    if (s - rec.pieceAt >= PIECE_SECONDS) cutPiece();
    if (s >= MAX_SECONDS) { stop(); return; }
    const n = words();
    showBar(`Recording ${stamp(s)}${n ? ` · ${n.toLocaleString()} words written down so far` : ""}${rec.failed ? ` · a piece couldn't be written down: ${rec.failed}` : ""}`, [["Stop", stop], ["Cancel", cancel]], true);
  }

  async function start() {
    if (rec) return;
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
    rec = { stream, ctx, src, proc, chunks: [], rate: ctx.sampleRate, started: Date.now(), pieceAt: 0, lines: [], queue: Promise.resolve(), failed: "" };
    proc.onaudioprocess = (e) => { if (rec?.proc === proc) rec.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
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
    release(r);
    showBar("");
  }

  async function stop() {
    if (!rec) return;
    cutPiece(); // the last part
    const r = rec;
    rec = null;
    release(r);
    const secs = (Date.now() - r.started) / 1000;
    showBar("Writing down the last part…", [], false);
    await r.queue;
    if (!r.lines.length) { showBar(r.failed ? `The recording couldn't be written down: ${r.failed}` : "No speech was heard in the recording.", [["Close", () => showBar("")]]); return; }
    const day = new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const name = `Recording ${day}`;
    const text = `Transcript of a ${stamp(secs)} recording (${day}, written down on this computer; it can have mistakes):\n\n${r.lines.join("\n\n")}`;
    last = { name, text };
    const n = r.lines.join(" ").split(/\s+/).length;
    showBar(`Written down: ${n.toLocaleString()} words from ${stamp(secs)}.`, [
      ["Make notes", () => { if (attach()) { els.prompt.value = "Make clear notes from this recording: the main ideas in order, the key terms with short definitions, and 5 questions to check myself."; els.prompt.dispatchEvent(new Event("input")); els.prompt.focus(); } }],
      ["Attach to my message", () => attach()],
      ["Open in the canvas", () => { if (typeof openCanvas === "function") { if (typeof NHShell === "object") NHShell.go("chat"); openCanvas({ text, code: false }); } }],
      ["Save as text", () => saveText(typeof fileNameFor === "function" ? fileNameFor(`${name} transcript`, "txt") : "Transcript.txt", text).catch((e) => setToast(String(e?.message || e), 6000))],
      ["Close", () => showBar("")],
    ]);
  }
  let last = null;
  /** Attaches the transcript to the next message; false when it couldn't. */
  function attach() {
    if (!last) return false;
    if (typeof mode !== "undefined" && mode === "work") { setToast("Switch to Chat to attach the transcript.", 5000); return false; }
    if (attachments.length >= MAX_FILES) { setToast(`A message can have up to ${MAX_FILES} files: remove one first.`, 6000); return false; }
    const room = roomLeft();
    if (room <= 0) { setToast("There's no room left in this message: send it first, or remove an attachment.", 6000); return false; }
    attachments.push({ name: `Transcript: ${last.name}`, text: last.text.slice(0, room) });
    renderAttachments(last.text.length > room ? "The transcript is long, so only the first part is attached. Open it in the canvas or save it to keep all of it." : "");
    updateSend();
    els.prompt.focus();
    return true;
  }

  window.NHRecord = { start, stop, cancel, get recording() { return !!rec; }, set pieceSeconds(v) { PIECE_SECONDS = v; } };
})();
