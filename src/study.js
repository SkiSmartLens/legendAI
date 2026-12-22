// New Horizon: Study mode. From notes the person pastes, types or attaches, New Horizon makes a
// multiple-choice quiz (with the right answers and short explanations) or flashcards, shown as an
// interactive card in the chat: pick answers or flip cards, go back and forth, and see a score at the end.
// Small models make mistakes, so prompts stay short and quizzes small (5 questions by default, up to 15).
// The model is asked for strict JSON; the answer is repaired if it is a little off, and asked once more if not.

const STUDY_SIZES = [3, 5, 8, 10, 15];
const STUDY_KINDS = {
  quiz: { label: "Quiz me", menu: "Study: quiz me", sub: "Questions from your notes, with answers", what: "questions", one: "question" },
  cards: { label: "Flashcards", menu: "Make flashcards", sub: "Cards to flip, made from your notes", what: "flashcards", one: "flashcard" },
};
let studyCount = (() => { try { const n = Number(localStorage.getItem("legend-ai-study-count")); return STUDY_SIZES.includes(n) ? n : 5; } catch { return 5; } })();

function studyArm(kind) {
  nhArm({
    id: "study-" + kind,
    label: STUDY_KINDS[kind].label,
    placeholder: "Paste your notes or type a topic, or attach files, then send",
    canSendEmpty: () => attachments.length > 0,
    controls() {
      const sel = document.createElement("select");
      sel.className = "chip-select";
      sel.setAttribute("aria-label", "How many " + STUDY_KINDS[kind].what);
      for (const n of STUDY_SIZES) {
        const o = document.createElement("option");
        o.value = String(n);
        o.textContent = `${n} ${n === 1 ? STUDY_KINDS[kind].one : STUDY_KINDS[kind].what}`;
        if (n === studyCount) o.selected = true;
        sel.appendChild(o);
      }
      sel.onchange = () => {
        studyCount = Number(sel.value);
        try { localStorage.setItem("legend-ai-study-count", String(studyCount)); } catch { /* full */ }
      };
      return sel;
    },
    kind,
  });
}
nhMenuEntries.push(
  { id: "study-quiz", name: STUDY_KINDS.quiz.menu, sub: STUDY_KINDS.quiz.sub, run: () => studyArm("quiz") },
  { id: "study-cards", name: STUDY_KINDS.cards.menu, sub: STUDY_KINDS.cards.sub, run: () => studyArm("cards") },
);

// ---------------- asking the model ----------------
const STUDY_SCHEMA = {
  quiz: (n) => ({
    type: "object",
    properties: { questions: { type: "array", minItems: 1, maxItems: n, items: {
      type: "object",
      properties: { q: { type: "string" }, choices: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 }, answer: { type: "integer" }, why: { type: "string" } },
      required: ["q", "choices", "answer", "why"],
    } } },
    required: ["questions"],
  }),
  cards: (n) => ({
    type: "object",
    properties: { cards: { type: "array", minItems: 1, maxItems: n, items: {
      type: "object", properties: { front: { type: "string" }, back: { type: "string" } }, required: ["front", "back"],
    } } },
    required: ["cards"],
  }),
};
function studyPrompt(kind, n, notes, isTopic) {
  const from = isTopic ? `about this topic: ${notes}` : "from the notes below";
  const head = kind === "quiz"
    ? `Write a quiz with ${n} multiple-choice questions ${from}. Each question has 4 choices and exactly one right answer. ` +
      "Add a one-sentence explanation of the right answer. Reply with only JSON, like this:\n" +
      '{"questions":[{"q":"Question?","choices":["first","second","third","fourth"],"answer":0,"why":"Short explanation."}]}\n' +
      '"answer" is the number of the right choice: 0, 1, 2 or 3.'
    : `Write ${n} flashcards ${from}. The front has a short question or term, the back a short answer. Reply with only JSON, like this:\n` +
      '{"cards":[{"front":"Question or term","back":"Short answer"}]}';
  return isTopic ? head : `${head}\n\nNotes:\n${notes}`;
}
/** Room in tokens for the answer: about 110 per question, 60 per card. */
function studyMax(kind, n) { return (kind === "quiz" ? 110 : 60) * n + 120; }

