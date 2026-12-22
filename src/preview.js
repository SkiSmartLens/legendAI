// New Horizon: live preview, like Claude's artifacts. When an answer holds a web page (HTML with CSS
// and JavaScript), a picture (SVG), React, a Mermaid diagram or Python, the side panel opens by itself
// (Settings: "Open the preview by itself") with two tabs: Preview, and Code (the writing canvas,
// canvas.js). Editing the code updates the preview. One side panel: it takes turns with the terminal.
//
// The preview runs in a locked frame: <iframe sandbox="allow-scripts"> without allow-same-origin, so
// it can't touch the app, its storage or the AI engine, loaded from nhframe://localhost/frame.html
// (preview.rs; /frame/frame.html in the browser version). That address has its own policy: inline
// scripts may run, but nothing may load from or talk to the internet. React, Babel and Mermaid are
// built in (src/vendor) and added only when a preview needs them. Python is Pyodide, downloaded once
// on first use (about 28 MB, pinned files with SHA-256 checks). Code runs in a Web Worker inside the
// frame with a time limit and an output cap, so an endless loop can be stopped.
//
// New Horizon Pro, Ultra and other models with tools also get a "run_code" tool (Python or
// JavaScript in a hidden locked frame) for exact math and data work (Tools menu: Run code).
// Loaded after main.js, canvas.js and search.js; uses their globals.

const PV_KEY = "legend-ai-preview";
const pvPrefs = (() => {
  try {
    const p = JSON.parse(localStorage.getItem(PV_KEY)) || {};
    return { auto: p.auto !== false, runTool: p.runTool !== false };
  } catch { return { auto: true, runTool: true }; }
})();
function pvSavePrefs() { try { localStorage.setItem(PV_KEY, JSON.stringify(pvPrefs)); } catch { /* full */ } }

// Time limits (ms) and how much output is kept (characters).
const PV_LIMITS = {
  preview: { js: 10000, py: 30000, cap: 50000 },
  tool: { js: 10000, py: 30000, cap: 4000 },
  load: 90000, // starting Python (the first time can be slow on older computers)
};
const PV_LABEL = { html: "Web page", svg: "Picture", react: "React", mermaid: "Diagram", python: "Python", javascript: "JavaScript", markdown: "Answer", image: "Picture" };
const PV_AUTO = ["html", "svg", "react", "mermaid", "python"];
const PV_VENDOR = { react: ["react.production.min.js", "react-dom.production.min.js", "babel.min.js"], mermaid: ["mermaid.min.js"] };
const PV_MERMAID = /^\s*(%%[^\n]*\n\s*)*(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|sankey-beta|xychart-beta|block-beta|C4Context)\b/;

const pv = {
  kind: null,        // what the panel shows: a PV_LABEL key, or null for plain code
  block: null,       // { kind, lang, code, key } or { kind: "image", src, name }
  tab: "code",
  frames: new Map(), // iframe -> message handler
  frame: null,       // the visible preview's iframe
  timer: 0,
  stale: false,
  edits: new Map(),  // block key -> edited code (kept while the app is open)
  seen: new Set(),   // answers already opened by themselves
  ask: null,         // the question being sent (decides whether run_code is offered)
  py: { installed: false, downloading: false, received: 0, size: 28000000, error: "" },
  lastHtml: "",
};
const pvEl = {
  tabs: $("canvas-tabs"), tPrev: $("canvas-tab-preview"), tCode: $("canvas-tab-code"), bar: $("pv-bar"), pick: $("pv-pick"),
  status: $("pv-status"), refresh: $("pv-refresh"), open: $("pv-open"), view: $("pv-view"),
};

/** Where the frame and its files live: nhframe://localhost/ (http://nhframe.localhost/ on Windows), or /frame/ in the browser version. */
function pvBase() {
  if (WEB) return location.origin + "/frame/";
  const conv = window.__TAURI__?.core?.convertFileSrc;
  return conv ? conv("", "nhframe") : "nhframe://localhost/";
}

