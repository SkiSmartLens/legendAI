// New Horizon Imagine: makes pictures on this computer (imagegen.rs, stable-diffusion.cpp + Z-Image-Turbo).
// An optional download shown in the model picker beside the chat models; it never replaces the chat model.
// Ask for a picture in chat ("draw a realistic horse", "make an image of ..."), choose Tools → Make an image,
// or, with New Horizon Pro or Ultra, switch on "Make pictures" in the Tools menu (a make_image tool).
// Loaded after main.js and assist.js and uses their globals (invoke, listen, els, current, nhSenders, ...).

const IMG = {
  info: null,          // image_model_info: name, base, params, size, installed, files, ...
  downloading: false,
  error: null,
  live: null,          // where progress goes while a picture is made: { set(text) }
  cache: new Map(),    // picture file -> full-size data URL (the newest few)
};
const IMG_TOOL_KEY = "legend-ai-imagine-tool";
let imgTool = (() => { try { return localStorage.getItem(IMG_TOOL_KEY) === "on"; } catch { return false; } })();

async function imgLoadInfo() {
  if (!invoke) return null;
  try { IMG.info = await invoke("image_model_info"); } catch { IMG.info = null; }
  return IMG.info;
}
const imgReady = () => !!IMG.info?.installed;
const imgName = () => IMG.info?.name || "New Horizon Imagine";
const imgSize = () => fmtGB(IMG.info?.size || 6.7e9);

/** Bytes downloaded so far, over the three files (from main.js's download-progress events). */
function imgReceived() {
  if (!IMG.info) return 0;
  return IMG.info.files.reduce((t, f) => {
    if (f.installed) return t + f.size;
    const d = downloads[`imagine-${f.role}`];
    return t + (d && d.stage !== "error" ? Math.min(d.received, f.size) : f.partial || 0);
  }, 0);
}
const imgPct = () => Math.min(100, Math.round((imgReceived() / (IMG.info?.size || 1)) * 100));
const imgChecking = () => IMG.info?.files.some((f) => downloads[`imagine-${f.role}`]?.stage === "checking");

async function imgDownload() {
  if (!invoke || IMG.downloading) return;
  IMG.downloading = true;
  IMG.error = null;
  refreshModelViews();
  try {
    await invoke("image_model_download");
  } catch (err) {
    IMG.error = String(err);
  }
  IMG.downloading = false;
  await imgLoadInfo();
  refreshModelViews();
}
const imgPause = () => invoke?.("cancel_download", { id: "imagine" });
async function imgRemove() {
  if (!confirm(`Remove ${imgName()} from your computer? Pictures you made stay. You can download it again later.`)) return;
  try { await invoke("image_model_delete"); } catch (err) { alert(err); }
  await imgLoadInfo();
  refreshModelViews();
}

// ---------------- the model picker (models panel and the model menu) ----------------
function imgPanelCard(list) {
  const m = IMG.info;
  if (!m) return;
  const head = document.createElement("p");
  head.className = "menu-label img-label";
  head.textContent = "For pictures";
  const card = document.createElement("div");
  card.className = "model-card img-card";
  const info = document.createElement("div");
  info.innerHTML = `<p class="m-name"></p><p class="m-sub"></p>`;
  info.querySelector(".m-name").textContent = m.name + (m.installed ? " · downloaded" : "");
  info.querySelector(".m-name").after(baseLine(m, "m-base"));
  info.querySelector(".m-sub").textContent = `${m.detail} · ${fmtGB(m.size)} download · for computers with ${m.min_ram_gb} GB or more`;
  info.appendChild(memoryLine(m));
  if (ramGb && m.min_ram_gb > ramGb) {
    const w = document.createElement("p");
    w.className = "m-warn";
    w.textContent = `This computer has ${ramGb} GB. Pictures may be very slow or fail.`;
    info.appendChild(w);
  }
  if (IMG.downloading) {
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.innerHTML = "<div></div>";
    bar.firstChild.style.width = imgPct() + "%";
    const p = document.createElement("p");
    p.className = "m-sub";
    p.textContent = imgChecking() ? "Checking the download…" : `${fmtGB(imgReceived())} of ${fmtGB(m.size)}`;
    info.append(bar, p);
  } else if (IMG.error && !m.installed) {
    const p = document.createElement("p");
    p.className = "m-warn";
    p.textContent = IMG.error;
    info.appendChild(p);
  }
  const actions = document.createElement("div");
  actions.className = "m-actions";
  const btn = (label, cls, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = cls; b.textContent = label; b.onclick = fn;
    actions.appendChild(b);
  };
  if (!m.installed && !IMG.downloading) btn(m.partial ? "Resume download" : "Download", "btn-primary small", imgDownload);
  if (IMG.downloading && !imgChecking()) btn("Pause", "btn-outline small", imgPause);
  if (m.installed) btn("Make a picture", "btn-primary small", () => { els.modelsPanel.hidden = true; imgArm(); });
  if (m.installed && !m.busy) btn("Remove", "btn-outline small", imgRemove);
  card.append(info, actions);
  list.append(head, card);
}

