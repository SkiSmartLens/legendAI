// New Horizon Coder: keeps a small local model from getting stuck on made-up code.
// Three helpers for coder.js (which calls them through window.NHCoderFix, so a missing file never
// breaks Coder):
// 1. After a change to an HTML or JavaScript file, the file is checked for browser features that don't
//    exist (webapi.js), like ctx.createBlendNode(gradient). The model hears which ones, the real names
//    near them and the right way to do it. The change itself is never blocked.
// 2. A guard against going round in circles: the same change sent again isn't run again, and a made-up
//    feature (or a line that caused an error) written again gets a firmer note with the fix. The third
//    time, the turn stops with a calm line in the chat ("I kept making the same mistake with X, so I
//    stopped.") and what was tried. Answers that repeat themselves while they are written are cut by
//    repeat.js's watch (coder.js streams its requests for this) and count here too.
// 3. Run and fix: when the project is a web page, the page is opened in a hidden locked preview frame
//    (preview.js) after each change, for a few seconds, with a click and a few key presses. The first
//    error it reports (message, file:line and that line of code) goes back to the model once.
// Loaded after coder.js and preview.js; uses their globals (invoke, coderNote, pvFrame, pvDropFrame).
(() => {
  const FIX_TRIES = 3;      // the third time the same mistake comes back, the turn stops
  const PAGE_MS = 2500;     // how long a page runs in the check after it has loaded
  const PAGE_MAX = 1500000; // characters of page and scripts at most

  // ---------------- the guard ----------------
  const seen = new WeakMap(); // chat -> made-up features it already wrote (kept in memory only)
  function guard(turn) {
    return (turn.guard ||= { strikes: new Map(), edits: new Map(), bad: new Map(), ver: new Map(), stop: null, page: null, pageErr: null, canvas2d: false });
  }
  /** Count one more time this mistake was made. Returns the count; the third one stops the turn. */
  function strike(turn, key, what, attempt, fix, line, first) {
    const g = guard(turn);
    let s = g.strikes.get(key);
    if (!s) {
      // A made-up feature already written in an earlier turn of this chat counts from there,
      // so the model doesn't get three fresh tries every time the user asks again.
      // first: the first time already happened without a strike (a change sent again: the one that ran counts).
      const before = key.startsWith("api:") && turn.chat ? seen.get(turn.chat)?.get(key) : null;
      s = { n: before || first ? 1 : 0, what, tries: before ? before.tries.slice(-2) : first ? [first] : [], fix: before?.fix || "", line: line || "" };
    }
    s.n++;
    if (attempt && s.tries.length < 6) s.tries.push(attempt);
    if (fix) s.fix = fix;
    g.strikes.set(key, s);
    if (key.startsWith("api:") && turn.chat && typeof turn.chat === "object") {
      if (!seen.has(turn.chat)) seen.set(turn.chat, new Map());
      seen.get(turn.chat).set(key, { tries: s.tries, fix: s.fix });
    }
    if (s.n >= FIX_TRIES && !g.stop) g.stop = s;
    return s.n;
  }
  const short = (s, n = 80) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

  /** A change tool's request in a form where the same change looks the same (spaces at the ends ignored). */
  function editKey(name, args) {
    let req;
    try { req = typeof coderChangeArgs === "function" ? coderChangeArgs(name, args || {}) : args; } catch { req = args; }
    if (!req || req.error) return null;
    const norm = (v) => (typeof v === "string" ? v.split("\n").map((l) => l.trimEnd()).join("\n").trim()
      : Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])])) : v);
    return name + ":" + JSON.stringify(norm(req));
  }

  /** Before a change runs: the same change again is not run again (it would do nothing, or do it twice). */
  function repeated(name, args, turn) {
    const g = guard(turn);
    // After an Undo the same change can be right again (counted, since the undo list is emptied early).
    const undos = coder?.undos || 0;
    if (coder?.undone?.length || g.undos !== undos) { g.edits.clear(); g.undos = undos; }
    const key = editKey(name, args);
    if (!key) return null;
    const path = normPath(args?.path || args?.file || "the file");
    const ver = g.ver.get(path) || 0; // changes written to this file in this turn
    const was = g.edits.get(key);
    // New, or the file was changed since (then the same change can be right again, like undoing a step).
    if (!was || was.ver !== ver) { g.edits.set(key, { result: "", ver }); return null; }
    const tried = `${name} on ${path}${was.result ? ": " + short(was.result.split("\n")[0], 100) : ""}`;
    const n = strike(turn, "edit:" + key, path, tried + " (sent again, not run)", "", "", tried);
    const card = typeof coderCard === "function" ? coderCard(name === "write_file" ? "Write file" : "Edit file", path) : null;
    if (card) coderNote(card, "Skipped: the same change as before.", true);
    if (typeof coderSave === "function") { const it = coderSave(name === "write_file" ? "Write file" : "Edit file", path, "Skipped: the same change as before."); it.note = { text: "Skipped: the same change as before.", bad: true }; }
    if (n >= FIX_TRIES) return "Not run: this is the same change again.";
    return `Not run: you already sent exactly this change${was.result ? ` (back then: "${short(was.result.split("\n")[0], 160)}")` : ""}. Sending it again won't help. ` +
      "Read the lines you want to change again (read_file with start_line and end_line), then make a different change. If you are stuck, stop and tell the user what is blocking you.";
  }
  /** A command ran (a formatter, git checkout): files may have changed, so earlier changes can be right again. */
  function afterCommand(turn) { const g = guard(turn); g.edits.clear(); }
  /** Files changed another way (a rename across files, a starter): earlier changes to them can be right again. */
  function touched(turn, rels) { const g = guard(turn); for (const r of rels || []) { const p = normPath(r); g.ver.set(p, (g.ver.get(p) || 0) + 1); } }
  /** The same file however it was named (./a.js, a.js, a\\b.js). */
  function normPath(p) { return String(p).replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/{2,}/g, "/"); }
  /** After a change ran: what came of it (shown again if the same change comes back). */
  function remember(name, args, turn, result) {
    const key = editKey(name, args);
    const g = guard(turn);
    const path = normPath(args?.path || args?.file || "the file");
    const text = String(result || "");
    if (/^(Changed|Created) /.test(text)) g.ver.set(path, (g.ver.get(path) || 0) + 1);
    // Not written (the file changed since the preview, a refusal): the same change may be right next time.
    if (/^(Not saved|Not changed)/.test(text)) { if (key) g.edits.delete(key); return; }
    if (key && g.edits.has(key)) Object.assign(g.edits.get(key), { result: text, ver: g.ver.get(path) || 0 });
  }

  /** The lines a diff adds, without the + and spaces at the ends. */
  function addedLines(diff) {
    const out = new Set();
    for (const l of String(diff || "").split("\n")) if (l.startsWith("+") && !l.startsWith("+++")) { const t = l.slice(1).trim(); if (t.length >= 3) out.add(t); }
    return out;
  }

  // ---------------- 1. made-up browser features ----------------
  const fixOf = (f) => f.hint || (f.near.length ? `Use a real one, like ${f.near[0]}.` : `Remove ${f.object}.${f.member}.`);

  async function readText(rel) {
    try { return await invoke("coder_text", { path: rel }); } catch { return null; }
  }

  /**
   * After a change was written. Returns text to add to what the model hears about the change.
   * info: { rel, diff, created, card, it, turn, quickOk }
   */
  async function changed(info) {
    const { rel, diff, created, card, it, turn } = info;
    const g = guard(turn);
    const ext = (/\.([a-z0-9]+)$/i.exec(rel) || [])[1]?.toLowerCase() || "";
    if (!/^(html?|m?js|css)$/.test(ext)) return "";
    const added = addedLines(diff);
    let out = "";
    let flagged = false;
    const noteOnce = (text) => { if (card && !it?.note) coderNote(card, text, true, it); };

    // A line that already caused trouble, written again.
    const again = [];
    for (const l of added) { const key = g.bad.get(l); if (key && !again.includes(key)) again.push(key); }

    if (/^(html?|m?js)$/.test(ext) && window.NHWebApi) {
      const text = await readText(rel);
      if (text !== null) {
        if (/getContext\(\s*["'`]2d/i.test(text)) g.canvas2d = true;
        const found = NHWebApi.scan(text, { html: /^html?$/.test(ext), canvas2d: g.canvas2d });
        if (found.length) {
          flagged = true;
          let worst = null, worstN = 0;
          const counted = new Set(); // the same made-up member on several lines is one mistake
          for (const f of found) {
            const key = `api:${f.kind}.${f.member}`;
            g.bad.set(f.code, key);
            const written = (created || added.has(f.code)) && !counted.has(key);
            if (written) counted.add(key);
            const n = written ? strike(turn, key, `${f.object}.${f.member}`, `${rel}, line ${f.line}: ${short(f.code, 100)}`, fixOf(f), f.code)
              : g.strikes.get(key)?.n || 1;
            const i = again.indexOf(key);
            if (i >= 0) again.splice(i, 1); // counted already
            if (n > worstN) { worst = f; worstN = n; }
          }
          noteOnce(`Uses something browsers don't have: ${found[0].object}.${found[0].member} (line ${found[0].line})` + (found.length > 1 ? ` and ${found.length - 1} more` : ""));
          if (worstN >= 2) {
            const what = `${worst.object}.${worst.member}`;
            out += `\nYou wrote ${what} again (line ${worst.line}), and it still doesn't exist in browsers. Stop using it. Do this instead: ${fixOf(worst)} ` +
              `Change line ${worst.line} now and don't write ${what} again.`;
            if (found.length > 1) out += "\nAlso in this file:\n" + NHWebApi.message(found.filter((f) => f !== worst), 3);
          } else {
            out += `\nThis file uses browser features that don't exist:\n${NHWebApi.message(found)}\nFix these before anything else.`;
          }
        }
      }
    }
    // A line that caused an error before, written again word for word.
    for (const key of again) {
      const s = g.strikes.get(key) || { what: key.replace(/^\w+:/, ""), n: 0 };
      const n = strike(turn, key, s.what, `${rel}: ${short(s.line || s.what, 100)}`);
      if (n >= 2 && !flagged) out += `\nYou wrote the line that caused "${short(s.what, 120)}" again, unchanged. It will fail the same way. ${s.fix ? "Do this instead: " + s.fix : "Change that line, don't write it again."}`;
    }

    // 3. Run and fix: open the page in a hidden preview.
    if (!flagged && info.quickOk !== false && !g.stop) {
      const r = await checkPage(rel, turn);
      if (r?.error) {
        const e = r.error;
        const at = e.file ? ` (${e.file}${e.line ? ":" + e.line : ""})` : "";
        const key = "err:" + e.text;
        if (e.code) g.bad.set(e.code.trim(), key);
        const s = g.strikes.get(key) || { n: 0, what: e.text, tries: [], fix: "", line: e.code || "" };
        s.line = e.code || s.line;
        g.strikes.set(key, s);
        noteOnce(`The page shows an error: ${short(e.text, 120)}` + at);
        if (g.pageErr?.text === e.text && g.pageErr?.file === e.file) out += `\nThe page still shows the same error: ${e.text}${at}.`;
        else {
          out += `\nI opened ${r.page} in a hidden preview to check it, and it showed an error:\n${e.text}` +
            (e.file ? `\n  at ${e.file}${e.line ? ":" + e.line : ""}` : "") + (e.code ? `\n  ${e.line}| ${short(e.code.trim(), 200)}` : "") + "\nFix this first.";
        }
        g.pageErr = e;
      } else if (r?.ran) {
        if (g.pageErr) out += `\nI opened ${r.page} again: it now runs without errors.`;
        g.pageErr = null;
      }
    }
    return out;
  }

  // ---------------- 3. running the page ----------------
  /** The HTML page a changed file belongs to (itself for HTML; else an index.html or a page that loads it). */
  async function findPage(rel, turn) {
    const g = guard(turn);
    if (/\.html?$/i.test(rel)) return rel;
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/") + 1) : "";
    const base = rel.slice(dir.length);
    const loads = (html) => html && new RegExp(`(src|href)\\s*=\\s*["']?(\\./|/)?([^"'\\s>]*/)?${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\\s>?#]`, "i").test(html);
    const tried = new Set();
    for (const p of [g.page, ...[...(turn.changed || [])].filter((x) => /\.html?$/i.test(x)), dir + "index.html", "index.html"]) {
      if (!p || tried.has(p)) continue;
      tried.add(p);
      if (loads(await readText(p))) return p;
    }
    try {
      const r = await invoke("coder_search", { opts: { pattern: base, regex: false, whole_word: false, case_sensitive: null, glob: "*.html", path: null, context: 0 } });
      for (const l of String(r?.text || "").split("\n")) {
        if (/\.html?$/i.test(l.trim()) && !/^\d/.test(l) && !tried.has(l.trim()) && loads(await readText(l.trim()))) return l.trim();
      }
    } catch { /* no search */ }
    return null;
  }

  /** Resolve a page's src/href against the page's folder: "game.js", "./js/a.js", "/a.js". Null for other places. */
  function localPath(pageRel, ref) {
    const r = String(ref || "").trim().replace(/[?#].*$/, "");
    if (!r || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(r)) return null;
    const parts = (r.startsWith("/") ? [] : pageRel.split("/").slice(0, -1));
    for (const p of r.replace(/^\/+/, "").split("/")) {
      if (p === "" || p === ".") continue;
      if (p === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(p);
    }
    return parts.join("/");
  }

  /** Put a guard call at the start of each loop body, so a loop that never ends stops with an error
   *  instead of freezing the app (an endless loop in a page would). Lines stay where they were. */
  function instrumentLoops(code, where) {
    if (!window.NHWebApi) return code;
    const toks = NHWebApi.tokens(code);
    const at = [];
    let id = where ? where.list.length - 1 : 0; // ids run on across a page's files; where.list[id] = { file, line }
    const close = (i) => {
      let d = 0;
      for (let j = i; j < toks.length; j++) {
        if (toks[j].t !== "p") continue;
        if (toks[j].v === "(") d++;
        else if (toks[j].v === ")" && --d === 0) return j;
      }
      return -1;
    };
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.t !== "id" || toks[i - 1]?.v === ".") continue;
      let brace = null;
      if ((t.v === "for" || t.v === "while") && toks[i + 1]?.v === "(") {
        const c = close(i + 1);
        if (c > 0 && toks[c + 1]?.v === "{" && toks[c + 1].at !== undefined) brace = toks[c + 1];
      } else if (t.v === "do" && toks[i + 1]?.v === "{") brace = toks[i + 1];
      if (brace) { at.push({ pos: brace.at + 1, id: ++id }); if (where) where.list[id] = { file: where.file, line: t.line }; }
    }
    let out = code;
    for (const a of at.sort((x, y) => y.pos - x.pos)) out = out.slice(0, a.pos) + `__nhLoop(${a.id});` + out.slice(a.pos);
    return out;
  }

  // Runs first in the checked page: reports errors with where they happened (scripts are loaded from
  // blob: addresses, one per file, so each error names its file and line), stands in for what a locked
  // frame can't do (storage, cookies, dialogs; animation frames become timers because a hidden frame may
  // not draw), stops endless loops, and after loading clicks the canvas and presses a few keys.
  const GUARD = `(function(){
var P=parent,n=0,MAP={},LT={};
function say(m){if(n++>30)return;try{P.postMessage(m,"*")}catch(e){}}
function where(st,fn,ln,col,er){if(er&&er.nhAt)return er.nhAt;var s=String(st||""),re=/(blob:[^\\s()]+?):(\\d+):(\\d+)/g,m;while((m=re.exec(s))){if(MAP[m[1]])return{file:MAP[m[1]],line:+m[2],col:+m[3]};}if(fn&&MAP[fn])return{file:MAP[fn],line:ln,col:col};return null;}
function txt(x){if(x&&x.name&&x.message!==undefined)return x.name+": "+x.message;try{return typeof x==="string"?x:JSON.stringify(x)}catch(e){return String(x)}}
addEventListener("error",function(e){var er=e.error;say({nh:"check-error",text:er?txt(er):String(e.message||"Error"),at:where(er&&er.stack,e.filename,e.lineno,e.colno,er)})});
addEventListener("unhandledrejection",function(e){var r=e.reason;say({nh:"check-error",text:txt(r),at:where(r&&r.stack)})});
var ce=console.error;console.error=function(){try{say({nh:"check-console",text:[].map.call(arguments,txt).join(" "),at:where(new Error().stack)})}catch(e){}return ce.apply(console,arguments)};
window.requestAnimationFrame=function(cb){return setTimeout(function(){cb(performance.now())},16)};window.cancelAnimationFrame=function(i){clearTimeout(i)};
function mem(){var d={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v)},removeItem:function(k){delete d[String(k)]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
try{Object.defineProperty(window,"localStorage",{value:mem(),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true})}catch(e){}
try{var ck="";Object.defineProperty(document,"cookie",{get:function(){return ck},set:function(v){ck=String(v).split(";")[0]},configurable:true})}catch(e){}
window.alert=function(){};window.confirm=function(){return true};window.prompt=function(){return null};
window.__nhLoop=function(id){var t=LT[id];if(t===undefined){LT[id]=Date.now();setTimeout(function(){delete LT[id]},0);return}if(Date.now()-t>2000){delete LT[id];var x=new Error("This loop ran for more than 2 seconds without stopping, so it probably never ends");var w=window.__nhLoops&&__nhLoops[id];if(w)x.nhAt={file:w.file,line:w.line,col:1};throw x}};
window.__nhLoad=function(i){var s=__nhSrc[i],code=s.code,ok=true;try{new Function(code)}catch(e){ok=false}
if(!ok){try{new Function(s.orig)}catch(e){code=s.orig}if(code!==s.orig){say({nh:"check-skip"});window.__nhLoad=function(){};return}}
var u=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));MAP[u]=s.file;document.write('<script src="'+u+'"><\\/script>')};
addEventListener("load",function(){say({nh:"check-loaded"});setTimeout(function(){try{var t=document.querySelector("canvas")||document.body,r=t.getBoundingClientRect(),o={bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2};
["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(k){t.dispatchEvent(k.indexOf("pointer")===0&&window.PointerEvent?new PointerEvent(k,o):new MouseEvent(k,o))});
["ArrowRight","ArrowUp"," ","Enter"].forEach(function(k){var e={key:k,code:k===" "?"Space":k,bubbles:true,cancelable:true},d=document.activeElement||document.body;d.dispatchEvent(new KeyboardEvent("keydown",e));d.dispatchEvent(new KeyboardEvent("keyup",e))})}catch(e){}},600)});
say({nh:"check-started"});
})();`;

  /** The page to run in the check, built from the project's files. { html, files } or { skip }. */
  async function buildPage(pageRel) {
    const html = await readText(pageRel);
    if (html === null) return { skip: "not there" };
    if (/<script\b[^>]*\btype\s*=\s*["']?module/i.test(html)) return { skip: "modules" };
    const srcs = [], loops = { file: "", list: [null] };
    let size = html.length, skip = null;
    const parts = [], deferred = [];
    let last = 0;
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<link\b([^>]*)>/gi;
    let m;
    while ((m = re.exec(html))) {
      parts.push(html.slice(last, m.index));
      last = m.index + m[0].length;
      if (m[3] !== undefined) { // <link>: a local style sheet is put in, the rest left as it is
        const href = (/\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(m[3]) || [])[1];
        const p = /\brel\s*=\s*["']?stylesheet/i.test(m[3]) ? localPath(pageRel, href) : null;
        const css = p ? await readText(p) : null;
        parts.push(css !== null && css !== undefined ? `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>` : m[0]);
        if (css) size += css.length;
        continue;
      }
      const attrs = m[1];
      const type = ((/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || "").toLowerCase();
      if (type && !/^(text|application)\/(java|ecma)script$/.test(type)) {
        if (/json|template|x-shader|glsl|plain/.test(type)) { parts.push(m[0]); continue; }
        return { skip: "type " + type }; // JSX and the like need a build step
      }
      const src = (/\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1];
      let file, code;
      if (src) {
        file = localPath(pageRel, src);
        if (!file) { skip = "a script from the internet"; break; }
        code = await readText(file);
        if (code === null) { skip = "missing " + file; break; }
      } else {
        file = pageRel;
        const line = html.slice(0, m.index + m[0].indexOf(">") + 1).split("\n").length;
        code = "\n".repeat(line - 1) + m[2];
      }
      size += code.length;
      loops.file = file;
      srcs.push({ file, orig: code, code: instrumentLoops(code, loops) });
      // A deferred script runs once the page is read, in order; async ones run when ready (here: at the end too).
      if (src && /\b(defer|async)\b/i.test(attrs)) deferred.push(`<script>__nhLoad(${srcs.length - 1})</script>`);
      else parts.push(`<script>__nhLoad(${srcs.length - 1})</script>`);
    }
    if (skip) return { skip };
    if (size > PAGE_MAX) return { skip: "too big" };
    if (!srcs.length) return { skip: "no scripts" };
    let rest = html.slice(last);
    if (deferred.length) {
      const b = rest.search(/<\/body\s*>/i);
      rest = b >= 0 ? rest.slice(0, b) + deferred.join("") + rest.slice(b) : rest + deferred.join("");
    }
    parts.push(rest);
    const head = `<meta charset="utf-8"><script>var __nhLoops=${JSON.stringify(loops.list)};var __nhSrc=${JSON.stringify(srcs).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};</script><script>${GUARD}</script>`;
    let doc = parts.join("");
    if (!/^\s*<!doctype/i.test(doc)) doc = "<!doctype html>\n" + doc;
    let put = false;
    for (const r of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
      const h = doc.match(r);
      if (h) { doc = doc.slice(0, h.index + h[0].length) + head + doc.slice(h.index + h[0].length); put = true; break; }
    }
    if (!put) doc = head + doc;
    return { html: doc, files: srcs };
  }

  // Errors that say more about the locked frame than about the code (no internet, no project files,
  // no storage, no sound without a click).
  const NOISE = /SecurityError|insecure|sandbox|NotAllowedError|NotSupportedError|AbortError|play\(\)|user (gesture|activation)|didn't interact|Failed to fetch|NetworkError|Load failed|net::|XMLHttpRequest|CORS|access control|ResizeObserver loop|InvalidStateError|broken|Script error\.?$|Failed to load|Unable to decode audio|EncodingError|Permission/i;

  /** Run a page in a hidden locked frame. Resolves { ran, errors: [{ text, at }] }. */
  function runPage(html) {
    return new Promise((resolve) => {
      if (typeof pvFrame !== "function") { resolve({ ran: false }); return; }
      const errors = [];
      let f = null, started = false, timer = 0, skip = false;
      const done = () => { clearTimeout(timer); clearTimeout(boot); pvDropFrame(f); resolve({ ran: started && !skip, errors }); };
      const boot = setTimeout(() => { if (!started) done(); }, 4000);
      f = pvFrame(document.body, html, (m) => {
        if (m.nh === "check-started") { started = true; timer = setTimeout(done, PAGE_MS + 2000); }
        else if (m.nh === "check-loaded") { clearTimeout(timer); timer = setTimeout(done, PAGE_MS); }
        else if (m.nh === "check-skip") { skip = true; done(); }
        else if (m.nh === "check-error" || m.nh === "check-console") errors.push({ text: String(m.text || "Error").slice(0, 400), at: m.at && typeof m.at === "object" ? m.at : null, console: m.nh === "check-console" });
      }, true);
    });
  }

  /** After a change: the page this file belongs to, run once. { page, ran, error } or null. */
  async function checkPage(rel, turn) {
    const g = guard(turn);
    const page = await findPage(rel, turn);
    if (!page) return null;
    g.page = page;
    const built = await buildPage(page);
    if (!built.html) return null;
    const r = await runPage(built.html);
    if (!r.ran) return null;
    // Errors thrown in the page's own code first; console.error lines only when nothing was thrown.
    const real = r.errors.filter((e) => !NOISE.test(e.text) && !(e.at === null && /is not defined|Can't find variable/.test(e.text) && !e.console));
    const first = real.find((e) => !e.console) || real[0];
    if (!first) return { page, ran: true };
    const err = { text: first.text.replace(/^Uncaught /, ""), file: first.at?.file || "", line: first.at?.line || 0 };
    if (err.file && err.line) {
      // A page with several inline scripts: the one whose lines hold the error (each is padded to its place).
      const src = built.files.filter((s) => s.file === err.file).reverse()
        .find((s) => s.orig.split("\n").length >= err.line && s.orig.split("\n")[err.line - 1]?.trim());
      err.code = (src?.orig.split("\n")[err.line - 1] || "").trim();
    }
    return { page, ran: true, error: err };
  }

  /** Before the turn ends: open the page that showed an error again, since a rename, a command or an
   *  Undo may have fixed it without a page check. Returns the error that is still there, or null. */
  async function recheck(turn) {
    const g = guard(turn);
    if (!g.pageErr || !g.page) return g.pageErr;
    try {
      const r = await checkPage(g.page, turn);
      if (r?.ran) g.pageErr = r.error || null;
    } catch { /* a check that can't run leaves the error as it was */ }
    return g.pageErr;
  }

  // ---------------- stopping ----------------
  /** The calm line shown when the same mistake came back three times (Markdown). */
  function stopText(s) {
    const head = s.what === "thinking" ? "I kept going round in circles while thinking, so I stopped. Here's what I tried:"
      : `I kept making the same mistake with \`${short(s.what, 80).replace(/`/g, "'")}\`, so I stopped. Here's what I tried:`;
    const tries = s.tries.length ? s.tries.map((t) => "- " + t.replace(/`/g, "'")).join("\n") : "- The same step, three times.";
    return head + "\n" + tries + (s.fix ? `\n\nWhat should work instead: ${s.fix}` : "") +
      "\n\nTell me how you'd like to go on, or try again.";
  }

  /** A reply (or its thinking, or a tool call) that started repeating itself while it was written. */
  function looped(turn, kind, unit) {
    const u = short(String(unit || "").replace(/\s+/g, " ").trim(), 120) || "the same text";
    if (kind === "thinking") {
      strike(turn, "loop:thinking", "thinking", "Thinking that went round in circles, stopped.");
      return "You were going round in circles while thinking, so I stopped you. Don't think it over again: do the next step with a tool now.";
    }
    strike(turn, "loop:" + u.slice(0, 60), u, kind === "call" ? `A tool call that repeated "${short(u, 60)}" over and over, cut off.` : `A reply that repeated "${short(u, 60)}" over and over, cut off.`);
    return kind === "call"
      ? `Your tool call started repeating the same text over and over ("${u}"), so it was cut off and not run. Write it again without the repeats. For a big file, write smaller pieces.`
      : `Your reply started repeating the same text over and over ("${u}"), so it was cut off. Don't write it again. Carry on with the next step, using the tools.`;
  }

  window.NHCoderFix = { changed, repeated, remember, afterCommand, touched, recheck, looped, stopText, stop: (turn) => turn?.guard?.stop || null, pageError: (turn) => turn?.guard?.pageErr || null, buildPage, runPage, instrumentLoops, localPath, findPage, GUARD };
})();