// ---------------- reading the answer: lenient JSON ----------------
/**
 * Pull a JSON value out of a model's answer and fix the usual small mistakes: code fences, text around it,
 * curly quotes, trailing commas, unquoted keys, line breaks inside strings, and an answer cut off at the end.
 */
function studyParseJSON(text) {
  const raw = String(text || "").replace(/```(?:json)?/gi, "").trim();
  // As written first: “carpe diem” inside a question is text, and turning it into " would end the string.
  // Then with curly quotes used as JSON's own quotes turned straight (a model that writes {“q”: “…”}).
  for (const t of [raw, raw.replace(/[“”]/g, '"')]) {
    // Try from the first few { or [ (a model sometimes writes a few words with brackets first).
    let from = 0;
    for (let tries = 0; tries < 6; tries++) {
      const start = t.slice(from).search(/[[{]/);
      if (start < 0) break;
      const v = studyParseFrom(t.slice(from + start));
      if (v !== null && typeof v === "object") return v;
      from += start + 1;
    }
  }
  return null;
}
function studyParseFrom(t) {
  // Walk the text: escape raw line breaks inside strings, find where the value ends, and remember
  // the last place a whole object or list closed so a cut-off answer can be closed there.
  let out = "", inStr = false, esc = false, quote = '"';
  const stack = [];
  let lastClose = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) { esc = false; out += c; continue; }
      if (c === "\\") { esc = true; out += c; continue; }
      if (c === quote) { inStr = false; out += '"'; continue; }
      if (c === "\n") { out += "\\n"; continue; }
      if (c === "\r" || c === "\t") { out += " "; continue; }
      if (c === '"' && quote === "'") { out += '\\"'; continue; }
      out += c;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; out += '"'; continue; }
    if (c === "{" || c === "[") stack.push(c === "{" ? "}" : "]");
    if (c === "}" || c === "]") {
      stack.pop();
      out += c;
      if (!stack.length) { lastClose = null; break; }
      lastClose = { at: out.length, stack: stack.slice() };
      continue;
    }
    out += c;
  }
  const tidy = (x) => x.replace(/,\s*([}\]])/g, "$1").replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
  const attempts = [];
  if (!stack.length && !inStr) attempts.push(out);
  else if (lastClose) attempts.push(out.slice(0, lastClose.at) + lastClose.stack.slice().reverse().join(""));
  for (const a of attempts) {
    for (const x of [a, tidy(a)]) {
      try { return JSON.parse(x); } catch { /* try the next fix */ }
    }
  }
  return null;
}
const studyStr = (v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\s+/g, " ").trim();
/** The first list of objects in a parsed answer (models sometimes rename the key or skip the wrapper). */
function studyList(root, keys) {
  if (Array.isArray(root)) return root;
  if (!root || typeof root !== "object") return [];
  for (const k of keys) if (Array.isArray(root[k])) return root[k];
  for (const v of Object.values(root)) if (Array.isArray(v) && v.some((x) => x && typeof x === "object")) return v;
  if (keys.some((k) => k in root)) return [];
  return [root];
}
/** Clean quiz questions: 2 to 6 choices, a right answer that points at one of them. */
function studyQuiz(root, n) {
  const out = [];
  const list = studyList(root, ["questions", "quiz", "items"]);
  // Answers given as numbers count from 0 or from 1 for the whole quiz: from 1 when none is 0 and one is as
  // big as its number of choices (deciding per question shifted only that one).
  const numberOf = (it) => {
    const a = it && typeof it === "object" ? it.answer ?? it.correct ?? it.right ?? it.answer_index : null;
    return typeof a === "number" ? a : typeof a === "string" && /^\d+$/.test(a.trim()) ? Number(a.trim()) : null;
  };
  const nums = list.map((it) => ({ a: numberOf(it), len: Array.isArray(it?.choices ?? it?.options ?? it?.answers) ? (it.choices ?? it.options ?? it.answers).length : Object.keys(it?.choices ?? it?.options ?? {}).length })).filter((x) => x.a !== null);
  const fromOne = nums.length > 0 && !nums.some((x) => x.a === 0) && nums.some((x) => x.a === x.len);
  for (const it of list) {
    if (!it || typeof it !== "object") continue;
    const q = studyStr(it.q ?? it.question ?? it.prompt ?? it.text);
    let raw = it.choices ?? it.options ?? it.answers;
    if (raw && !Array.isArray(raw) && typeof raw === "object") raw = Object.values(raw);
    if (!q || !Array.isArray(raw)) continue;
    const choices = raw.map((c) => studyStr(typeof c === "object" && c ? c.text ?? c.choice ?? "" : c).replace(/^[A-Fa-f][).:]\s+/, "")).filter(Boolean);
    if (choices.length < 2 || choices.length > 6 || new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) continue;
    let a = it.answer ?? it.correct ?? it.right ?? it.answer_index;
    let numbered = typeof a === "number";
    if (typeof a === "string") {
      const s = a.trim();
      const letter = s.match(/^([A-Fa-f])(?:[).:]|$)/);
      if (/^\d+$/.test(s)) { a = Number(s); numbered = true; }
      else if (letter) a = letter[1].toUpperCase().charCodeAt(0) - 65;
      else a = choices.findIndex((c) => c.toLowerCase() === s.replace(/^[A-Fa-f][).:]\s+/, "").toLowerCase());
    }
    if (typeof a !== "number" || !Number.isInteger(a)) continue;
    if (numbered && fromOne) a -= 1; // counted from 1
    if (a < 0 || a >= choices.length) continue;
    out.push({ q, choices, answer: a, why: studyStr(it.why ?? it.explanation ?? it.reason ?? "") });
    if (out.length >= n) break;
  }
  return out;
}
function studyCards(root, n) {
  const out = [];
  for (const it of studyList(root, ["cards", "flashcards", "items"])) {
    if (!it || typeof it !== "object") continue;
    const front = studyStr(it.front ?? it.term ?? it.question ?? it.q);
    const back = studyStr(it.back ?? it.definition ?? it.answer ?? it.a);
    if (front && back) out.push({ front, back });
    if (out.length >= n) break;
  }
  return out;
}
function studyRead(kind, text, n) {
  const root = studyParseJSON(text);
  return root ? (kind === "quiz" ? studyQuiz(root, n) : studyCards(root, n)) : [];
}

/** The chat text kept for a quiz or set of cards: readable when copied or exported, and the model can see it later. */
function studyMarkdown(kind, items) {
  const L = "ABCDEF";
  if (kind === "quiz") {
    return `**Quiz: ${items.length} question${items.length === 1 ? "" : "s"}**\n\n` + items.map((x, i) =>
      `${i + 1}. ${x.q}\n` + x.choices.map((c, j) => `   ${L[j]}) ${c}`).join("\n") +
      `\n   Answer: ${L[x.answer]}) ${x.choices[x.answer]}${x.why ? `. ${x.why}` : ""}`).join("\n\n");
  }
  return `**Flashcards: ${items.length}**\n\n` + items.map((x, i) => `${i + 1}. **${x.front}**: ${x.back}`).join("\n");
}

// ---------------- sending ----------------
const STUDY_LABEL = /^(?:Quiz me \((\d+) questions?\)|Make (\d+) flashcards?)(?::\s*|\s+from my notes$)/;
nhSenders.push((text, opts) => {
  const m = nhNext.mode;
  if (m?.id?.startsWith("study-")) {
    nhDisarm();
    return () => studySend(text, { kind: m.kind, n: studyCount, fresh: true });
  }
  if (opts.reuse) {
    const q = nhLastQuestion();
    if (q?.study) return () => studySend(q.content.replace(STUDY_LABEL, ""), { kind: q.study.kind, n: q.study.n, fresh: false, files: q.files });
  }
  return null;
});

async function studySend(text, { kind, n, fresh, files }) {
  const K = STUDY_KINDS[kind];
  if (fresh) {
    files = attachments.slice();
    clearAttachment();
    const label = kind === "quiz" ? `Quiz me (${n} question${n === 1 ? "" : "s"})` : `Make ${n} flashcard${n === 1 ? "" : "s"}`;
    startTurn(text ? `${label}: ${text}` : `${label} from my notes`, files);
    current.items[current.items.length - 1].study = { kind, n };
  }
  files = files || [];
  const a = nhStartAnswer(kind === "quiz" ? "Writing your quiz…" : "Making your flashcards…");
  // Notes: the attached files plus what was typed. A short line with no files is a topic.
  const isTopic = !files.length && text.length < 160 && !text.includes("\n");
  let notes = isTopic ? text : [files.map((f) => `${f.name}:\n${f.text}`).join("\n\n"), text].filter(Boolean).join("\n\n");
  const max = Math.min(studyMax(kind, n), Math.floor(nhContext() / 2));
  const room = Math.max(800, Math.floor((nhContext() - max - 250) * 3.2));
  let cut = false;
  if (notes.length > room) { notes = notes.slice(0, room); cut = true; }
  let items = [];
  let failed = null, broke = false;
  try {
    if (!notes.trim()) throw new Error("empty");
    const prompt = studyPrompt(kind, n, notes, isTopic);
    const count = (t) => (t.match(kind === "quiz" ? /"why"/g : /"back"/g) || []).length;
    const progress = (t) => {
      const done = Math.min(n, count(t));
      a.bubble.querySelector(".waiting-line > span:last-child").textContent =
        `${kind === "quiz" ? "Writing your quiz" : "Making your flashcards"}… ${done} of ${n}`;
    };
    const first = await nhAsk([{ role: "user", content: prompt }], { max, json: STUDY_SCHEMA[kind](n), onText: progress });
    items = studyRead(kind, first.text, n);
    if (!items.length) {
      // One more try, with a nudge.
      const again = await nhAsk([
        { role: "user", content: prompt },
        { role: "assistant", content: first.text.slice(0, 1200) },
        { role: "user", content: "That wasn't valid JSON. Reply again with only the JSON, starting with { and nothing before or after it." },
      ], { max, json: STUDY_SCHEMA[kind](n), onText: progress });
      items = studyRead(kind, again.text, n);
    }
  } catch (err) {
    if (err.name === "AbortError") failed = "(stopped)";
    else if (err.message === "empty") failed = `Paste or attach your notes, or type a topic, and I'll make ${K.what} from them.`;
    else { failed = await explainFailure(err); broke = true; }
  }
  nhEndAnswer(a);
  if (!items.length) {
    const msg = failed || `I couldn't turn that into ${K.what} this time. Try again, use shorter notes, or switch to a bigger model in the menu below.`;
    setAnswer(a.bubble, msg);
    if (broke) a.bubble.classList.add("error");
    current.items.push({ ts: Date.now(), role: "assistant", content: msg, model: a.who, failed: broke || undefined }); // an engine error, like main.js sendChat
    return;
  }
  const item = { role: "assistant", content: studyMarkdown(kind, items), model: a.who, study: { kind, items, pos: 0, picks: [], known: [], done: false } };
  if (cut) item.study.note = "Your notes were long, so I used the first part.";
  if (items.length < n) item.study.note = [item.study.note, `I could make ${items.length} of the ${n} ${K.what}.`].filter(Boolean).join(" ");
  current.items.push(item);
}