// ---------------- what can be shown ----------------
function pvLooksReact(code) {
  return /(^|\n)\s*import\s[^\n]*from\s+['"]react(-dom)?(\/client)?['"]/.test(code) ||
    /return\s*\(?\s*<[A-Za-z>]/.test(code) || /=>\s*\(?\s*<[A-Z>]/.test(code) || /\bReactDOM\.(createRoot|render)\b/.test(code);
}
function pvUsesDom(code) { return /\b(document|window)\.|\bgetContext\(|\brequestAnimationFrame\b|\balert\(/.test(code); }

/** What kind of preview a code block gets (null: none). */
function pvKind(lang, code) {
  const l = String(lang || "").trim().toLowerCase().split(/\s+/)[0];
  const c = String(code || "");
  if (!c.trim()) return null;
  const isSvg = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg[\s>]/i.test(c) && !/<(html|body)[\s>]/i.test(c);
  if (["html", "htm", "xhtml"].includes(l)) return isSvg ? "svg" : "html";
  if (l === "svg" || ((l === "xml" || !l) && isSvg)) return "svg";
  if (["jsx", "tsx"].includes(l)) return "react";
  if (["js", "javascript", "mjs", "node"].includes(l)) return pvLooksReact(c) ? "react" : "javascript";
  if (["ts", "typescript"].includes(l)) return pvLooksReact(c) ? "react" : null;
  if (l === "mermaid" || (!l && PV_MERMAID.test(c))) return "mermaid";
  if (["python", "py", "python3"].includes(l)) return "python";
  if (!l && /^\s*(<!doctype html|<html[\s>])/i.test(c)) return "html";
  return null;
}

/** The code blocks of an answer that can be previewed, in order: [{ kind, lang, code }]. */
function pvBlocks(raw) {
  const text = String(raw || "");
  const out = [];
  const re = /(^|\n)[ \t]*```([^\n`]*)\n([\s\S]*?)\n[ \t]*```[ \t]*(?=\n|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const lang = m[2].trim().split(/\s+/)[0] || "";
    const kind = pvKind(lang, m[3]);
    if (kind) out.push({ kind, lang: lang.toLowerCase(), code: m[3] });
  }
  if (!out.length && !text.includes("```")) {
    const t = text.trim();
    if (/^<svg[\s>][\s\S]*<\/svg>$/i.test(t)) out.push({ kind: "svg", lang: "svg", code: t });
    else if (/^(<!doctype html|<html[\s>])[\s\S]*<\/html>$/i.test(t)) out.push({ kind: "html", lang: "html", code: t });
  }
  return out;
}

/** Every previewable block in this chat, with a stable key and a label for the picker. */
function pvChatBlocks() {
  const list = [];
  const counts = {};
  (current?.items || []).forEach((it, i) => {
    if (it.role !== "assistant" || !it.content) return;
    pvBlocks(it.content).forEach((b, j) => {
      counts[b.kind] = (counts[b.kind] || 0) + 1;
      const title = (b.code.match(/<title>([^<]{1,40})<\/title>/i) || [])[1];
      list.push({ ...b, key: `${current.id}:${i}:${j}`, label: `${PV_LABEL[b.kind]} ${counts[b.kind]}${title ? `: ${title.trim()}` : ""}` });
    });
  });
  return list;
}

// ---------------- building the document the frame shows ----------------
/** Code as a JavaScript string that is safe inside a <script>. */
function pvJs(s) {
  return JSON.stringify(String(s)).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
/** Reports errors to the app (as text) and keeps links and forms from leaving the preview. */
const PV_GUARD = "<script>(function(){function s(m){try{parent.postMessage(m,\"*\")}catch(e){}}" +
  "addEventListener(\"error\",function(e){s({nh:\"error\",text:String(e.message||\"Error\"),line:e.lineno||0})});" +
  "addEventListener(\"unhandledrejection\",function(e){var r=e.reason;s({nh:\"error\",text:String(r&&r.message||r||\"Error\")})});" +
  "document.addEventListener(\"click\",function(e){var a=e.target&&e.target.closest&&e.target.closest(\"a[href]\");if(a&&(a.getAttribute(\"href\")||\"\").charAt(0)!==\"#\")e.preventDefault()},true);" +
  "document.addEventListener(\"submit\",function(e){e.preventDefault()},true);})();<\/script>";

/** " (line 12: ctx.foo();)" for an error in a web page shown as it is (the guard keeps its lines; a
 *  doctype put in front adds one). Empty when the line can't be told. */
function pvErrorLine(kind, code, line) {
  if (kind !== "html" || !(line > 0)) return "";
  const n = line - (/^\s*<!doctype/i.test(String(code)) ? 0 : 1);
  const text = (String(code).split("\n")[n - 1] || "").trim();
  return n > 0 ? ` (line ${n}${text ? ": " + (text.length > 80 ? text.slice(0, 79) + "…" : text) : ""})` : "";
}
function pvWithGuard(html) {
  let h = String(html);
  if (!/^\s*<!doctype/i.test(h)) h = "<!doctype html>\n" + h;
  for (const re of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const m = h.match(re);
    if (m) return h.slice(0, m.index + m[0].length) + '<meta charset="utf-8">' + PV_GUARD + h.slice(m.index + m[0].length);
  }
  return PV_GUARD + h;
}
function pvTheme() {
  const st = getComputedStyle(document.documentElement);
  const v = (n, d) => st.getPropertyValue(n).trim() || d;
  return { bg: v("--bg", "#050B24"), fg: v("--ink", "#E6EDFF"), muted: v("--muted", "#8FA3D6"), bad: v("--bad", "#F87171"), line: v("--line", "#1A2B5E") };
}
function pvScripts(kind, opts) {
  return (PV_VENDOR[kind] || []).map((n) => (opts.inline ? `<script>${opts.inline[n].replace(/<\/(script)/gi, "<\\/$1")}<\/script>` : `<script src="${opts.base}vendor/${n}"><\/script>`)).join("");
}

/** The code that runs Python or JavaScript in a Web Worker (its text is put into the frame). */
function pvWorker() {
  self.onmessage = async (e) => {
    const { lang, code, base, cap } = e.data;
    let size = 0, cut = false;
    const send = (k, s) => {
      if (cut) return;
      s = String(s);
      if (size + s.length > cap) { s = s.slice(0, Math.max(0, cap - size)) + "\n[The rest of the output was cut off]\n"; cut = true; }
      size += s.length;
      self.postMessage({ t: "out", k, s });
    };
    try {
      if (lang === "python") {
        importScripts(base + "py/pyodide.js");
        const py = await self.loadPyodide({ indexURL: base + "py/", packageBaseUrl: base + "py/", stdout: (s) => send("out", s + "\n"), stderr: (s) => send("err", s + "\n") });
        py.setStdin({ error: true });
        await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: () => {} });
        if (/\b(matplotlib|pylab)\b/.test(code)) py.runPython("import os\nos.environ['MPLBACKEND'] = 'AGG'");
        self.postMessage({ t: "ready" });
        let result;
        const r = await py.runPythonAsync(code);
        if (r !== undefined && r !== null) result = String(r);
        if (r && typeof r.destroy === "function") r.destroy();
        const images = JSON.parse(py.runPython([
          "import sys, json",
          "_nh_imgs = []",
          "if 'matplotlib.pyplot' in sys.modules:",
          "    import io, base64",
          "    import matplotlib.pyplot as _nh_plt",
          "    for _nh_n in _nh_plt.get_fignums()[:6]:",
          "        _nh_b = io.BytesIO()",
          "        _nh_plt.figure(_nh_n).savefig(_nh_b, format='png', dpi=100, bbox_inches='tight')",
          "        _nh_imgs.append(base64.b64encode(_nh_b.getvalue()).decode())",
          "    _nh_plt.close('all')",
          "json.dumps(_nh_imgs)",
        ].join("\n")));
        self.postMessage({ t: "done", result, images });
      } else {
        const fmt = (v) => {
          if (typeof v === "string") return v;
          try { const j = JSON.stringify(v, null, 1); return j === undefined ? String(v) : j; } catch { return String(v); }
        };
        for (const k of ["log", "info", "debug"]) console[k] = (...a) => send("out", a.map(fmt).join(" ") + "\n");
        for (const k of ["warn", "error"]) console[k] = (...a) => send("err", a.map(fmt).join(" ") + "\n");
        self.postMessage({ t: "ready" });
        let r = (0, eval)(code);
        if (r && typeof r.then === "function") r = await r;
        self.postMessage({ t: "done", result: r === undefined ? undefined : fmt(r) });
      }
    } catch (err) {
      self.postMessage({ t: "done", error: String((err && err.message) || err) });
    }
  };
}

/** The page inside the frame that runs code in a worker, shows what it prints, and reports back. */
function pvRunnerPage(lang, code, opts) {
  const th = pvTheme();
  const lim = PV_LIMITS[opts.mode === "tool" ? "tool" : "preview"];
  const cfg = { lang, code, base: opts.base, cap: lim.cap, run: lang === "python" ? lim.py : lim.js, load: PV_LIMITS.load };
  return `<!doctype html><html><head><meta charset="utf-8">${PV_GUARD}<style>
body{margin:0;padding:14px 16px;background:${th.bg};color:${th.fg};font:14px/1.5 system-ui,sans-serif}
#nh-head{margin:0 0 8px;color:${th.muted};font-size:12.5px}
#nh-out{margin:0;white-space:pre-wrap;word-break:break-word;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#nh-out .err{color:${th.bad}}#nh-out .res{color:${th.muted}}
#nh-imgs img{display:block;max-width:100%;margin:10px 0;background:#fff;border-radius:8px}
</style></head><body><p id="nh-head">Starting…</p><pre id="nh-out"></pre><div id="nh-imgs"></div>
<script>(function(){
var C=${pvJs(JSON.stringify(cfg))};C=JSON.parse(C);
var out=document.getElementById("nh-out"),head=document.getElementById("nh-head"),imgs=document.getElementById("nh-imgs");
var t0=Date.now(),timer=0,ended=false,text="",w;
function say(m){try{parent.postMessage(m,"*")}catch(e){}}
function add(k,s){var n=document.createElement("span");if(k!=="out")n.className=k;n.textContent=s;out.appendChild(n);text+=(k==="err"?s:s);}
function secs(){return ((Date.now()-t0)/1000).toFixed(1)+" s"}
function end(m){if(ended)return;ended=true;clearTimeout(timer);try{w&&w.terminate()}catch(e){}
 if(m.result!==undefined&&m.result!==null&&m.result!=="")add("res",(text&&!/\\n$/.test(text)?"\\n":"")+"→ "+m.result+"\\n");
 if(m.error){var hint=/ModuleNotFoundError|No module named/.test(m.error)?"\\nPython here has its standard library plus numpy and matplotlib. Windows, games and the internet don't work in the preview.":/importScripts|NetworkError|Failed to fetch|loadPyodide/.test(m.error)&&C.lang==="python"?"\\nPython couldn't start. Try downloading it again in Settings.":"";add("err",m.error+hint+"\\n");}
 (m.images||[]).forEach(function(b){if(/^[A-Za-z0-9+\\/=]+$/.test(b)){var i=document.createElement("img");i.alt="Chart";i.src="data:image/png;base64,"+b;imgs.appendChild(i);}});
 head.textContent=m.timeout?"Stopped after "+(C.run/1000)+" seconds (time limit).":m.error?"Stopped with an error ("+secs()+")":"Finished in "+secs();
 if(!text&&!m.error&&!(m.images||[]).length)add("res","(Nothing was printed.)\\n");
 say({nh:"done",out:text,result:m.result,error:m.error||(m.timeout?"timeout":""),timeout:!!m.timeout,images:(m.images||[]).length,ms:Date.now()-t0});}
function arm(ms){clearTimeout(timer);timer=setTimeout(function(){end({timeout:true})},ms);}
try{
 var src="("+${pvJs(pvWorker.toString())}+")()";
 w=new Worker(URL.createObjectURL(new Blob([src],{type:"text/javascript"})));
}catch(e){end({error:"Couldn't start the code runner: "+(e&&e.message||e)});return;}
w.onmessage=function(e){var d=e.data||{};if(d.t==="out")add(d.k==="err"?"err":"out",d.s);
 else if(d.t==="ready"){t0=Date.now();head.textContent="Running…";say({nh:"running"});arm(C.run);}
 else if(d.t==="done")end(d);};
w.onerror=function(e){e.preventDefault&&e.preventDefault();end({error:(e&&e.message)||"The code stopped with an error."});};
head.textContent=C.lang==="python"?"Starting Python…":"Running…";
arm(C.lang==="python"?C.load:C.run);
w.postMessage({lang:C.lang,code:C.code,base:C.base,cap:C.cap});
})();<\/script></body></html>`;
}

/** The whole document for a preview. opts: { base, mode: "preview" | "tool" | "export", inline: {file: text} }. */
function pvBuild(kind, code, opts = {}) {
  const base = opts.base || pvBase();
  const o = { ...opts, base };
  const exp = opts.mode === "export";
  const guard = exp ? "" : PV_GUARD;
  const say = exp ? "" : 'parent.postMessage(m,"*")';
  switch (kind) {
    case "html":
      return exp ? String(code) : pvWithGuard(code);
    case "svg":
      return `<!doctype html><html><head><meta charset="utf-8">${guard}<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100vh;height:auto}</style></head><body>${code}</body></html>`;
    case "react":
      return `<!doctype html><html><head><meta charset="utf-8">${guard}<style>body{margin:0;font-family:system-ui,sans-serif}#nh-err{margin:12px;padding:10px 12px;border-radius:8px;background:#fee2e2;color:#991b1b;white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace}</style>${pvScripts("react", o)}</head><body><div id="root"></div><pre id="nh-err" hidden></pre>
<script>(function(){
function say(m){try{${say}}catch(e){}}
function fail(e){var b=document.getElementById("nh-err");b.hidden=false;b.textContent=String(e&&e.message||e);say({nh:"error",text:b.textContent});}
var SRC=${pvJs(code)};
try{
 var js=Babel.transform(SRC,{filename:"App.tsx",presets:[["react",{runtime:"classic"}],["typescript",{isTSX:true,allExtensions:true}]],plugins:["transform-modules-commonjs"]}).code;
 var mod={exports:{}};
 var req=function(n){if(n==="react")return React;if(/^react-dom(\\/client)?$/.test(n))return ReactDOM;if(/\\.css$/.test(n))return {};throw new Error("This preview can't load \\""+n+"\\". Only React works offline here.");};
 var App=new Function("require","module","exports","React","ReactDOM",js+"\\n;return typeof App!=='undefined'?App:undefined;")(req,mod,mod.exports,React,ReactDOM);
 var C=mod.exports.default||mod.exports.App||App;
 if(!/createRoot|ReactDOM\\.render/.test(SRC)){if(!C)throw new Error("No component to show. Export one, like: export default function App() { ... }");ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(C));}
 say({nh:"done"});
}catch(e){fail(e);}
})();<\/script></body></html>`;
    case "mermaid":
      return `<!doctype html><html><head><meta charset="utf-8">${guard}<style>body{margin:0;padding:16px;background:#fff;display:flex;justify-content:center}#nh-out svg{max-width:100%;height:auto}#nh-err{padding:10px 12px;border-radius:8px;background:#fee2e2;color:#991b1b;white-space:pre-wrap;font:13px/1.5 ui-monospace,monospace}</style>${pvScripts("mermaid", o)}</head><body><div id="nh-out"></div><pre id="nh-err" hidden></pre>
<script>(function(){
function say(m){try{${say}}catch(e){}}
function fail(e){var b=document.getElementById("nh-err");b.hidden=false;b.textContent="This diagram has a mistake: "+String(e&&e.message||e);say({nh:"error",text:b.textContent});}
try{mermaid.initialize({startOnLoad:false,securityLevel:"strict"});
 mermaid.render("nh-diagram",${pvJs(code)}).then(function(r){document.getElementById("nh-out").innerHTML=r.svg;say({nh:"done"});}).catch(fail);
}catch(e){fail(e);}
})();<\/script></body></html>`;
    case "javascript":
      if (opts.mode !== "export" && !pvUsesDom(code)) return pvRunnerPage("javascript", code, o);
      // Code that draws on the page runs in the page itself, with what it logs shown underneath.
      return `<!doctype html><html><head><meta charset="utf-8">${guard}<style>body{font-family:system-ui,sans-serif;margin:16px}#nh-log{margin:16px 0 0;padding:8px 10px;border-radius:8px;background:#0f172a;color:#e2e8f0;white-space:pre-wrap;font:12.5px/1.5 ui-monospace,monospace}#nh-log:empty{display:none}</style></head><body><pre id="nh-log"></pre>
<script>(function(){var l=document.getElementById("nh-log");["log","info","warn","error"].forEach(function(k){var o=console[k];console[k]=function(){l.textContent+=[].map.call(arguments,function(a){try{return typeof a==="string"?a:JSON.stringify(a)}catch(e){return String(a)}}).join(" ")+"\\n";o.apply(console,arguments);};});})();<\/script>
<script>(0,eval)(${pvJs(code)});<\/script></body></html>`;
    case "python":
      return pvRunnerPage("python", code, o);
    default:
      return "";
  }
}

// ---------------- frames ----------------
addEventListener("message", (e) => {
  for (const [f, handle] of pv.frames) {
    if (e.source && e.source === f.contentWindow) { handle(e.data && typeof e.data === "object" ? e.data : {}); return; }
  }
});
/** A locked frame showing `html`. on(message) gets what the page reports. */
function pvFrame(parentEl, html, on, hidden) {
  const f = document.createElement("iframe");
  f.className = hidden ? "pv-hidden" : "pv-frame";
  f.setAttribute("sandbox", "allow-scripts"); // scripts only: no same origin, forms, pop-ups, downloads or top navigation
  f.setAttribute("referrerpolicy", "no-referrer");
  f.setAttribute("allow", "");
  f.title = hidden ? "Code runner" : "Preview";
  if (hidden) f.setAttribute("aria-hidden", "true");
  let sent = false;
  pv.frames.set(f, (m) => {
    if (m.nh === "ready" && !sent) { sent = true; f.contentWindow.postMessage({ nh: "show", html }, "*"); return; }
    on?.(m);
  });
  f.src = pvBase() + "frame.html";
  parentEl.appendChild(f);
  return f;
}
function pvDropFrame(f) {
  if (!f) return;
  pv.frames.delete(f);
  f.remove();
}

/** Run code in a hidden locked frame. Resolves { out, result, error, timeout, images, ms }. */
function pvRun(lang, code, mode = "tool") {
  return new Promise((resolve) => {
    const lim = PV_LIMITS[mode === "tool" ? "tool" : "preview"];
    const html = pvRunnerPage(lang, code, { base: pvBase(), mode });
    let f = null;
    const done = (r) => { clearTimeout(safety); pvDropFrame(f); resolve(r); };
    // If the frame itself stops answering, give up a little after the runner's own limits.
    const safety = setTimeout(() => done({ out: "", error: "The code runner didn't answer.", timeout: true }), (lang === "python" ? PV_LIMITS.load + lim.py : lim.js) + 5000);
    f = pvFrame(document.body, html, (m) => { if (m.nh === "done") done(m); }, true);
  });
}
/** What run_code tells the model. */
function pvReport(r, lang) {
  const parts = [];
  if (r.out) parts.push("Output:\n" + String(r.out).trimEnd());
  if (r.result !== undefined && r.result !== null && r.result !== "") parts.push("Value of the last line: " + r.result);
  if (r.timeout) parts.push(`Stopped: it ran longer than ${(PV_LIMITS.tool[lang === "python" ? "py" : "js"] / 1000)} seconds.`);
  else if (r.error) parts.push("Error: " + r.error);
  if (r.images) parts.push(`Made ${r.images} chart${r.images === 1 ? "" : "s"}. Charts aren't shown here; to show one to the user, put the code in a \`\`\`python block in your answer.`);
  if (!parts.length) parts.push("It ran without printing anything. Use print() (Python) or console.log() (JavaScript) to see values.");
  return parts.join("\n\n").slice(0, PV_LIMITS.tool.cap + 400);
}

// ---------------- the panel ----------------
function pvSetStatus(text, bad) {
  pvEl.status.textContent = text ? String(text).slice(0, 200) : "";
  pvEl.status.classList.toggle("bad", !!bad);
}
function pvStopView() {
  clearTimeout(pv.timer);
  pvDropFrame(pv.frame);
  pv.frame = null;
  pvEl.view.innerHTML = "";
}

/** Called by canvas.js when the panel opens. c: { text, code, lang, preview?, tab? } */
function pvOpened(c) {
  pvStopView();
  pv.block = c.preview || null;
  pv.kind = c.preview ? c.preview.kind : c.code ? null : "markdown";
  if (pv.kind && pv.kind !== "markdown" && pv.kind !== "image") cv.title.textContent = PV_LABEL[pv.kind] + (c.lang && !["html", "svg", "mermaid", "python"].includes(c.lang) ? ` · ${c.lang.toUpperCase()}` : "");
  if (pv.kind === "image") cv.title.textContent = c.preview.name || "Picture";
  pv.tab = pv.kind ? c.tab || (pv.kind === "markdown" ? "code" : "preview") : "code";
  pvFillPick();
  pvShowTab();
}
function pvClosed() {
  pvStopView();
  pv.kind = null;
  pv.block = null;
  pvEl.tabs.hidden = true;
  pvEl.bar.hidden = true;
  pvEl.view.hidden = true;
  cv.text.hidden = false;
  $("canvas-form").hidden = false;
  cv.undo.hidden = false;
  $("canvas-copy").hidden = false;
}
function pvShowTab() {
  const k = pv.kind;
  const image = k === "image";
  const prev = !!k && pv.tab === "preview";
  pvEl.tabs.hidden = !k || image;
  pvEl.tCode.textContent = k === "markdown" ? "Text" : "Code";
  pvEl.tPrev.classList.toggle("on", prev);
  pvEl.tPrev.setAttribute("aria-pressed", String(prev));
  pvEl.tCode.classList.toggle("on", !prev);
  pvEl.tCode.setAttribute("aria-pressed", String(!prev));
  if (window.NHDiff && !document.getElementById("canvas-diffview")?.hidden) NHDiff.setOpen(false); // 0.8: What changed closes
  cv.text.hidden = prev || image;
  window.nhCanvasDiff?.();
  $("canvas-form").hidden = image;
  cv.undo.hidden = image;
  $("canvas-copy").hidden = image;
  pvEl.view.hidden = !prev && !image;
  pvEl.bar.hidden = !prev || k === "markdown" || image;
  pvEl.open.hidden = WEB || !invoke || ["python", "markdown", "image"].includes(k);
  pvEl.refresh.textContent = k === "python" || (k === "javascript" && !pvUsesDom(cv.text.value)) ? "Run again" : "Refresh";
  if (prev || image) pvRender();
}
function pvTab(t) {
  if (!pv.kind || pv.tab === t) return;
  pv.tab = t;
  pvShowTab();
  if (t === "code") cv.text.focus();
}
pvEl.tPrev.onclick = () => pvTab("preview");
pvEl.tCode.onclick = () => pvTab("code");

/** Show the preview for what's in the Code tab now. */
function pvRender() {
  pvStopView();
  pv.stale = false;
  pvSetStatus("");
  const k = pv.kind;
  const code = cv.text.value;
  if (k === "image") {
    const img = document.createElement("img");
    img.className = "pv-image";
    img.alt = pv.block?.name || "Picture";
    img.src = pv.block?.src || "";
    pvEl.view.appendChild(img);
    return;
  }
  if (k === "markdown") {
    const f = document.createElement("iframe");
    f.className = "pv-frame";
    f.setAttribute("sandbox", ""); // text only: no scripts at all
    f.title = "Preview";
    f.srcdoc = previewDoc({ kind: "markdown", text: code });
    pvEl.view.appendChild(f);
    return;
  }
  if (!k) return;
  if (k === "python" && !pv.py.installed) { pvPyOffer(); return; }
  const html = pvBuild(k, code, { base: pvBase(), mode: "preview" });
  pv.lastHtml = html;
  if (k === "python") pvSetStatus("Starting Python…");
  pv.frame = pvFrame(pvEl.view, html, (m) => {
    if (m.nh === "error") pvSetStatus("The page reported an error: " + String(m.text || "") + pvErrorLine(k, code, m.line), true);
    else if (m.nh === "running") pvSetStatus("Running…");
    else if (m.nh === "done" && (k === "python" || k === "javascript")) {
      pvSetStatus(m.timeout ? "Stopped at the time limit" : m.error ? "Stopped with an error" : `Finished in ${((m.ms || 0) / 1000).toFixed(1)} s`, !!(m.error || m.timeout));
    }
  });
}

/** Called by canvas.js after the code changed (and when you type in the Code tab). */
function pvChanged() {
  if (!pv.kind || pv.kind === "image") return;
  if (pv.block?.key) pv.edits.set(pv.block.key, cv.text.value);
  if (pv.tab !== "preview") { pv.stale = true; return; }
  clearTimeout(pv.timer);
  const slow = pv.kind === "python" || pv.kind === "javascript";
  pv.timer = setTimeout(pvRender, slow ? 1200 : 500);
}
cv.text.addEventListener("input", pvChanged);

function pvFillPick() {
  const list = pv.block?.key ? pvChatBlocks() : [];
  pvEl.pick.innerHTML = "";
  pvEl.pick.hidden = list.length < 2;
  if (list.length < 2) return;
  for (const b of list) pvEl.pick.appendChild(new Option(b.label, b.key));
  pvEl.pick.value = pv.block.key;
}
pvEl.pick.onchange = () => {
  const b = pvChatBlocks().find((x) => x.key === pvEl.pick.value);
  if (b) pvOpen(b);
};
pvEl.refresh.onclick = () => pvRender();
pvEl.open.onclick = () => pvOpenInBrowser();

/** Open a block in the panel, on the Preview tab. */
function pvOpen(b, tab = "preview") {
  let block = b;
  if (!b.key) {
    const match = pvChatBlocks().find((x) => x.code === b.code) || pvChatBlocks().find((x) => x.code.trim() === String(b.code).trim());
    block = match || { ...b, key: "x:" + b.kind + ":" + String(b.code).length };
  }
  openCanvas({ text: pv.edits.get(block.key) ?? block.code, code: true, lang: block.lang || block.kind, preview: block, tab });
}

// main.js openDoc (a code block's "Open"): everything opens in this one panel.
window.nhOpenPanel = (d) => {
  if (d.kind === "markdown") { openCanvas({ text: d.text, code: false, lang: "", tab: "preview" }); return true; }
  const kind = pvKind(d.lang, d.text);
  if (kind) pvOpen({ kind, lang: (d.lang || "").toLowerCase(), code: d.text });
  else openCanvas({ text: d.text, code: true, lang: (d.lang || "").toLowerCase() });
  return true;
};

// ---------------- downloads and "Open in browser" ----------------
function pvFileBase() {
  return ((current?.title || "preview").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "preview");
}
async function pvVendorText(name) {
  if (invoke) return invoke("preview_vendor", { name });
  const r = await fetch(pvBase() + "vendor/" + name);
  if (!r.ok) throw new Error("missing " + name);
  return r.text();
}
/** A page that works on its own (libraries put inside), for Open in browser and Download as a web page. */
async function pvStandalone(kind, code) {
  const inline = {};
  for (const n of PV_VENDOR[kind] || []) inline[n] = await pvVendorText(n);
  return pvBuild(kind, code, { mode: "export", inline });
}
async function pvOpenInBrowser() {
  if (!invoke || !pv.kind) return;
  try {
    pvSetStatus("Opening…");
    await invoke("preview_open", { name: pvFileBase(), html: await pvStandalone(pv.kind, cv.text.value) });
    pvSetStatus("Opened in your browser");
  } catch (err) { pvSetStatus("Couldn't open it: " + err, true); }
}
const PV_EXT = { html: "html", svg: "svg", python: "py", javascript: "js", mermaid: "mmd" };
async function pvSaveImage() {
  const src = pv.block?.src || "";
  const name = pv.block?.name || "picture";
  try {
    const m = src.match(/^data:image\/[\w.+-]+;base64,(.*)$/);
    if (invoke && m) { await invoke("preview_save_image", { name: name.replace(/\.\w{2,5}$/, ""), data: m[1] }); return; }
    const a = document.createElement("a");
    a.href = src; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  } catch (err) { alert("Couldn't save: " + err); }
}
function pvCloseMenu() { document.querySelector(".pv-menu")?.remove(); }
/** canvas.js Download: true when the preview handled it. */
function pvDownload(btn) {
  const k = pv.kind;
  if (!k || k === "markdown") return false;
  if (k === "image") { pvSaveImage(); return true; }
  const code = cv.text.value;
  const save = async (name, text) => { try { await saveText(name, text); } catch (err) { alert("Couldn't save: " + err); } };
  if (k === "react" || k === "mermaid") {
    if (document.querySelector(".pv-menu")) { pvCloseMenu(); return true; }
    const menu = document.createElement("div");
    menu.className = "menu pv-menu";
    menu.setAttribute("role", "menu");
    const srcExt = k === "mermaid" ? "mmd" : pv.block?.lang === "tsx" ? "tsx" : "jsx";
    const item = (name, sub, run) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "menu-item";
      b.setAttribute("role", "menuitem");
      b.innerHTML = '<span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span>';
      b.querySelector(".mi-name").textContent = name;
      b.querySelector(".mi-sub").textContent = sub;
      b.onclick = () => { pvCloseMenu(); run(); };
      menu.appendChild(b);
    };
    item(`Code (.${srcExt})`, k === "mermaid" ? "The diagram's text" : "The React component", () => save(`${pvFileBase()}.${srcExt}`, code));
    item("Web page (.html)", "Opens in any browser, works offline", async () => {
      try { await save(`${pvFileBase()}.html`, await pvStandalone(k, code)); } catch (err) { alert("Couldn't save: " + err); }
    });
    cv.panel.appendChild(menu);
    const r = btn?.getBoundingClientRect?.();
    const pr = cv.panel.getBoundingClientRect();
    if (r && r.width) { menu.style.top = `${r.bottom - pr.top + 6}px`; menu.style.right = `${Math.max(8, pr.right - r.right)}px`; }
    setTimeout(() => document.addEventListener("click", function off(e) { if (!menu.contains(e.target)) { pvCloseMenu(); document.removeEventListener("click", off, true); } }, true));
    return true;
  }
  save(`${pvFileBase()}.${PV_EXT[k] || "txt"}`, code);
  return true;
}

