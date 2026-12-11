// New Horizon: staying quick with long answers, long chats and many chats (branch n-perf).
// - A streaming answer is drawn in two parts: the blocks it has finished (drawn once, then left alone)
//   and the block still being written (drawn again each frame). An answer of 4,000 words is no longer
//   turned into HTML again from its first word every frame.
// - Finished answers are turned into HTML once and remembered (by their text), so opening a chat again,
//   or the redraw at the end of every answer, doesn't redo the Markdown of every message.
// Loaded after main.js and chat.js. main.js reaches it through window.NHPerf and works without it.
(() => {
  "use strict";
  if (!window.NHChat) return; // the plain Markdown in main.js: nothing to speed up here
  const md = NHChat.markdown; // the real Markdown (below it is wrapped with the memo)
  const stats = { parses: 0, chars: 0 };
  const parse = (s) => { stats.parses++; stats.chars += s.length; return md(s); };

  // ---------------- finished answers: HTML remembered by text ----------------
  const MEMO_CHARS = 6e6; // about 12 MB of text and HTML, then the oldest go
  const memo = new Map();
  let memoChars = 0;
  function memoMarkdown(src) {
    const s = String(src || "");
    if (s.length < 40) return parse(s);
    const hit = memo.get(s);
    if (hit !== undefined) { memo.delete(s); memo.set(s, hit); return hit; } // newest last
    const html = parse(s);
    memo.set(s, html);
    memoChars += s.length + html.length;
    for (const [k, v] of memo) {
      if (memoChars <= MEMO_CHARS) break;
      memo.delete(k);
      memoChars -= k.length + v.length;
    }
    return html;
  }
  NHChat.markdown = memoMarkdown;

  // ---------------- a streaming answer: finished blocks stay, the last one is redrawn ----------------
  // Where the answer can be cut so that Markdown(start) + Markdown(rest) is exactly Markdown(whole):
  // at a line after a blank line, outside code fences and $$ math, when that line starts a new block
  // (not indented, not a list item, so no list carries on across the cut). chat.js's Markdown starts
  // fresh after such a line: paragraphs, tables and quotes end at a blank line, and every other kind of
  // block closes open lists itself. Only whole lines are looked at (the last one may still grow).
  const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
  const CLOSE = /^\s*(`{3,}|~{3,})\s*$/;
  const MATH = /^\s*(\$\$|\\\[)(.*)$/;
  const ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;

  /** Reads whole lines from s.pos on; s.cut is the last place the answer can be cut. */
  function scan(s, text) {
    for (;;) {
      const nl = text.indexOf("\n", s.pos);
      if (nl < 0 || s.off) return;
      const line = text.slice(s.pos, nl).replace(/\r$/, "");
      const start = s.pos;
      s.pos = nl + 1;
      let m;
      if (s.fence) {
        if ((m = CLOSE.exec(line)) && m[1][0] === s.fence[0] && m[1].length >= s.fence.length) s.fence = null;
        s.blank = false;
        continue;
      }
      if (s.math) {
        if (line.includes(s.math)) s.math = null;
        s.blank = false;
        continue;
      }
      if (!line.trim()) { s.blank = true; continue; }
      const after = s.blank;
      s.blank = false;
      // A table row can look like a fence or math; this simple reader can't tell, so it stops cutting.
      if ((FENCE.test(line) || MATH.test(line)) && line.includes("|")) { s.off = true; return; }
      if (after && !/^\s/.test(line) && !ITEM.test(line)) s.cut = start;
      if ((m = FENCE.exec(line))) s.fence = m[2];
      else if ((m = MATH.exec(line))) {
        const end = m[1] === "$$" ? "$$" : "\\]";
        if (!m[2].includes(end)) s.math = end;
      }
    }
  }

  /** Code tools (Copy, Open, colours, Wrap) on the code blocks in `root`, as setAnswer adds them. */
  function tools(root) {
    if (typeof codeTools === "function") root.querySelectorAll("pre.code-block").forEach(codeTools);
  }
  function nodes(html) {
    const t = document.createElement("template");
    t.innerHTML = html;
    tools(t.content);
    return t.content;
  }

  /** Draws a streaming answer: what's new in the finished part is added, the part still being written
   *  is replaced. Anything unexpected (the text changed, the bubble was redrawn) starts over. */
  function live(bubble, text) {
    let s = bubble._nhLive;
    if (!s || bubble.dataset.raw !== s.text || bubble.classList.contains("waiting") || !text.startsWith(s.text)) {
      s = bubble._nhLive = { text: "", pos: 0, cut: 0, done: 0, fence: null, math: null, blank: false, off: false, tail: [], tailHtml: null };
      bubble.classList.remove("waiting");
      bubble.replaceChildren();
    }
    scan(s, text);
    const before = s.tail[0] || null;
    if (s.cut > s.done) {
      bubble.insertBefore(nodes(parse(text.slice(s.done, s.cut))), before);
      s.done = s.cut;
      s.tailHtml = null;
    }
    const html = parse(text.slice(s.done));
    if (html !== s.tailHtml) {
      for (const n of s.tail) n.remove();
      const frag = nodes(html);
      s.tail = [...frag.childNodes];
      bubble.appendChild(frag);
      s.tailHtml = html;
    }
    s.text = text;
    bubble.dataset.raw = text;
  }

  window.NHPerf = { live, stats, markdown: memoMarkdown };
})();