// ---------------- the interactive card ----------------
nhDecorators.push((bubble, it) => {
  if (it.role === "assistant" && it.study?.items?.length) bubble.replaceChildren(studyView(it.study));
});

function studyEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function studyBtn(label, cls, onclick) {
  const b = studyEl("button", cls, label);
  b.type = "button";
  b.onclick = onclick;
  return b;
}

/** Builds the quiz or flashcard view; s holds its progress, saved with the chat. */
function studyView(s) {
  const box = studyEl("div", "study");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", s.kind === "quiz" ? "Quiz" : "Flashcards");
  const save = () => { saveChats(); draw(); };
  const draw = () => {
    box.innerHTML = "";
    const total = s.items.length;
    const head = studyEl("div", "study-head");
    const title = studyEl("strong", "", s.kind === "quiz" ? "Quiz" : "Flashcards");
    const where = studyEl("span", "study-where", s.done ? "Finished" : `${s.kind === "quiz" ? "Question" : "Card"} ${s.pos + 1} of ${total}`);
    head.append(title, where);
    const bar = studyEl("div", "study-bar");
    const fill = studyEl("div");
    fill.style.width = `${Math.round(((s.done ? total : s.pos) / total) * 100)}%`;
    bar.appendChild(fill);
    box.append(head, bar);
    if (s.done) box.appendChild(studyEnd(s, save));
    else box.appendChild(s.kind === "quiz" ? studyQuestion(s, save) : studyCard(s, save));
    if (s.note) box.appendChild(studyEl("p", "study-note", s.note));
    box.appendChild(studyEl("p", "study-note", "Made by New Horizon, which can make mistakes. Check anything that looks wrong against your notes."));
    box.appendChild(studyKeep(s));
  };
  draw();
  return box;
}