// ---------------- Python download ----------------
async function pvPyRefresh() {
  try {
    if (invoke) Object.assign(pv.py, await invoke("pyodide_info"));
    else if (WEB) pv.py.installed = (await fetch(pvBase() + "py/pyodide.js")).ok;
  } catch { /* leave as is */ }
  pvPySettings();
}
const pvMB = (b) => Math.max(1, Math.round(b / 1e6));
function pvPyOffer() {
  const box = document.createElement("div");
  box.className = "pv-offer";
  const p = document.createElement("p");
  p.className = "pv-offer-line";
  const sub = document.createElement("p");
  sub.className = "m-sub";
  box.append(p, sub);
  if (!invoke) {
    p.textContent = "Running Python needs the New Horizon app.";
    sub.textContent = "Download Python there once (Settings), then it works here too.";
  } else if (pv.py.downloading) {
    p.textContent = `Downloading Python… ${pvMB(pv.py.received)} of about ${pvMB(pv.py.size)} MB`;
    const bar = document.createElement("div");
    bar.className = "pv-progress";
    bar.innerHTML = "<div></div>";
    bar.firstChild.style.width = `${Math.min(100, (100 * pv.py.received) / pv.py.size)}%`;
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "btn-outline small";
    stop.textContent = "Cancel";
    stop.onclick = () => invoke("pyodide_cancel");
    box.insertBefore(bar, sub);
    sub.textContent = "It stays on this computer and works offline after this.";
    box.appendChild(stop);
  } else {
    p.textContent = `Download Python (about ${pvMB(pv.py.size)} MB) to run code`;
    sub.textContent = pv.py.error || "One time. It stays on this computer and works offline after this. Includes numpy and matplotlib.";
    sub.classList.toggle("m-warn", !!pv.py.error);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "btn-primary small";
    go.textContent = "Download Python";
    go.onclick = () => pvPyDownload();
    box.appendChild(go);
  }
  pvEl.view.innerHTML = "";
  pvEl.view.appendChild(box);
}
async function pvPyDownload() {
  if (!invoke || pv.py.downloading) return;
  pv.py.downloading = true;
  pv.py.error = "";
  pvPyUpdate();
  try { await invoke("pyodide_download"); }
  catch (err) { pv.py.error = String(err) === "Download stopped" ? "" : "The download didn't finish: " + err; }
  pv.py.downloading = false;
  await pvPyRefresh();
  pvPyUpdate();
}
function pvPyUpdate() {
  pvPySettings();
  if (pv.kind === "python" && pv.tab === "preview" && !cv.panel.hidden) {
    if (pv.py.installed) { if (!pv.frame) pvRender(); }
    else pvPyOffer();
  }
}
listen?.("pyodide-progress", (e) => {
  const d = e.payload || {};
  pv.py.received = d.received || 0;
  if (d.total) pv.py.size = d.total;
  if (d.stage === "downloading") pv.py.downloading = true;
  pvPyUpdate();
});

