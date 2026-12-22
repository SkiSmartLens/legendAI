// New Horizon: talk and listen, offline.
// - Listen: a small microphone button in the message box. The page records the microphone,
//   turns it into 16 kHz mono 16-bit sound and the app turns that into text with whisper.cpp
//   (src-tauri/src/voice.rs). The speech model (148 MB) downloads the first time, with a progress line.
//   Only in the app: a normal browser (Use in browser) has no speech engine, so the button stays hidden.
// - Read aloud: an item in each answer's action row, using the computer's own voices
//   (speechSynthesis, offline). Hidden when the computer has no voices.
// - Settings: a small "Voice" section (speech model download/delete, read-aloud voice).
// - 0.8 Talk mode (hands-free): listening stops by itself after a pause, what was said is sent, the answer is
//   read aloud, and it listens again. "Hands-free" in the listening line or Go anywhere starts it; the
//   microphone, Esc or "End talk mode" ends it. Nothing is recorded while an answer is written or read.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const listen = window.__TAURI__?.event?.listen;
  const $ = (id) => document.getElementById(id);
  const VOICE_KEY = "legend-ai-voice"; // the chosen read-aloud voice (its voiceURI), "" = computer's default
  const MAX_SECONDS = 120;
  const mb = (bytes) => Math.round(bytes / 1e6);

  // ---------------- read aloud ----------------
  const synth = window.speechSynthesis;
  let voices = [];
  let reading = null; // the answer text being read
  let readingBtn = null;

  function chosenVoice() {
    let uri = "";
    try { uri = localStorage.getItem(VOICE_KEY) || ""; } catch {}
    return voices.find((v) => v.voiceURI === uri) || null;
  }

  /** Answer text without Markdown marks, so the voice doesn't read out stars and hashes. */
  function speakable(text) {
    return String(text || "")
      .replace(/```[\s\S]*?(```|$)/g, " There is a code block here. ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "a link")
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
      .replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, "")
      .replace(/[*_~#|]+/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();
  }

  /** Short pieces (some voices stop after about 15 seconds of one long utterance). */
  function pieces(text) {
    const out = [];
    for (const para of text.split(/\n+/)) {
      const sentences = para.match(/[^.!?;:]+[.!?;:]*\s*/g) || [];
      let cur = "";
      for (const s of sentences) {
        if ((cur + s).length > 220 && cur) { out.push(cur.trim()); cur = ""; }
        if (s.length > 220) { for (let i = 0; i < s.length; i += 220) out.push(s.slice(i, i + 220)); continue; }
        cur += s;
      }
      if (cur.trim()) out.push(cur.trim());
    }
    return out.filter((p) => /[\p{L}\p{N}]/u.test(p));
  }

  function stopReading() {
    synth?.cancel();
    reading = null;
    if (readingBtn) readingBtn.textContent = "Read aloud";
    readingBtn = null;
  }

  function readAloud(btn, bubble) {
    const text = bubble.dataset.raw || bubble.textContent;
    if (reading === text) { stopReading(); return; }
    stopReading();
    const parts = pieces(speakable(text));
    if (!parts.length) return;
    reading = text;
    readingBtn = btn;
    btn.textContent = "Stop reading";
    const voice = chosenVoice();
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      if (i === parts.length - 1) u.onend = () => { if (reading === text) stopReading(); };
      u.onerror = () => { if (reading === text) stopReading(); };
      synth.speak(u);
    });
  }

  /** Adds "Read aloud" to each answer's action row (rows are rebuilt by main.js, so this runs on changes). */
  function addReadButtons() {
    // Nothing to do while no answers are shown, or while one is being written on screen: the redraw
    // when it is finished changes the rows, and that runs this once (n-render).
    // Each answer row's own parts are looked at (not a search through every answer's words).
    const answers = [...($("messages")?.children || [])].filter((n) => n.classList.contains("msg") && n.classList.contains("ai"));
    if (!answers.length || answers.some((n) => n.classList.contains("live"))) return;
    const show = !!synth && voices.length > 0;
    for (const msg of answers) {
      const col = msg.lastElementChild?.classList.contains("bot-col") ? msg.lastElementChild : null;
      const kids = col ? [...col.children] : [];
      const row = kids.find((n) => n.classList.contains("msg-actions"));
      if (!row) continue;
      let btn = row.querySelector(".read-aloud");
      if (!show) { btn?.remove(); continue; }
      const bubble = kids.find((n) => n.classList.contains("bubble"));
      if (!bubble || bubble.classList.contains("error")) continue;
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "read-aloud";
        btn.onclick = () => readAloud(btn, bubble);
        const copy = row.querySelector("button");
        if (copy) copy.after(btn); else row.appendChild(btn);
      }
      const text = bubble.dataset.raw || bubble.textContent;
      const label = reading && reading === text ? "Stop reading" : "Read aloud";
      if (btn.textContent !== label) btn.textContent = label; // only real changes (this runs on DOM changes)
      if (reading === text) readingBtn = btn;
    }
  }

  let queued = false;
  const messages = $("messages");
  if (messages) {
    new MutationObserver((records) => {
      if (queued) return;
      // Words arriving in an answer add no answer rows: only look again when rows come or go (n-perf).
      // Nor its own new buttons (n-render: one look when an answer is finished, not two).
      if (records.every((r) => r.target.closest?.(".bubble, .think, .read-aloud") || (!r.removedNodes.length && [...r.addedNodes].every((n) => n.classList?.contains("read-aloud"))))) return;
      queued = true;
      Promise.resolve().then(() => { queued = false; addReadButtons(); });
    }).observe(messages, { childList: true, subtree: true });
  }

  function loadVoices() {
    voices = (synth?.getVoices?.() || []).slice();
    addReadButtons();
    renderVoicePick();
  }
  if (synth?.addEventListener) synth.addEventListener("voiceschanged", loadVoices);
  else if (synth) synth.onvoiceschanged = loadVoices;

  // ---------------- settings: Voice section ----------------
  const panel = document.querySelector("#settings-panel .panel");
  if (panel) {
    const sec = document.createElement("section");
    sec.className = "voice-settings";
    sec.innerHTML = `
      <h3 class="browser-h">Voice</h3>
      <div id="voice-listen-set" hidden>
        <p class="m-sub">Talk instead of typing: press the microphone in the message box and New Horizon writes down what you say. It works offline, on this computer.</p>
        <div class="row">
          <span id="voice-model-text" class="m-sub">Speech model</span>
          <span class="grow"></span>
          <button id="voice-get" type="button" class="btn-outline small">Download</button>
          <button id="voice-del" type="button" class="btn-outline small danger" hidden>Delete</button>
        </div>
      </div>
      <label class="field-label voice-pick-label" for="voice-pick">Read aloud voice</label>
      <select id="voice-pick" class="text-input"></select>
      <p id="voice-tts-note" class="m-sub">Answers are read with the voices built into your computer.</p>`;
    panel.appendChild(sec);
    $("voice-pick").addEventListener("change", (e) => {
      try { localStorage.setItem(VOICE_KEY, e.target.value); } catch {}
      stopReading();
    });
    $("voice-get").onclick = () => getModel();
    $("voice-del").onclick = async () => {
      if (!confirm("Delete the speech model? You can download it again any time.")) return;
      try { await invoke("voice_delete"); } catch (e) { setLine(String(e)); }
      refreshInfo();
    };
    $("open-settings")?.addEventListener("click", () => { loadVoices(); refreshInfo(); });
  }

  function renderVoicePick() {
    const pick = $("voice-pick");
    if (!pick) return;
    const none = !synth || !voices.length;
    pick.hidden = none;
    document.querySelector(".voice-pick-label").hidden = none;
    $("voice-tts-note").textContent = none
      ? "Read aloud needs voices built into your computer, and none were found here."
      : "Answers are read with the voices built into your computer. Use Read aloud under any answer.";
    if (none) return;
    let saved = "";
    try { saved = localStorage.getItem(VOICE_KEY) || ""; } catch {}
    pick.innerHTML = "";
    pick.appendChild(new Option("Computer's default voice", ""));
    for (const v of voices) pick.appendChild(new Option(`${v.name} (${v.lang})`, v.voiceURI));
    pick.value = voices.some((v) => v.voiceURI === saved) ? saved : "";
  }

  // ---------------- listen: microphone → text ----------------
  let info = null; // from voice_info: {available, installed, downloading, received, size}
  let state = "idle"; // idle | starting | recording | working
  let rec = null; // {stream, ctx, src, proc, chunks, rate, timer, started}

  let mic = null;
  let line = null;
  let talk = false; // talk mode on
  const SPEECH = 0.02, PAUSE_MS = 1300, WAIT_MS = 15000; // loudness that counts as speech; pause that ends a turn; silence that ends talk mode
  if (invoke && !window.NH_WEB) {
    const bar = document.querySelector("#composer .box-bar");
    mic = document.createElement("button");
    mic.type = "button";
    mic.id = "mic-btn";
    mic.className = "icon-btn mic-btn";
    mic.hidden = true;
    mic.title = "Talk instead of typing";
    mic.setAttribute("aria-label", "Talk instead of typing");
    mic.setAttribute("aria-pressed", "false");
    mic.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    bar?.insertBefore(mic, bar.querySelector(".grow"));
    mic.onclick = () => {
      if (talk && state !== "recording") { endTalk(); return; } // while it thinks or reads: the microphone ends talk mode
      if (state === "recording") stopRecording(); else if (state === "idle") startListening();
    };

    line = document.createElement("div");
    line.id = "voice-line";
    line.className = "voice-line";
    line.hidden = true;
    line.setAttribute("role", "status");
    const att = $("attachment");
    att?.parentElement?.insertBefore(line, att.nextSibling);
    refreshInfo();
    listen?.("voice-progress", (e) => onProgress(e.payload));
  }

  /** The line under the attachments: a message and up to two buttons. */
  function setLine(text, buttons = [], live = false) {
    if (!line) return;
    line.innerHTML = "";
    line.hidden = !text;
    line.classList.toggle("live", live);
    if (!text) return;
    if (live) line.appendChild(Object.assign(document.createElement("span"), { className: "rec-dot" }));
    line.appendChild(Object.assign(document.createElement("span"), { className: "voice-text", textContent: text }));
    for (const [label, fn] of buttons) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "link-btn";
      b.textContent = label;
      b.onclick = fn;
      line.appendChild(b);
    }
  }

  async function refreshInfo() {
    if (!invoke) return renderSettings();
    try { info = await invoke("voice_info"); } catch { info = null; }
    if (mic) mic.hidden = !info?.available;
    renderSettings();
  }

  function renderSettings() {
    const set = $("voice-listen-set");
    if (!set) return;
    set.hidden = !info?.available;
    if (!info?.available) return;
    const size = `${mb(info.size)} MB`;
    $("voice-model-text").textContent = info.downloading
      ? `Speech model: downloading, ${Math.floor((100 * info.received) / info.size)}%`
      : info.installed
        ? `Speech model: ready (${size}, English)`
        : `Speech model: not downloaded yet (${size}, English)`;
    $("voice-get").hidden = info.installed;
    $("voice-get").disabled = info.downloading;
    $("voice-get").textContent = info.received > 0 && !info.downloading ? "Resume download" : "Download";
    $("voice-del").hidden = !info.installed;
  }

  async function getModel() {
    if (!invoke) return;
    info = { ...(info || {}), downloading: true };
    renderSettings();
    setLine(`Getting the speech model (one time, ${mb(info.size || 148e6)} MB)…`);
    try { await invoke("voice_download"); } catch {} // the outcome arrives as a voice-progress event
    refreshInfo();
  }

  function onProgress(p) {
    if (info) { info.received = p.received; info.downloading = p.stage === "downloading" || p.stage === "checking"; }
    if (p.stage === "downloading") {
      setLine(`Getting the speech model: ${Math.floor((100 * p.received) / p.total)}% (${mb(p.received)} of ${mb(p.total)} MB)`, [["Stop", () => invoke("voice_cancel")]]);
    } else if (p.stage === "checking") {
      setLine("Checking the speech model…");
    } else if (p.stage === "done") {
      if (info) info.installed = true;
      setLine("The speech model is ready. Press the microphone and start talking.");
      setTimeout(() => { if (state === "idle" && line?.textContent.startsWith("The speech model is ready")) setLine(""); }, 5000);
    } else if (p.stage === "error") {
      setLine(p.message === "Download stopped" ? "Download stopped. You can resume it any time." : `The speech model didn't download: ${p.message}`, [["Try again", getModel], ["Close", () => setLine("")]]);
    }
    renderSettings();
  }

  /** Starts recording; false when it couldn't (the line says why). */
  async function startListening() {
    if (!info) await refreshInfo();
    if (!info?.available) return false;
    if (!info.installed) {
      if (info.downloading) return false;
      setLine(`To understand speech, New Horizon needs its speech model (${mb(info.size)} MB, downloaded once, then it works offline).`,
        [["Download it", getModel], ["Not now", () => setLine("")]]);
      return false;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setLine("This computer's window doesn't allow the microphone, so talking isn't available here.", [["Close", () => setLine("")]]);
      return false;
    }
    if (state !== "idle") return false;
    stopReading();
    // "starting" until the microphone is open: a second press waits, and Esc or End talk mode cancels it.
    state = "starting";
    const gen = ++startGen;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (gen === startGen && state === "starting") state = "idle";
      const name = e?.name || "";
      const msg = name === "NotFoundError" || name === "OverconstrainedError"
        ? "No microphone was found. Plug one in and try again."
        : name === "NotAllowedError" || name === "SecurityError"
          ? "New Horizon isn't allowed to use the microphone. Allow it in your computer's privacy settings, then try again."
          : "The microphone couldn't start. Check that no other app is using it, then try again.";
      setLine(msg, [["Close", () => setLine("")]]);
      return false;
    }
    if (gen !== startGen || state !== "starting") { stream.getTracks().forEach((t) => t.stop()); return false; } // cancelled meanwhile
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    // Esc, Cancel or End talk mode while the audio was starting: the microphone is let go.
    if (gen !== startGen || state !== "starting") { stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); return false; }
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    proc.onaudioprocess = (e) => {
      if (rec?.proc !== proc) return; // a recording that ended
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(d);
      if (!talk) return;
      // Talk mode: a pause after speech ends the turn; a long silence before any speech ends talk mode.
      let sum = 0;
      for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const loud = Math.sqrt(sum / (d.length || 1)) > SPEECH;
      const now = Date.now();
      if (loud) { rec.spoke = true; rec.quietSince = 0; }
      else if (!rec.quietSince) rec.quietSince = now;
      if (rec.spoke && rec.quietSince && now - rec.quietSince >= PAUSE_MS) stopRecording();
      else if (!rec.spoke && now - rec.started >= WAIT_MS) { cancelRecording(); endTalk("Talk mode ended: I didn't hear anything."); }
    };
    src.connect(proc);
    proc.connect(ctx.destination); // needed for the processor to run; it outputs silence
    rec = { stream, ctx, src, proc, chunks, rate: ctx.sampleRate, started: Date.now(), chat: typeof current === "object" ? current : null };
    state = "recording";
    mic.classList.add("recording");
    mic.setAttribute("aria-pressed", "true");
    mic.title = "Stop and turn it into text";
    const tick = () => {
      if (!rec) return;
      const s = Math.floor((Date.now() - rec.started) / 1000);
      // Talk mode heard nothing for a long while (also when the audio never started flowing): it ends.
      if (talk && !rec.spoke && Date.now() - rec.started >= WAIT_MS + 2000) { cancelRecording(); endTalk("Talk mode ended: I didn't hear anything."); return; }
      if (talk) setLine("Talk mode: listening. Speak, then pause and it sends.", [["End talk mode", () => endTalk()]], true);
      else setLine(`Listening… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}. Press the microphone again when you're done.`, [["Cancel", cancelRecording], ["Hands-free", () => { talk = true; emptyTurns = 0; if (rec) { rec.spoke = true; rec.quietSince = 0; } tick(); }]], true);
      if (s >= MAX_SECONDS) stopRecording();
    };
    tick();
    rec.timer = setInterval(tick, 1000);
    return true;
  }

  function endCapture() {
    const r = rec;
    rec = null;
    if (!r) return null;
    clearInterval(r.timer);
    try { r.src.disconnect(); r.proc.disconnect(); } catch {}
    r.stream.getTracks().forEach((t) => t.stop());
    r.ctx.close().catch(() => {});
    mic.classList.remove("recording");
    mic.setAttribute("aria-pressed", "false");
    mic.title = "Talk instead of typing";
    return r;
  }

  function cancelRecording() {
    if (state === "starting") startGen++; // the microphone closes as soon as it opens
    endCapture();
    state = "idle";
    setLine("");
  }

  /** Joins the recorded pieces and resamples them to 16 kHz 16-bit mono (what whisper.cpp wants). */
  function toPcm16k(chunks, rate) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    const ratio = rate / 16000;
    const n = Math.floor(total / ratio);
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      // average the source samples that fall into this output sample (a simple low-pass)
      const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = a; j < b && j < total; j++) sum += all[j];
      const v = Math.max(-1, Math.min(1, sum / (b - a)));
      out[i] = v < 0 ? v * 32768 : v * 32767;
    }
    return out;
  }

  async function stopRecording() {
    const r = endCapture();
    if (!r) return;
    await turnToText(toPcm16k(r.chunks, r.rate), r.chat);
  }
  /** Writes down recorded speech and puts it in the message box of the chat it was said in. */
  async function turnToText(pcm, chat) {
    state = "working";
    mic.disabled = true;
    setLine("Turning what you said into text…");
    try {
      const text = (await invoke("voice_transcribe", new Uint8Array(pcm.buffer))).trim();
      const here = typeof current === "object" ? current : null;
      if (text && chat && here !== chat) {
        // Another chat was opened meanwhile: the words aren't put into it (or sent) without asking.
        if (talk) { talk = false; talkChat = null; }
        setLine(`You opened another chat, so this wasn't added: "${text.length > 140 ? text.slice(0, 140) + "…" : text}"`, [
          ["Add it here", () => { addToBox(text); setLine(""); }],
          ["Copy", () => { navigator.clipboard?.writeText(text).catch(() => {}); setLine(""); }],
          ["Close", () => setLine("")],
        ]);
        return;
      }
      if (!text) {
        if (talk) {
          // Nothing but noise: listen again, but not forever in a noisy room.
          if (++emptyTurns >= 3) { state = "idle"; mic.disabled = false; endTalk("Talk mode ended: I couldn't make out any words."); return; }
          // After the finally below has set the state back (a listen started in here was undone by it).
          setTimeout(() => listenAgain(), 0); return;
        }
        setLine("I didn't catch anything. Try again a little closer to the microphone.", [["Close", () => setLine("")]]);
      } else if (talk) {
        emptyTurns = 0;
        // Talk mode: send it as typed (a draft in the box goes with it).
        const p = $("prompt");
        p.value = (p.value.trim() ? p.value.trim() + " " : "") + text;
        p.dispatchEvent(new Event("input"));
        if ($("send")?.disabled) { setLine("Talk mode: New Horizon can't answer just now. Press Send when it's ready.", [["End talk mode", () => endTalk()]]); talk = false; }
        else {
          setLine("Talk mode: thinking…", [["End talk mode", () => endTalk()]]);
          talkChat = typeof current === "object" ? current : null;
          talkFrom = talkChat?.items?.length || 0; // the answer to read is one added after this
          $("composer").requestSubmit();
          // Taken by something other than sending (a / command): nothing will be answered to read out.
          setTimeout(() => { if (talk && talkChat && typeof busy !== "undefined" && !busy) endTalk("Talk mode ended: that wasn't sent as a question."); }, 400);
        }
      } else {
        addToBox(text);
        setLine("");
      }
    } catch (e) {
      if (talk) { talk = false; talkChat = null; } // talk mode can't go on without the words
      // The speech is kept for one more try (it is still in memory, nowhere else).
      setLine(`Couldn't turn that into text. ${String(e?.message || e || "")}`.trim(), [
        ["Try again", () => { if (state === "idle") turnToText(pcm, chat); }],
        ["Close", () => setLine("")],
      ]);
    } finally {
      state = "idle";
      mic.disabled = false;
    }
  }

  function addToBox(text) {
    const p = $("prompt");
    const before = p.value;
    p.value = before + (before && !/\s$/.test(before) ? " " : "") + text;
    p.dispatchEvent(new Event("input"));
    p.focus();
    p.setSelectionRange(p.value.length, p.value.length);
  }

  // Escape while listening cancels the recording (and ends talk mode).
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state === "starting") { e.preventDefault(); cancelRecording(); if (talk) endTalk(); }
    else if (e.key === "Escape" && state === "recording") { e.preventDefault(); cancelRecording(); if (talk) endTalk(); }
    else if (e.key === "Escape" && talk) { e.preventDefault(); endTalk(); }
  }, true);

  // ---------------- talk mode ----------------
  let talkChat = null; // the chat talk mode sent its words to; only that answer is read and listened after
  let talkFrom = 0; // how many items that chat had when the words were sent
  let emptyTurns = 0; // turns in a row with no words (noise): talk mode ends after 3
  let startGen = 0; // a start of the microphone; a newer number cancels an older start
  function startTalk() {
    if (!mic || mic.hidden) { if (typeof setToast === "function") setToast("Talking needs the app's speech model: see Settings → Voice.", 6000); return; }
    talk = true;
    emptyTurns = 0;
    if (state === "idle") listenAgain();
  }
  /** Listens again in talk mode; when the microphone can't start, talk mode ends (the line keeps the reason). */
  async function listenAgain() {
    if (!talk || state !== "idle") return;
    if (!(await startListening()) && talk) { talk = false; talkChat = null; }
  }
  function endTalk(note) {
    talk = false;
    talkChat = null;
    emptyTurns = 0;
    if (state === "recording" || state === "starting") cancelRecording();
    stopReading();
    setLine(note || "");
    if (note) setTimeout(() => { if (!talk && line?.textContent === note) setLine(""); }, 6000);
  }
  /** Reads text aloud and calls done() when it ends (at once when there's no voice). */
  function speakThen(text, done) {
    const parts = synth && voices.length ? pieces(speakable(text)) : [];
    if (!parts.length) { done(); return; }
    stopReading();
    reading = text;
    const voice = chosenVoice();
    let left = parts.length;
    for (const p of parts) {
      const u = new SpeechSynthesisUtterance(p);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.onend = u.onerror = () => {
        if (--left) return;
        if (reading === text) { reading = null; done(); return; }
        // Another reading took its place (Read aloud on another answer, a new voice): talk mode waits for a press.
        if (talk && state === "idle") setLine("Talk mode is paused.", [["Listen", () => listenAgain()], ["End talk mode", () => endTalk()]]);
      };
      synth.speak(u);
    }
  }
  // After an answer in talk mode: read it, then listen again.
  document.addEventListener("nh:answered", (e) => {
    if (!talk || !talkChat || e.detail?.chat !== talkChat) return; // another chat's answer, or one talk mode didn't ask for
    talkChat = null;
    if (e.detail?.failed || e.detail.chat !== (typeof current === "object" ? current : null)) { endTalk("Talk mode ended: the answer didn't come through."); return; }
    // This question's own answer: one added after it was sent, not an error, not a stop note.
    const last = (current.items || []).slice(talkFrom).reverse().find((it) => it.role === "assistant");
    const text = typeof last?.content === "string" && !last.failed && !/^\((stopped|no answer yet|Stopped by you[^)]*)\)$/.test(last.content.trim()) ? last.content : "";
    if (!text.trim()) { endTalk("Talk mode ended: there was no answer to read out."); return; }
    setLine("Talk mode: reading the answer…", [["Skip", () => { stopReading(); listenAgain(); }], ["End talk mode", () => endTalk()]]);
    speakThen(text, () => listenAgain());
  });

  loadVoices();
  renderSettings();
  window.NHVoice = { speakable, pieces, toPcm16k, addReadButtons, startTalk, endTalk, voice: chosenVoice, stop: stopReading, get talking() { return talk; } };
})();