/** 0.8: take a study set elsewhere: flashcards for Anki or Quizlet (tab-separated), a quiz as a printable worksheet. */
function studyKeep(s) {
  const row = studyEl("div", "study-keep");
  const title = (typeof current === "object" && current?.title) || (s.kind === "quiz" ? "Quiz" : "Flashcards");
  // 0.8 (review.js): keep the cards to review over the coming days. A quiz gives its question and right answer.
  if (window.NHReview) {
    const b = studyBtn(s.addedToReview ? "In your review cards" : "Add to my review cards", "link-btn", async () => {
      const items = s.kind === "cards" ? s.items.map((x) => ({ front: x.front, back: x.back }))
        : s.items.map((x) => ({ front: x.q, back: `${x.choices[x.answer]}${x.why ? `\n\n${x.why}` : ""}` }));
      const n = await NHReview.add(items, title, { chat: current?.id, private: current?.private });
      if (n < 0) { setToast("The cards couldn't be kept just now.", 5000); return; }
      s.addedToReview = true;
      saveChats();
      b.textContent = "In your review cards";
      setToast(n ? `${n} card${n === 1 ? "" : "s"} added. Review them from Go anywhere (Ctrl K) or Knowledge: they come back over the next days.` : "These cards are in your review cards already.", 7000);
    });
    row.appendChild(b);
  }
  const clean = (t) => String(t ?? "").replace(/[\t\r\n]+/g, " ").trim();
  if (s.kind === "cards") {
    row.appendChild(studyBtn("Save for Anki or Quizlet", "link-btn", () => {
      const text = s.items.map((x) => `${clean(x.front)}\t${clean(x.back)}`).join("\n") + "\n";
      saveText(fileNameFor(`${title} flashcards`, "txt"), text).then((ok) => { if (ok !== false) setToast("Saved. In Anki: File, Import. In Quizlet: Create, Import, then pick Tab between term and definition.", 9000); }).catch((e) => alert(e));
    }));
  } else if (window.NHDocx && invoke && !WEB) {
    row.appendChild(studyBtn("Print as a worksheet", "link-btn", () => {
      const md = [`# ${title}`, "", "Name: ____________________   Date: ____________", ""];
      s.items.forEach((x, i) => {
        md.push(`**${i + 1}. ${x.q}**`, "");
        x.choices.forEach((c, j) => md.push(`- ${"ABCDEF"[j]}) ${c}`));
        md.push("");
      });
      const key = ["## Answer key", ""];
      s.items.forEach((x, i) => key.push(`${i + 1}. ${"ABCDEF"[x.answer]}${x.why ? `: ${x.why}` : ""}`));
      // The answer key on a page of its own, so a printed worksheet doesn't show it.
      NHDocx.save(fileNameFor(`${title} worksheet`, "docx"), NHDocx.doc(`${title} worksheet`).markdown(md.join("\n")).pageBreak().markdown(key.join("\n")));
    }));
  }
  return row;
}