// ---------------- Settings: Preview and running code ----------------
(() => {
  const panel = document.querySelector("#settings-panel .panel");
  if (!panel) return;
  const sec = document.createElement("section");
  sec.className = "set-section pv-settings";
  sec.innerHTML = `
    <h3 class="set-head">Preview and running code</h3>
    <label class="switch-row"><input id="pv-auto" type="checkbox"> <span><strong>Open the preview by itself</strong> when an answer has a web page, picture, diagram or Python code. It runs locked away from your files and the internet.</span></label>
    <div id="pv-py-row" class="row" hidden>
      <span id="pv-py-text" class="m-sub"></span>
      <span class="grow"></span>
      <button id="pv-py-get" type="button" class="btn-outline small">Download</button>
      <button id="pv-py-del" type="button" class="btn-outline small danger" hidden>Delete</button>
    </div>`;
  panel.appendChild(sec);
  $("pv-auto").checked = pvPrefs.auto;
  $("pv-auto").onchange = (e) => { pvPrefs.auto = e.target.checked; pvSavePrefs(); };
  $("pv-py-get").onclick = () => pvPyDownload();
  $("pv-py-del").onclick = async () => {
    if (!confirm("Delete Python? You can download it again any time.")) return;
    try { await invoke("pyodide_delete"); } catch (err) { alert(String(err)); }
    pvPyRefresh().then(pvPyUpdate);
  };
  $("open-settings")?.addEventListener("click", () => pvPyRefresh());
})();
function pvPySettings() {
  const row = $("pv-py-row");
  if (!row) return;
  row.hidden = !invoke;
  if (!invoke) return;
  const py = pv.py;
  $("pv-py-text").textContent = py.installed ? "Python for running code: ready (works offline)"
    : py.downloading ? `Python for running code: downloading, ${pvMB(py.received)} of about ${pvMB(py.size)} MB`
    : `Python for running code: not downloaded (about ${pvMB(py.size)} MB)`;
  $("pv-py-get").hidden = py.installed || py.downloading;
  $("pv-py-del").hidden = !py.installed;
}

