"use strict";
// 0.8: Focus sessions. Press Focus on a project's task (or Go anywhere → Start a focus session) and a timer runs
// in the sidebar: 25 minutes of work, then a 5-minute break. When it ends the app asks for attention, plays a
// soft sound and offers a break, another round or marking the task done. Each session is written in the
// project's activity, and today's total shows under the timer. The timer lives in localStorage ("nh-focus"),
// so it keeps running through a restart.
(() => {
  const KEY = "nh-focus", LOG = "nh-focus-log";
  const el = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
  const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && typeof v.end === "number" ? v : null; } catch { return null; } };
  const write = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* full */ } };
  const today = (d = new Date()) => { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  function minutesToday() {
    try { const l = JSON.parse(localStorage.getItem(LOG) || "{}"); return Number(l[today()]) || 0; } catch { return 0; }
  }
  function addMinutes(n, when = Date.now()) {
    try {
      const l = JSON.parse(localStorage.getItem(LOG) || "{}");
      const k = today(new Date(when));
      l[k] = (Number(l[k]) || 0) + n;
      // keep the last 60 days
      for (const d of Object.keys(l).sort().slice(0, -60)) delete l[d];
      localStorage.setItem(LOG, JSON.stringify(l));
    } catch { /* full */ }
  }
  const projectOfId = (id) => (id && typeof projects !== "undefined" ? projects.find((p) => p.id === id) : null);
  const taskOf = (s) => projectOfId(s?.project)?.tasks?.find((t) => t.id === s.task) || null;

  let box = null, tick = null;
  let watching = null; // the session this window was counting down: only its end sounds (not one that ended while closed)
  function ensureBox() {
    if (box?.isConnected) return box;
    const links = document.querySelector(".sidebar .side-links");
    if (!links) return null;
    box = el("section", "focus-box");
    box.setAttribute("aria-label", "Focus session");
    links.before(box);
    return box;
  }
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

  /** Start working (or a break) for `minutes`; `on` is {project, task} or nothing. */
  function start(minutes = 25, on = {}, kind = "focus") {
    // A session still running is counted up to now, not dropped.
    const was = read();
    if (was && was.kind === "focus" && !was.finished && was.end > Date.now()) {
      const done = Math.floor((Date.now() - was.start) / 60000);
      if (done >= 1) record(was, done, Date.now());
    }
    const m = Math.max(1, Math.min(180, Math.round(Number(minutes) || 25)));
    const t = on.task ? taskOf({ project: on.project, task: on.task }) : null;
    const s = { kind, start: Date.now(), end: Date.now() + m * 60000, minutes: m, project: on.project || null, task: t ? t.id : null, label: t ? t.text : on.label || "" };
    write(s);
    draw();
  }
  function stop(early = true) {
    const s = read();
    if (s && s.kind === "focus" && early && !s.finished) {
      const done = Math.floor((Math.min(Date.now(), s.end) - s.start) / 60000);
      if (done >= 1) record(s, done, Date.now());
    }
    write(null);
    draw();
  }
  function record(s, minutes, when) {
    addMinutes(minutes, when);
    const p = projectOfId(s.project);
    if (p) {
      p.activity = [{ ts: when, text: `Focused ${minutes} min${s.label ? `: ${s.label.slice(0, 60)}` : ""}` }, ...(p.activity || [])].slice(0, 100);
      if (typeof saveProjects === "function") saveProjects();
    }
  }
  function chime() {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return;
      const ctx = new A();
      for (const [i, f] of [[0, 660], [1, 880]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f;
        o.type = "sine";
        const t0 = ctx.currentTime + i * 0.25;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
        o.connect(g).connect(ctx.destination);
        o.start(t0);
        o.stop(t0 + 0.65);
      }
      setTimeout(() => ctx.close?.(), 1500);
    } catch { /* no sound here */ }
  }

  /** The time is up: record it once, sound once (not when it ended while the app was closed). */
  const ME = Math.random().toString(36).slice(2);
  function finish(s, live) {
    // Once, by one window: another window of the app may be finishing the same session this moment.
    const now = read();
    if (!now || now.start !== s.start || now.finished) { s.finished = true; return; }
    s.finished = ME;
    write(s);
    if (read()?.finished !== ME) return;
    if (s.kind === "focus") record(s, s.minutes, s.end);
    if (live) {
      chime();
      window.NHAttend?.done();
      if (typeof setToast === "function") setToast(s.kind === "focus" ? "Focus session done. Time for a break." : "Break's over.", 6000);
    }
  }

  function draw() {
    const s = read();
    const b = ensureBox();
    clearInterval(tick);
    tick = null;
    if (!b) return;
    if (!s) { b.hidden = true; b.replaceChildren(); return; }
    b.hidden = false;
    const left = s.end - Date.now();
    // A session that ended while the app was closed waits for the projects to load (its line goes in one).
    if (left <= 0 && !s.finished && typeof projectStore !== "undefined" && projectStore === "loading") { setTimeout(draw, 300); return; }
    if (left <= 0) {
      finish(s, watching === s.start);
      watching = null;
      b.replaceChildren();
      const t = taskOf(s);
      b.append(el("p", "focus-title", s.kind === "focus" ? `Done: ${s.minutes} minutes${s.label ? ` on ${s.label}` : ""}` : "Break's over"));
      const row = el("div", "focus-row");
      const btn = (label, cls, fn) => { const x = el("button", cls, label); x.type = "button"; x.onclick = fn; row.append(x); return x; };
      const on = { project: s.project, task: s.task, label: s.label };
      if (s.kind === "focus") {
        btn("Break 5 min", "btn-primary small", () => start(5, on, "break"));
        btn(`Another ${s.minutes}`, "btn-outline small", () => start(s.minutes, on));
        if (t && !t.done) btn("Mark done", "btn-outline small", () => {
          t.done = true;
          const p = projectOfId(s.project);
          if (p) { p.activity = [{ ts: Date.now(), text: `Done: ${t.text}` }, ...(p.activity || [])].slice(0, 100); if (typeof saveProjects === "function") saveProjects(); }
          if (typeof NHShell === "object") NHShell.redraw?.();
          stop(false);
        });
      } else btn("Focus 25 min", "btn-primary small", () => start(25, on));
      btn("Close", "link-btn", () => stop(false));
      b.append(row);
      const tot = minutesToday();
      if (tot) b.append(el("p", "focus-sub", `${tot} minutes of focus today`));
      return;
    }
    // running
    watching = s.start;
    b.replaceChildren();
    const head = el("div", "focus-row");
    const time = el("span", "focus-time", mmss(left));
    time.setAttribute("role", "timer");
    head.append(el("span", "focus-kind", s.kind === "focus" ? "Focus" : "Break"), time);
    const plus = el("button", "link-btn", "+5"); plus.type = "button"; plus.title = "Five more minutes";
    plus.setAttribute("aria-label", "Five more minutes");
    plus.onclick = () => { const v = read(); if (v) { v.end += 300000; v.minutes += 5; write(v); draw(); } };
    const x = el("button", "link-btn", "Stop"); x.type = "button";
    x.onclick = () => stop(true);
    head.append(plus, x);
    b.append(head);
    if (s.label) b.append(el("p", "focus-sub", s.label));
    // Once a second while the window shows; the end is checked again when it comes back (below).
    tick = setInterval(() => {
      const v = read();
      if (!v || v.start !== s.start) { draw(); return; }
      const l = v.end - Date.now();
      if (l <= 0) { draw(); return; }
      time.textContent = mmss(l);
    }, 1000);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) draw(); });
  // Another window of the app (or a test) changed it.
  window.addEventListener("storage", (e) => { if (e.key === KEY) draw(); });

  /** For a task's button: a small menu of lengths. */
  function menu(anchor, on) {
    const items = [25, 45, 15].map((m) => ({ name: `${m} minutes`, sub: m === 25 ? "Then a 5-minute break" : "", run: () => start(m, on) }));
    if (typeof NHShell === "object" && NHShell.popMenu) NHShell.popMenu(anchor, items, "Focus for");
    else start(25, on);
  }

  window.NHFocus = { start, stop, menu, minutesToday, get now() { return read(); } };
  setTimeout(draw, 0);
})();