function studyQuestion(s, save) {
  const x = s.items[s.pos];
  const picked = s.picks[s.pos] ?? undefined; // saved chats keep empty places as null
  const wrap = studyEl("div", "study-body");
  wrap.appendChild(studyEl("p", "study-q", x.q));
  const list = studyEl("div", "study-choices");
  x.choices.forEach((c, j) => {
    const b = studyBtn("", "study-choice", () => { if (picked === undefined) { s.picks[s.pos] = j; save(); } });
    b.append(studyEl("span", "study-letter", "ABCDEF"[j]), studyEl("span", "", c));
    if (picked !== undefined) {
      b.disabled = true;
      if (j === x.answer) b.classList.add("right");
      else if (j === picked) b.classList.add("wrong");
    }
    list.appendChild(b);
  });
  wrap.appendChild(list);
  if (picked !== undefined) {
    const ok = picked === x.answer;
    const why = studyEl("p", "study-why " + (ok ? "right" : "wrong"));
    why.append(studyEl("strong", "", ok ? "Right. " : `Not quite. The answer is ${"ABCDEF"[x.answer]}. `), x.why || "");
    wrap.appendChild(why);
  }
  wrap.appendChild(studyNav(s, save, picked !== undefined, s.pos === s.items.length - 1 ? "See my score" : "Next"));
  return wrap;
}