function imgMenuItem(box) {
  const m = IMG.info;
  if (!m) return;
  const sep = document.createElement("p");
  sep.className = "menu-label img-label";
  sep.textContent = "For pictures";
  const b = document.createElement("button");
  b.type = "button";
  b.className = "menu-item img-item";
  b.setAttribute("role", "menuitem");
  b.innerHTML = `<span class="check"></span><span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span><span class="mi-tag"></span>`;
  b.querySelector(".mi-name").textContent = m.name;
  b.querySelector(".mi-name").after(baseLine(m, "mi-base"));
  b.querySelector(".mi-sub").textContent = m.detail;
  b.querySelector(".mi-text").appendChild(memoryLine(m));
  b.querySelector(".mi-tag").textContent = IMG.downloading ? `${imgPct()}%` : m.installed ? "Make a picture" : `Download · ${fmtGB(m.size)}`;
  b.onclick = () => {
    closeMenu();
    if (IMG.downloading) openModels();
    else if (!m.installed) imgDownload();
    else imgArm();
  };
  box.append(sep, b);
}

window.NHImagine = {
  /** main.js calls this at the end of the model menu ("menu") and the models panel ("panel"). */
  cards(box, where) {
    if (!invoke || !IMG.info) return;
    if (where === "panel") imgPanelCard(box); else imgMenuItem(box);
  },
};

