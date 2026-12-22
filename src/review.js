// 0.8: flashcards to review, spaced out over days. "Add to my review cards" under a flashcard set or a quiz
// (study.js) keeps its cards here; "Review flashcards" (Go anywhere, Knowledge) shows the cards that are due,
// one at a time: think of the answer, show it, then say how it went. Again brings the card back in this
// session; Hard sees it tomorrow; Good and Easy move it to a later box (1, 3, 7, 16, 35, then 90 days).
// Kept on this computer: the app's database (kv "cards"), in the browser version localStorage ("nh-cards").
(() => {
  "use strict";
  const KEY = "nh-cards";
  const MAX = 3000;
  const DAY = 86400000;
  const DAYS = [0, 1, 3, 7, 16, 35, 90]; // box -> days until it's due again
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const clean = (v) => (Array.isArray(v) ? v.filter((c) => c && typeof c.id === "string" && typeof c.front === "string" && typeof c.back === "string") : []);
  let cards = [];
  const kv = window.NHStore?.kv;
  let unread = !!kv; // the database's cards haven't been read yet: nothing is written over them until they are
  const merge = (v) => { const have = new Set(cards.map((c) => c.id)); cards = [...cards, ...clean(v).filter((c) => !have.has(c.id))].slice(0, MAX); unread = false; };
  const ready = kv
    ? kv.adopt("cards", KEY).then(merge).catch((e) => console.error("Review cards couldn't be read", e))
    : Promise.resolve((() => { try { cards = clean(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { cards = []; } })());
  async function store() {
    if (kv) {
      if (unread) { try { merge(await kv.get("cards")); } catch { return false; } } // read again before writing
      try { await kv.set("cards", cards.slice(0, MAX)); return true; } catch { return false; }
    }
    try { localStorage.setItem(KEY, JSON.stringify(cards.slice(0, MAX))); return true; } catch { return false; }
  }
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const normLines = (t) => String(t || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim(); // keeps line breaks
  const dueNow = (now = Date.now()) => cards.filter((c) => (c.due || 0) <= now);

  /** Adds [{front, back}] as a deck. Returns how many were new (cards already kept are left as they are). */
  async function add(items, deck, from = {}) {
    await ready;
    const have = new Set(cards.map((c) => norm(c.front).toLowerCase() + "\u0001" + norm(c.back).toLowerCase()));
    let n = 0;
    const added = new Set();
    const now = Date.now();
    for (const it of items || []) {
      const front = normLines(it.front).slice(0, 1000), back = normLines(it.back).slice(0, 2000);
      const k = norm(front).toLowerCase() + "\u0001" + norm(back).toLowerCase();
      if (!front || !back || have.has(k) || cards.length >= MAX) continue;
      have.add(k);
      const id = now.toString(36) + Math.random().toString(36).slice(2, 7);
      added.add(id);
      cards.push({ id, front, back, deck: norm(deck).slice(0, 120) || "Flashcards", chat: from.chat || undefined, private: from.private || undefined, box: 0, due: now, ts: now });
      n++;
    }
    // store() may merge saved cards in after these, so the new ones are taken back by id.
    if (n && !(await store())) { cards = cards.filter((c) => !added.has(c.id)); return -1; }
    return n;
  }
  /** How a card went: "again", "hard", "good" or "easy". */
  function grade(c, how, now = Date.now()) {
    c.seen = (c.seen || 0) + 1;
    c.last = now;
    if (how === "again") { c.box = 1; c.due = now + 10 * 60000; c.lapses = (c.lapses || 0) + 1; }
    else if (how === "hard") { c.box = Math.max(1, c.box || 0); c.due = now + DAY; }
    else {
      c.box = Math.min(DAYS.length - 1, Math.max(1, (c.box || 0) + (how === "easy" ? 2 : 1)));
      c.due = now + DAYS[c.box] * DAY;
    }
  }
  async function removeDeck(deck) { cards = cards.filter((c) => c.deck !== deck); await store(); }

  /** When the next cards are due, as words: "tomorrow (4 cards)". */
  function nextDue(now = Date.now()) {
    const later = cards.filter((c) => c.due > now).sort((a, b) => a.due - b.due);
    if (!later.length) return "";
    const first = later[0].due;
    const days = Math.round((new Date(first).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
    const sameDay = later.filter((c) => new Date(c.due).toDateString() === new Date(first).toDateString()).length;
    const when = days <= 0 ? `later today at ${new Date(first).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : days === 1 ? "tomorrow" : `in ${days} days`;
    return `${when} (${sameDay} card${sameDay === 1 ? "" : "s"})`;
  }

  // ---------- the review panel ----------
  let box = null, back = null, queue = [], shown = false, doneCount = 0, opener = null;
  function close() {
    if (!box) return;
    box.hidden = true;
    document.removeEventListener("keydown", onKey, true);
    document.dispatchEvent(new Event("nh:rendered")); // the start screen's count of due cards
    if (opener && document.contains(opener)) opener.focus();
  }
  function onKey(e) {
    if (!box || box.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target?.closest?.("input, textarea, select")) return;
    if (!queue.length) return;
    if (!shown && (e.key === " " || e.key === "Enter")) { e.preventDefault(); shown = true; draw(); return; }
    const how = shown && { 1: "again", 2: "hard", 3: "good", 4: "easy" }[e.key];
    if (how) { e.preventDefault(); answer(how); }
  }
  async function answer(how) {
    const c = queue.shift();
    if (!c) return;
    grade(c, how);
    window.NHWeek?.log("cards"); // Your week (week.js)
    if (how === "again") queue.push(c); else doneCount++;
    shown = false;
    store().then((ok) => { if (!ok && typeof setToast === "function") setToast("Your progress couldn't be kept just now.", 5000); });
    draw();
  }
  function draw() {
    const panel = box.querySelector(".review");
    panel.innerHTML = "";
    const head = el("div", "review-head");
    head.append(el("strong", "", "Review flashcards"));
    const x = el("button", "icon-btn review-close", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.onclick = close;
    head.append(el("span", "review-left", queue.length ? `${queue.length} to go` : ""), x);
    panel.appendChild(head);
    if (!cards.length) {
      panel.append(el("p", "review-empty", "No cards yet. Make flashcards (the + menu, then Flashcards), then pick Add to my review cards under them."));
      return;
    }
    if (!queue.length) {
      const nd = nextDue();
      panel.append(el("p", "review-empty", doneCount ? `Done for now: ${doneCount} card${doneCount === 1 ? "" : "s"} reviewed.` : "Nothing is due right now."));
      if (nd) panel.append(el("p", "review-sub", `Next cards: ${nd}.`));
      panel.append(decksView());
      return;
    }
    const c = queue[0];
    const card = el("div", "review-card");
    card.append(el("div", "review-deck", c.deck), el("div", "review-front", c.front));
    if (shown) card.append(el("hr", "review-line"), el("div", "review-back", c.back));
    panel.appendChild(card);
    const row = el("div", "review-btns");
    if (!shown) {
      const s = el("button", "btn", "Show answer"); s.type = "button"; s.onclick = () => { shown = true; draw(); };
      row.append(s);
      row.append(el("span", "review-key", "Space"));
    } else {
      const soon = (how) => { const t = { ...c }; grade(t, how); const d = Math.round((t.due - Date.now()) / DAY); return how === "again" ? "in 10 min" : d <= 1 ? "tomorrow" : `in ${d} days`; };
      [["again", "Again", 1], ["hard", "Hard", 2], ["good", "Good", 3], ["easy", "Easy", 4]].forEach(([how, label, k]) => {
        const b = el("button", "btn-outline review-grade " + how); b.type = "button";
        b.append(el("span", "", label), el("small", "", `${soon(how)} · ${k}`));
        b.onclick = () => answer(how);
        row.append(b);
      });
    }
    panel.appendChild(row);
    // After the answer shows, Good has the focus, so Enter or Space moves on (not Again).
    (row.querySelector(".review-grade.good") || row.querySelector("button") || x).focus();
  }
  function decksView() {
    const wrap = el("div", "review-decks");
    const decks = new Map();
    for (const c of cards) { const d = decks.get(c.deck) || { n: 0, due: 0 }; d.n++; if ((c.due || 0) <= Date.now()) d.due++; decks.set(c.deck, d); }
    wrap.append(el("div", "review-sub", `Your decks (${cards.length} card${cards.length === 1 ? "" : "s"})`));
    for (const [name, d] of [...decks].sort((a, b) => b[1].n - a[1].n)) {
      const r = el("div", "review-deck-row");
      r.append(el("span", "", `${name} · ${d.n} card${d.n === 1 ? "" : "s"}`));
      const rm = el("button", "link-btn", "Remove"); rm.type = "button";
      rm.onclick = async () => { if (!confirm(`Remove the ${d.n} card${d.n === 1 ? "" : "s"} of "${name}" from your review cards?`)) return; await removeDeck(name); draw(); };
      r.append(rm);
      wrap.append(r);
    }
    return wrap;
  }
  // The start screen's "Pick up where you left off" lists due cards once the database has answered.
  ready.then(() => { if (dueNow().length) document.dispatchEvent(new Event("nh:rendered")); });
  async function open() {
    await ready;
    opener = document.activeElement;
    if (!box) {
      box = el("div", "overlay review-overlay");
      const panel = el("div", "panel review");
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("aria-label", "Review flashcards");
      box.append(panel);
      box.addEventListener("mousedown", (e) => { if (e.target === box) close(); });
      document.body.append(box);
    }
    // Due cards, the ones most often missed first, then the oldest; at most 50 in one sitting.
    queue = dueNow().sort((a, b) => (b.lapses || 0) - (a.lapses || 0) || (a.due || 0) - (b.due || 0)).slice(0, 50);
    shown = false;
    doneCount = 0;
    box.hidden = false;
    document.addEventListener("keydown", onKey, true);
    draw();
  }

  window.NHReview = {
    add, open, grade, nextDue, ready,
    get cards() { return cards; },
    dueCount: () => dueNow().length,
    /** For backups: everything, or (weekly backups) without cards from private chats. */
    forBackup: (auto) => cards.filter((c) => {
      if (!auto) return true;
      if (c.private) return false;
      // As make({auto}) does for chats: not from a chat that is private now, or in a Local only project.
      const chat = c.chat && typeof chats !== "undefined" ? chats.find((x) => x.id === c.chat) : null;
      const proj = chat?.project && typeof projects !== "undefined" ? projects.find((p) => p.id === chat.project) : null;
      return !chat?.private && !proj?.localOnly;
    }).map((c) => ({ ...c })),
    /** From a backup: cards this computer doesn't have, with their progress. */
    async restore(list) {
      await ready;
      const have = new Set(cards.map((c) => c.id));
      const fresh = clean(list).filter((c) => !have.has(c.id)).slice(0, Math.max(0, MAX - cards.length));
      if (!fresh.length) return 0;
      cards.push(...fresh);
      return (await store()) ? fresh.length : 0;
    },
  };
})();