function studyCard(s, save) {
  const x = s.items[s.pos];
  const wrap = studyEl("div", "study-body");
  const flipped = !!s.flipped;
  const card = studyBtn("", "study-card" + (flipped ? " flipped" : ""), () => { s.flipped = !flipped; save(); });
  card.setAttribute("aria-label", flipped ? "Answer side. Click to see the question again" : "Question side. Click to flip");
  card.append(studyEl("span", "study-side", flipped ? "Answer" : "Question"), studyEl("span", "study-face", flipped ? x.back : x.front));
  wrap.appendChild(card);
  if (flipped) {
    const row = studyEl("div", "study-mark");
    const mark = (knew) => { s.known[s.pos] = knew; s.flipped = false; if (s.pos < s.items.length - 1) s.pos++; else s.done = true; save(); };
    row.append(studyBtn("Still learning", "btn-outline small", () => mark(false)), studyBtn("I knew it", "btn-primary small", () => mark(true)));
    wrap.appendChild(row);
  } else {
    wrap.appendChild(studyEl("p", "study-hint", "Think of the answer, then click the card to flip it."));
  }
  wrap.appendChild(studyNav(s, save, true, s.pos === s.items.length - 1 ? "Finish" : "Next"));
  return wrap;
}

function studyNav(s, save, canNext, nextLabel) {
  const nav = studyEl("div", "study-nav");
  const back = studyBtn("‹ Back", "btn-outline small", () => { s.pos--; s.flipped = false; save(); });
  back.disabled = s.pos === 0;
  const next = studyBtn(nextLabel + " ›", "btn-primary small", () => {
    s.flipped = false;
    if (s.pos < s.items.length - 1) s.pos++;
    else s.done = true;
    save();
  });
  next.disabled = !canNext;
  nav.append(back, studyEl("span", "grow"), next);
  return nav;
}

function studyEnd(s, save) {
  const wrap = studyEl("div", "study-body study-end");
  const total = s.items.length;
  if (s.kind === "quiz") {
    const right = s.items.filter((x, i) => s.picks[i] === x.answer).length;
    wrap.appendChild(studyEl("p", "study-score", `You got ${right} of ${total} right`));
    wrap.appendChild(studyEl("p", "study-hint", right === total ? "Perfect score. Well done!" : right >= total / 2 ? "Good work. Go over the ones you missed below." : "Keep going. Go over the ones you missed below, then try again."));
    const missed = s.items.map((x, i) => ({ x, i })).filter(({ x, i }) => s.picks[i] !== x.answer);
    if (missed.length) {
      const ul = studyEl("ul", "study-missed");
      for (const { x } of missed) {
        const li = studyEl("li");
        li.append(studyEl("span", "", x.q + " "), studyEl("strong", "", x.choices[x.answer]));
        ul.appendChild(li);
      }
      wrap.appendChild(ul);
    }
  } else {
    const knew = s.known.filter(Boolean).length;
    wrap.appendChild(studyEl("p", "study-score", `You knew ${knew} of ${total} cards`));
    wrap.appendChild(studyEl("p", "study-hint", knew === total ? "You know them all. Well done!" : "Go through them again to practice the ones you're still learning."));
  }
  const row = studyEl("div", "study-nav");
  row.append(studyEl("span", "grow"), studyBtn("Start over", "btn-primary small", () => {
    Object.assign(s, { pos: 0, picks: [], known: [], done: false, flipped: false });
    save();
  }));
  wrap.appendChild(row);
  return wrap;
}