// ---------------- noticing a picture request ----------------
const IMG_GENERIC = "picture|image|pic|photo|photograph|drawing|painting|illustration|sketch|portrait|wallpaper|artwork|poster|logo|icon|render";
const IMG_NOT_A_SUBJECT = /^(out|up|on|from|in|conclusions?|attention|lots|a (plan|comparison|parallel|distinction|line|conclusion|blank)|the (line|conclusion|curtains))\b/i;
// Math to draw (a graph, a chart): the graph tools do it. Not used after "a picture of", and only clear
// math phrases, since a table, a plot of land or a snowy slope are pictures.
const IMG_MATH = /^(?:an? |the |my )?(?:graphs?|charts?|number lines?|parabolas?|functions?|equations?|axes|diagram of|venn diagram|histogram|box plot|scatter ?plot|free[- ]body diagram|unit circle|plots? of (?:y\b|f\b|x\b|[\d(|-]|(?:sin|cos|tan|ln|log|sqrt|abs|e\^)|the (?:function|equation|data|points|graph))|tables? of values|slope fields?|the slope of)\b|^(?:y|f\s*\(\s*x\s*\))\s*=/i;

/**
 * The picture description in a message that asks for a picture, or null.
 * "draw a realistic horse" → "a realistic horse"; "make an image of a red fox in snow" → "a red fox in snow";
 * "can you paint me a lighthouse at dusk?" → "a painting of a lighthouse at dusk".
 * Questions about pictures ("how do I draw a horse", "make this image smaller") are not requests.
 */
function imgRequest(text) {
  let t = String(text || "").trim();
  if (!t || t.length > 600 || /\n\s*\n/.test(t)) return null;
  t = t.replace(/^(hey|hi|hello|ok|okay|so|now)\b[,!.\s]*/i, "").replace(/^(new horizon|nh)[,:\s]+/i, "");
  const polite = t.replace(/^(please\s+)?(can|could|would|will)\s+you\s+(please\s+)?/i, "");
  const asked = polite !== t; // "can you draw ...?" is a request; "Paint my room blue?" is a question
  t = polite.replace(/^please\s+/i, "").replace(/^(let'?s|lets)\s+/i, "");
  const wantless = t.replace(/^i\s*(?:'d| would)?\s*(want|need|like)\s+(you\s+to\s+)?/i, "");
  if (wantless !== t) {
    // "I'd like a picture of a fox" reads like "make a picture of a fox".
    t = /^(an?|some|one)\s/i.test(wantless) ? "make " + wantless : wantless;
  }
  if (/\?\s*$/.test(t) && !asked) return null;
  const clean = (s) => s.replace(/\s*(,?\s*please)?\s*[.!?]*\s*$/i, "").trim();
  // "draw / paint / sketch / illustrate (me) <subject>"
  let m = t.match(/^(draw|paint|sketch|illustrate)\s+(?:me\s+|us\s+|for\s+me\s+)?(.+)$/is);
  if (m) {
    let subject = clean(m[2]);
    const inner = subject.match(new RegExp(`^(?:an?|the|some)\\s+(?:${IMG_GENERIC})s?\\s+(?:of|showing)\\s+(.+)$`, "is"));
    if (inner) subject = inner[1];
    if (!subject || IMG_NOT_A_SUBJECT.test(subject) || (!inner && IMG_MATH.test(subject)) || subject.split(/\s+/).length > 120) return null;
    if (/\b(realistic|photo|photograph|photorealistic|lifelike)\b/i.test(subject)) return subject;
    const style = { draw: "a drawing of", paint: "a painting of", sketch: "a pencil sketch of", illustrate: "an illustration of" }[m[1].toLowerCase()];
    return `${style} ${subject}`;
  }
  // "make / create / generate / show me (a) (realistic) picture|photo|... of|showing|for <subject>"
  m = t.match(new RegExp(`^(?:make|create|generate|produce|render|design|give|show|paint|draw)\\s+(?:me\\s+|us\\s+)?(an?|the|some|one|another)?\\s*((?:[\\w-]+\\s+){0,3}?)(${IMG_GENERIC})s?\\b\\s*(of|showing|that shows|with|for|where|about|:)\\s*(.+)$`, "is"));
  if (!m) return null;
  const [, article, adj, noun, link, rest] = m;
  const subject = clean(rest);
  if (!subject || /^(this|that|it|these|those)\b/i.test(subject) && !/\s/.test(subject)) return null;
  if (/^(picture|image|pic)$/i.test(noun)) return adj.trim() ? `${subject}, ${adj.trim()}` : subject;
  const what = `${adj}${noun.toLowerCase()}`.trim();
  return `${article && !/^(the|one|another)$/i.test(article) ? article.toLowerCase() : /^[aeiou]/i.test(what) ? "an" : "a"} ${what} ${link === ":" ? "of" : link.toLowerCase()} ${subject}`;
}

// ---------------- making a picture in the chat ----------------
function imgStatus(p) {
  if (p.stage === "steps" && p.step > 0) return `Making your picture… step ${p.step} of ${p.steps}`;
  if (p.stage === "steps") return "Making your picture…";
  if (p.stage === "finishing") return "Finishing your picture…";
  return "Getting ready to make your picture…";
}
if (listen) listen("image-progress", (e) => IMG.live?.set(imgStatus(e.payload || {})));

/** A small copy kept in the saved chat (the full picture stays in the app's pictures folder). */
function imgThumb(src) {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (v) => { clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(""), 3000);
    img.onload = () => {
      try {
        const s = 160 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * s));
        c.height = Math.max(1, Math.round(img.naturalHeight * s));
        const g = c.getContext("2d");
        if (!g) return done("");
        g.drawImage(img, 0, 0, c.width, c.height);
        done(c.toDataURL("image/jpeg", 0.8));
      } catch { done(""); }
    };
    img.onerror = () => done("");
    img.src = src;
  });
}
function imgRemember(file, data) {
  IMG.cache.delete(file);
  IMG.cache.set(file, data);
  while (IMG.cache.size > 12) IMG.cache.delete(IMG.cache.keys().next().value);
}
const imgFileName = (prompt) => (String(prompt).replace(/[^\w\s-]/g, "").trim().slice(0, 48) || "New Horizon picture");

/** Makes the picture (the Stop button stops it) and returns the saved-chat record, or throws. */
async function imgMake(prompt) {
  const stop = () => invoke("image_cancel").catch(() => {});
  const signal = abort?.signal;
  signal?.addEventListener("abort", stop);
  try {
    const r = await invoke("image_generate", { prompt });
    imgRemember(r.file, r.data);
    window.NHPreview?.showImage?.(r.data, imgFileName(prompt) + ".png");
    return { file: r.file, prompt, seed: r.seed, width: r.width, height: r.height, thumb: await imgThumb(r.data) };
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

async function imgSend(text, prompt, opts = {}) {
  if (!opts.reuse) {
    const files = attachments.slice();
    clearAttachment();
    startTurn(text, files);
  }
  const q = nhLastQuestion();
  if (q) { q.imagine = prompt; q.imagineText = q.content; if (opts.direct) q.imagineDirect = true; }
  const a = nhStartAnswer("Getting ready to make your picture…");
  const who = a.row.querySelector(".who");
  if (who) who.textContent = imgName();
  IMG.live = { set: (s) => { const span = a.bubble.querySelector(".waiting-line > span:last-child"); if (span) span.textContent = s; } };
  try {
    const picture = await imgMake(prompt);
    current.items.push({ ts: Date.now(), role: "assistant", content: "Here is your picture.", model: imgName(), picture });
  } catch (err) {
    const msg = String(err).includes("Stopped") ? "Stopped. No picture was made." : String(err).replace(/^Error:\s*/, "");
    current.items.push({ ts: Date.now(), role: "assistant", content: msg, model: imgName() });
  } finally {
    IMG.live = null;
    nhEndAnswer(a);
  }
}

/** The picture model isn't downloaded: say so and offer it (with its size). */
async function imgOffer(text, opts = {}) {
  if (!opts.reuse) {
    const files = attachments.slice();
    clearAttachment();
    startTurn(text, files);
  }
  current.items.push({
    ts: Date.now(),
    role: "assistant", model: modelName(), imagineOffer: true,
    content: `I can make pictures on this computer with ${imgName()}. It's a separate download of ${imgSize()} and it doesn't replace the chat model. Download it, then ask me again.`,
  });
}

function imgArm() {
  nhArm({ id: "imagine", label: "Make an image", placeholder: "Describe the picture you want…" });
}

nhSenders.push((text, opts = {}) => {
  if (!invoke || !IMG.info) return null;
  if (opts.imagine) return () => imgSend(text, opts.imagine);
  if (nhNext.mode?.id === "imagine") {
    nhDisarm();
    return imgReady() ? () => imgSend(text, text, { direct: true }) : () => imgOffer(text);
  }
  // Try again (same words: the same description, a new picture) and Edit of an earlier picture request.
  const q = opts.reuse ? nhLastQuestion() : null;
  if (q?.imagine && q.imagineText === text && imgReady()) return () => imgSend(text, q.imagine, { reuse: true, direct: q.imagineDirect });
  if (q?.imagineDirect) return imgReady() ? () => imgSend(text, text, { reuse: true, direct: true }) : null;
  const prompt = imgRequest(text);
  if (!prompt) return null;
  return imgReady() ? () => imgSend(text, prompt, { reuse: !!opts.reuse }) : () => imgOffer(text, { reuse: !!opts.reuse });
});

// ---------------- showing pictures in the chat ----------------
function imgActionButton(actions, label, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = () => fn(b);
  actions?.appendChild(b);
  return b;
}

function imgDecorate(bubble, pic) {
  const fig = document.createElement("figure");
  fig.className = "nh-picture";
  const img = document.createElement("img");
  img.alt = pic.prompt;
  if (pic.width && pic.height) { img.width = pic.width; img.height = pic.height; }
  img.src = IMG.cache.get(pic.file) || pic.thumb || "";
  if (!IMG.cache.has(pic.file) && invoke) {
    invoke("image_read", { file: pic.file })
      .then((d) => { imgRemember(pic.file, d); img.src = d; })
      .catch(() => {
        const note = document.createElement("p");
        note.className = "nh-picture-note";
        note.textContent = pic.thumb ? "Only a small copy is left: the picture was removed from this computer." : "This picture is no longer on this computer.";
        fig.appendChild(note);
      });
  }
  const open = () => window.NHPreview?.showImage?.(img.src, imgFileName(pic.prompt) + ".png");
  if (window.NHPreview?.showImage) {
    img.classList.add("can-open"); img.title = "Open in the side panel"; img.onclick = open;
    // Also from the keyboard: the picture is a button (the caption below still says what it shows).
    img.tabIndex = 0; img.setAttribute("role", "button");
    img.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  }
  const cap = document.createElement("figcaption");
  cap.textContent = pic.prompt;
  fig.append(img, cap);
  bubble.appendChild(fig);

  const actions = bubble.parentElement?.querySelector(".msg-actions");
  imgActionButton(actions, "Save", async (b) => {
    try {
      if (await invoke("image_save", { file: pic.file, name: imgFileName(pic.prompt) })) {
        b.textContent = "Saved";
        setTimeout(() => { b.textContent = "Save"; }, 1500);
      }
    } catch (err) {
      b.textContent = "Couldn't save";
      b.title = String(err);
      setTimeout(() => { b.textContent = "Save"; }, 2000);
    }
  });
  imgActionButton(actions, "Make another", () => {
    if (busy || !imgReady()) return;
    send("Make another one", { imagine: pic.prompt });
  });
  if (window.NHPreview?.showImage) imgActionButton(actions, "Open in panel", open);
}

function imgOfferDecorate(bubble) {
  if (imgReady()) return;
  const box = document.createElement("div");
  box.className = "img-offer";
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-primary small";
  b.textContent = IMG.downloading ? `Downloading… ${imgPct()}%` : `Download ${imgName()} (${imgSize()})`;
  b.disabled = IMG.downloading;
  b.onclick = () => { imgDownload(); openModels(); };
  box.appendChild(b);
  bubble.appendChild(box);
}

nhDecorators.push((bubble, item) => {
  if (item.picture) imgDecorate(bubble, item.picture);
  else if (item.imagineOffer) imgOfferDecorate(bubble);
});

// ---------------- Tools menu: "Make an image" for the next message ----------------
nhMenuEntries.push({
  id: "imagine",
  name: "Make an image",
  get sub() {
    if (imgReady()) return "Describe a picture and it's made on this computer.";
    if (IMG.downloading) return `${imgName()} is downloading (${imgPct()}%).`;
    return `Needs ${imgName()}, a ${imgSize()} download.`;
  },
  show: () => !!invoke && !!IMG.info,
  run: () => (imgReady() ? imgArm() : openModels(`Download ${imgName()} to make pictures on this computer. It doesn't replace your chat model.`)),
});

// ---------------- New Horizon Pro and Ultra: a make_image tool (off unless switched on) ----------------
const IMG_TOOL = {
  name: "make_image",
  description: "Make a picture on the user's computer from a description and show it to them. Use it when the user asks for a picture, " +
    "drawing, photo, painting or illustration. Write the description in English: the subject, setting, style, colors and lighting.",
  parameters: { type: "object", properties: { prompt: { type: "string", description: "What the picture shows, in detail" } }, required: ["prompt"] },
};
{
  const before = window.nhExtraTools;
  window.nhExtraTools = () => [...(before?.() || []), ...(invoke && imgTool && imgReady() && engine.tools ? [IMG_TOOL] : [])];
  const menuBefore = window.nhToolsMenu;
  window.nhToolsMenu = (row, can) => {
    menuBefore?.(row, can);
    if (!invoke || !imgReady()) return;
    row("Make pictures", `Lets ${modelName()} make a picture with ${imgName()} when you ask for one. Pictures take a few minutes on most computers.`, imgTool, (v) => {
      imgTool = v;
      try { localStorage.setItem(IMG_TOOL_KEY, v ? "on" : "off"); } catch { /* full */ }
    }, !can);
  };
  window.nhToolHandlers = window.nhToolHandlers || {};
  window.nhToolHandlers.make_image = {
    describe: (args) => ["Made a picture", `"${String(args.prompt || "").slice(0, 120)}"`],
    async run(args) {
      const prompt = String(args.prompt || "").trim();
      if (!prompt) return "No description was given.";
      if (!imgReady()) return `${imgName()} isn't downloaded. Tell the user they can download it in the model menu.`;
      const chat = current; // the chat that asked: the picture goes there, whatever chat is open when it's done
      const card = [...els.messages.querySelectorAll(".tool")].pop();
      const status = document.createElement("p");
      status.className = "nh-picture-status";
      status.textContent = imgStatus({});
      card?.appendChild(status);
      IMG.live = { set: (s) => { status.textContent = s; } };
      try {
        const picture = await imgMake(prompt);
        imgLand(chat, picture);
        status.textContent = "Done. The picture is shown below.";
        return "The picture is made and is shown to the user in the chat, just above your reply. In one short sentence, tell them it's ready. Don't describe a link or a file.";
      } catch (err) {
        status.textContent = String(err);
        return "The picture couldn't be made: " + err;
      } finally {
        IMG.live = null;
      }
    },
  };
  /**
   * A picture the tool made goes into its own chat as its own message as soon as it's made, and is
   * saved (n-fixes). It used to wait for the end of the answer, which never came for an answer stopped
   * by opening another chat, so the picture was lost. Added once the tool's step is in the chat (the
   * main.js tool loop adds it when run() returns), so it shows under "Made a picture". The page shows
   * it when the answer ends (send() draws the chat), at once if the answer already ended, or when
   * that chat is opened.
   */
  function imgLand(chat, picture) {
    setTimeout(() => {
      chat.items.push({ ts: Date.now(), role: "assistant", content: "Here is your picture.", model: imgName(), picture });
      saveChats();
      if (chat === current && !busy) render(); // the answer already ended (Stop): show it now
    }, 0);
  }
}

// The models panel and menu show the card once its facts are in.
if (invoke) {
  imgLoadInfo().then(() => { try { refreshModelViews(); } catch { /* page still starting */ } });
  listen?.("download-progress", (e) => {
    const id = String(e.payload?.id || "");
    if (id === "imagine" && e.payload.stage === "done") imgLoadInfo().then(() => refreshModelViews());
  });
}