// ---------------- opening by itself when an answer ends ----------------
const pvPrevAfterSend = window.nhAfterSend;
window.nhAfterSend = (text) => {
  pvPrevAfterSend?.(text);
  pv.ask = null;
  if (!pvPrefs.auto || mode === "work" || window.matchMedia?.("(max-width: 860px)")?.matches) return; // narrow windows: "Open preview" under the answer
  const i = current.items.length - 1;
  const it = current.items[i];
  if (!it || it.role !== "assistant" || !it.content) return;
  const key = `${current.id}:${i}`;
  if (pv.seen.has(key)) return;
  pv.seen.add(key);
  const blocks = pvChatBlocks().filter((b) => b.key.startsWith(key + ":") && PV_AUTO.includes(b.kind));
  if (blocks.length) pvOpen(blocks[blocks.length - 1]);
};

// ---------------- "make me a horse": a hint for the small models ----------------
// New Horizon Pro and Ultra read this in the system message (main.js CHAT_SYSTEM). The small models
// ignore system messages, so they get a short hint on the question itself, only when it asks for a picture.
const PV_VISUAL = /\b(draw|sketch|paint|illustrate)\b|\b(make|create|build|design|generate|code|show)\b[^.?!\n]{0,40}\b(picture|image|drawing|svg|logo|icon|horse|cat|dog|bird|fish|animal|house|tree|flower|car|robot|face|sun|star|scene|landscape|web ?page|website|landing page|page|game|animation|chart|graph|diagram|flowchart|button|clock|calculator|ui)s?\b/i;
const PV_NOT_VISUAL = /\b(story|poem|essay|email|letter|summary|recipe|list|plan|speech|song|joke)\b/i;
window.nhPreviewNote = () => {
  if (engine.tools) return "";
  let q = "";
  for (let i = current.items.length - 1; i >= 0; i--) if (current.items[i].role === "user") { q = current.items[i].content || ""; break; }
  // 0.8 (graph.js): the graph of a function is drawn from a ```graph block, not a picture.
  const formula = /\b(y|f\s*\(\s*x\s*\))\s*=|\bx\s*\^|\b(sin|cos|tan|log|ln|sqrt)\s*\(?\s*x\b/i.test(q);
  if ((/\b(graph|plot|sketch|draw)\b/i.test(q) && formula) || (/\b(graph|plot)\b[^.?!\n]{0,30}\b(parabola|function|equation|curve)\b/i.test(q) && !/\bchart\b|\d+\s*,\s*\w+\s+\d+/i.test(q))) {
    return "Show the graph in a ```graph block with one equation per line, like: y = x^2 - 3x + 2";
  }
  return PV_VISUAL.test(q) && !PV_NOT_VISUAL.test(q) ? "Answer with one complete ```svg or ```html code block that draws it, with no outside files." : "";
};

// ---------------- run_code: a tool for New Horizon Pro, Ultra and other models with tools ----------------
function pvWantsCode(text) {
  const t = String(text || "");
  return /\b(calculate|compute|how (many|much|long)|sum|total|average|mean|median|standard deviation|variance|percent(age)?|interest|convert|prime|factorial|fibonacci|square root|sqrt|probability|statistic|equation|solve|integral|derivative|matrix|sort|count|days? (between|until|since)|run (this|the|my) code|execute|csv|data|spreadsheet|table|plot|chart|graph|regex|simulate)\b/i.test(t) ||
    /\d\s*[-+*/^%×÷]\s*\d/.test(t) || /\d{4,}/.test(t) ||
    (typeof attachments !== "undefined" && attachments.some((f) => /\.(csv|tsv|json|xlsx?)$/i.test(f.name || "")));
}
function pvToolDef() {
  const langs = pv.py.installed ? ["python", "javascript"] : ["javascript"];
  return {
    name: "run_code",
    description: "Run a short program in a locked sandbox (no internet, no files) and get what it prints and the value of its last line. " +
      "Use it for exact math, counting, dates, unit conversions and data work instead of guessing. Print the values you need. " +
      (pv.py.installed ? "Python has numpy and matplotlib." : "Only JavaScript is available (Python isn't downloaded on this computer)."),
    parameters: { type: "object", properties: { language: { type: "string", enum: langs }, code: { type: "string", description: "The program" } }, required: ["language", "code"] },
  };
}
nhSenders.push((text) => { pv.ask = text; return null; }); // remembers the question; sends nothing itself
const pvPrevExtra = window.nhExtraTools;
window.nhExtraTools = () => {
  const list = [...(pvPrevExtra?.() || [])];
  // Offered when switched on, and (to keep everyday chats streaming) only for questions that look like math or data.
  if (invoke && engine.tools && pvPrefs.runTool && (pv.ask === null || pvWantsCode(pv.ask))) list.push(pvToolDef());
  return list;
};
const pvPrevMenu = window.nhToolsMenu;
window.nhToolsMenu = (row, can) => {
  pvPrevMenu?.(row, can);
  if (!invoke) return;
  row("Run code", "Runs Python or JavaScript in a locked box for exact math and data questions. No internet, no files.", pvPrefs.runTool, (v) => {
    pvPrefs.runTool = v;
    pvSavePrefs();
  }, !can);
};
window.nhToolHandlers = {
  ...(window.nhToolHandlers || {}),
  run_code: {
    describe: (args) => [/^py/i.test(args.language || "") ? "Ran Python code" : "Ran JavaScript code", String(args.code || "").replace(/\s+/g, " ").slice(0, 120)],
    async run(args) {
      const lang = /^py/i.test(args.language || "") ? "python" : /^(js|javascript|node)$/i.test(args.language || "") ? "javascript" : null;
      if (!lang) return "Use language python or javascript.";
      if (lang === "python" && !pv.py.installed) return "Python isn't downloaded on this computer. Use javascript instead, or tell the user they can download Python in Settings, under Preview and running code.";
      const code = String(args.code || "");
      if (!code.trim()) return "No code was given.";
      if (code.length > 20000) return "That program is too long. Keep it under 20,000 characters.";
      return pvReport(await pvRun(lang, code, "tool"), lang);
    },
  },
};

// ---------------- for other parts of the app ----------------
window.NHPreview = {
  blocks: pvBlocks,
  kind: pvKind,
  open: (b) => pvOpen(b),
  /** Show a picture in the panel (for example one made by an image model). src: a data: or blob: address. */
  showImage(src, name) {
    if (!src) return;
    openCanvas({ text: "", code: false, lang: "", preview: { kind: "image", src: String(src), name: name || "Picture" }, tab: "preview" });
  },
  run: (lang, code) => pvRun(lang === "python" ? "python" : "javascript", code, "tool"),
  build: pvBuild,
  opened: pvOpened,
  closed: pvClosed,
  changed: pvChanged,
  download: pvDownload,
};
pvPyRefresh();
