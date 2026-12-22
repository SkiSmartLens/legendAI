// Pictures in chats: attach a screenshot or a photo (the + button, drag and drop, or paste) and ask
// about it. New Horizon Pro and Ultra can see pictures once their picture reader (the model's vision
// projector, about 0.6 GB) is downloaded; the engine then starts with --mmproj (vision.rs) and
// engine.vision is true. Pictures are made smaller here before they are sent, and go to the engine
// as OpenAI-style image_url parts. Loaded after main.js and uses its globals (engine, models, mode,
// els, invoke, listen, renderAttachments, updateSend, useModel, queueDownloads, waitForEngine).
(() => {
  const MAX_IMAGES = 4;               // pictures on one message
  const LONG_SIDE = 1280;             // longest side sent to the model, in pixels
  const MAX_PIXELS = 1_000_000;       // and at most about a megapixel (about 1,000 tokens each)
  const THUMB = 160;                  // the small copy kept with the chat
  const KEEP_RECENT = 2;              // questions whose pictures are sent again with each new question
  const MAX_BYTES = 40 * 1024 * 1024;
  const IMG_TYPE = /^image\/(png|jpe?g|webp|gif|bmp)$/i;
  const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
  const NAMES = { pro: "New Horizon Pro", ultra: "New Horizon Ultra", titan: "New Horizon Titan", coder: "New Horizon Coder" };

  let pending = [];                   // [{id, name, thumb}] waiting to be sent
  const full = new Map();             // id -> resized picture (data URL), kept for this session only
  let note = "";                      // a short message under the pictures
  let info = null;                    // vision_info: which models have their picture reader
  let job = null;                     // {model, pct, error} while a picture reader downloads
  let afterModel = null;              // model to fetch a picture reader for once its own download ends

  const isImage = (f) => (f.type ? IMG_TYPE.test(f.type) : IMG_EXT.test(f.name || ""));
  const nameOf = (id) => models.find((m) => m.id === id)?.name || NAMES[id] || "New Horizon";
  const projector = (id) => info?.projectors?.find((p) => p.model === id);
  const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;
  const canSee = () => !!engine.vision || !!window.NHRoute?.couldSee?.(); // 0.8: a cloud model may take the pictures (router.js)

  async function refreshInfo() {
    if (!invoke) return;
    try { info = await invoke("vision_info"); } catch { /* older backend */ }
  }

  // ---------- making pictures smaller ----------
  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }
  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file); } catch { /* fall back to an <img> */ }
    }
    const url = await readAsDataUrl(file);
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("unreadable"));
      img.src = url;
    });
  }
  /** Draws the picture at most `side` pixels long (and `pixels` in all) as a JPEG data URL. */
  function shrink(src, side, pixels, quality) {
    const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
    if (!w0 || !h0) throw new Error("unreadable");
    const s = Math.min(1, side / Math.max(w0, h0), Math.sqrt(pixels / (w0 * h0)));
    const w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(h0 * s));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; // see-through screenshots get a white background
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    return c.toDataURL("image/jpeg", quality);
  }
  async function prepareImage(file) {
    const src = await decode(file);
    const url = shrink(src, LONG_SIDE, MAX_PIXELS, 0.88);
    const thumb = shrink(src, THUMB, THUMB * THUMB, 0.7);
    src.close?.();
    return { url, thumb };
  }

  /** Takes the pictures out of a list of files (they become picture chips) and returns the rest. */
  async function take(fileList) {
    const all = [...(fileList || [])];
    const images = all.filter(isImage);
    if (!images.length) return all;
    note = "";
    const skipped = [];
    let over = 0;
    for (const f of images) {
      if (pending.length >= MAX_IMAGES) { over++; continue; }
      if (f.size > MAX_BYTES) { skipped.push(f.name); continue; }
      try {
        const { url, thumb } = await prepareImage(f);
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        full.set(id, url);
        pending.push({ id, name: f.name || "Pasted picture", thumb });
      } catch { skipped.push(f.name || "a picture"); }
    }
    const notes = [];
    if (skipped.length) notes.push(`I couldn't open ${skipped.join(", ")}.`);
    if (over) notes.push(`You can attach up to ${MAX_IMAGES} pictures to one message.`);
    note = notes.join(" ");
    if (!canSee()) await refreshInfo();
    return all.filter((f) => !isImage(f));
  }

  // ---------- the chips under the message box ----------
  function chips(box) {
    if (!pending.length && !note) return;
    box.hidden = false;
    const first = box.firstChild;
    pending.forEach((p, i) => {
      const chip = document.createElement("span");
      chip.className = "chip img-chip";
      const img = document.createElement("img");
      img.src = p.thumb;
      img.alt = "";
      const name = document.createElement("span");
      name.className = "chip-name";
      name.textContent = p.name;
      name.title = p.name;
      const x = document.createElement("button");
      x.type = "button";
      x.className = "chip-x";
      x.setAttribute("aria-label", `Remove ${p.name}`);
      x.textContent = "×";
      x.onclick = () => { full.delete(p.id); pending.splice(i, 1); note = ""; redraw(); };
      chip.append(img, name, x);
      box.insertBefore(chip, first);
    });
    if (note) {
      const p = document.createElement("p");
      p.className = "chip-note";
      p.textContent = note;
      box.appendChild(p);
    }
    if (pending.length && !canSee()) box.appendChild(advice());
  }

  /** When the model in use can't see pictures: which one can, and a button to switch to it. */
  function advice() {
    const box = document.createElement("div");
    box.className = "vision-note";
    const text = document.createElement("p");
    box.appendChild(text);
    const row = document.createElement("div");
    row.className = "vision-actions";
    const button = (label, cls, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls + " small"; b.textContent = label; b.onclick = fn;
      row.appendChild(b);
    };
    const here = engine.model;
    const hereName = nameOf(here);
    if (WEB || !invoke) {
      text.textContent = projector(here) || NAMES[here]
        ? `${hereName} can see pictures once its picture reader is downloaded in the New Horizon app.`
        : `${hereName} can't see pictures. Switch to New Horizon Pro in the New Horizon app to ask about them.`;
      return box;
    }
    if (job) {
      text.textContent = job.error
        ? `The picture reader didn't download: ${job.error}`
        : `Getting the picture reader for ${nameOf(job.model)} · ${job.pct || 0}%`;
      if (job.error) button("Try again", "btn-primary", () => fetchReader(job.model, job.then));
      else button("Cancel", "btn-outline", () => invoke("cancel_download", { id: `${job.model}-vision` }));
      box.appendChild(row);
      return box;
    }
    if (afterModel) {
      text.textContent = `Downloading ${nameOf(afterModel)}. It will switch over and read your pictures when it's ready.`;
      return box;
    }
    if (info?.disabled) {
      text.textContent = "The picture reader couldn't start this time. Close and reopen New Horizon to try again.";
      return box;
    }
    const mine = projector(here);
    if (mine) {
      if (!mine.installed) {
        text.textContent = `To see pictures, ${hereName} needs its picture reader. It's a one-time ${mb(mine.size)} download.`;
        button("Download picture reader", "btn-primary", () => fetchReader(here, null));
      } else {
        text.textContent = `${hereName} has its picture reader. Restart the AI to turn it on.`;
        button("Restart the AI", "btn-primary", async () => {
          try { await invoke("restart_engine"); } catch { /* the status line shows what went wrong */ }
          await waitForEngine();
          await refreshInfo();
          redraw();
        });
      }
      box.appendChild(row);
      return box;
    }
    // A model that can't see pictures: suggest the best one that can.
    const able = models.filter((m) => projector(m.id) && !m.coder); // Coder is for code: not suggested for pictures
    const fits = (m) => !ramGb || m.min_ram_gb <= ramGb;
    const target = [...able].reverse().find((m) => m.installed && fits(m))
      || able.find((m) => m.id === window.nhRecommended)
      || able.find((m) => m.id === "pro") || able[0];
    if (!target) {
      text.textContent = `${hereName} can't see pictures.`;
      return box;
    }
    const reader = projector(target.id);
    if (target.installed) {
      text.textContent = `${hereName} can't see pictures. ${target.name} can.` +
        (reader.installed ? "" : ` It needs its picture reader the first time (${mb(reader.size)}).`);
      button(`Switch to ${target.name}`, "btn-primary", () => {
        if (reader.installed) useModel(target.id).then(redraw);
        else fetchReader(target.id, () => useModel(target.id).then(redraw));
      });
    } else {
      text.textContent = `${hereName} can't see pictures. ${target.name} can: download it once ` +
        `(${fmtGB(target.size + reader.size)} with its picture reader) and it takes over when it's ready.`;
      button(`Download ${target.name}`, "btn-primary", () => {
        afterModel = target.id;
        queueDownloads([target.id]);
        redraw();
      });
    }
    button("See all models", "btn-outline", () => openModels());
    box.appendChild(row);
    return box;
  }

  /** Downloads a model's picture reader. If that model is running, the engine restarts with it. */
  async function fetchReader(id, then) {
    job = { model: id, pct: 0, then };
    redraw();
    try {
      await invoke("vision_download", { model: id });
      job = null;
      await refreshInfo();
      if (engine.model === id) await waitForEngine();
      if (then) await then();
    } catch (err) {
      job = { model: id, pct: 0, then, error: String(err) };
    }
    redraw();
  }

  if (listen) {
    listen("download-progress", (e) => {
      const d = e.payload || {};
      if (job && d.id === `${job.model}-vision` && d.total) {
        job.pct = Math.min(100, Math.round((d.received / d.total) * 100));
        redraw();
      }
      // The model the person asked for finished downloading: get its picture reader, then switch.
      if (afterModel && d.id === afterModel) {
        if (d.stage === "done") {
          const id = afterModel;
          afterModel = null;
          setTimeout(() => fetchReader(id, () => useModel(id).then(redraw)), 300);
        } else if (d.stage === "error") {
          afterModel = null;
          redraw();
        }
      }
    });
  }

  function redraw() {
    renderAttachments();
    updateSend();
  }

  // ---------- the question's pictures, in the chat and sent to the model ----------
  /** Small copies of the pictures at the top of a sent question. */
  function decorate(bubble, index) {
    const it = index === undefined ? null : current?.items?.[index];
    if (!it?.images?.length) return;
    const row = document.createElement("div");
    row.className = "msg-imgs";
    for (const p of it.images) {
      const img = document.createElement("img");
      img.src = p.thumb;
      img.alt = p.name;
      img.title = p.name;
      row.appendChild(img);
    }
    bubble.prepend(row);
  }

  /** The pictures waiting in the message box go with this question (only the small copy is saved). */
  function attach(item) {
    if (!pending.length || mode === "work") return;
    item.images = pending.map(({ id, name, thumb }) => ({ id, name, thumb }));
    pending = [];
    note = "";
  }

  function clear() {
    pending = [];
    note = "";
  }
  /** The pictures waiting to be sent, taken out (for another chat), and put back later. */
  function stash() { const s = { pending, note }; pending = []; note = ""; return s; }
  function unstash(s) { if (s) { pending = s.pending || []; note = s.note || ""; } }

  /** Before trimming: pictures stay on the last few questions that have them (if the model can see
   * and they are still in memory); elsewhere a short note says a picture was there. */
  function prepare(msgs) {
    let kept = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m.images?.length) { if (m.images) msgs[i] = { ...m, images: undefined }; continue; }
      const urls = m.images.map((p) => full.get(p.id)).filter(Boolean);
      const keep = canSee() && kept < KEEP_RECENT && urls.length === m.images.length;
      if (keep) { kept++; msgs[i] = { ...m, images: urls }; continue; }
      const names = m.images.map((p) => p.name).join(", ");
      const why = canSee() ? "It isn't available any more" : "The model in use can't see pictures";
      msgs[i] = { ...m, images: undefined, content: `[The person attached a picture here (${names}). ${why}.]\n\n${m.content}` };
    }
    return msgs;
  }

  /** After trimming: a question with pictures becomes [pictures..., text] content parts. */
  function toParts(msgs) {
    return msgs.map((m) => {
      const { images, ...rest } = m;
      if (!images?.length) return rest;
      return { ...rest, content: [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: m.content }] };
    });
  }

  /** Pictures wait in the box but the model in use can't see them: Send stays off. */
  const blocks = () => pending.length > 0 && mode !== "work" && !canSee();

  // Paste a screenshot straight into the message box.
  els.prompt.addEventListener("paste", async (e) => {
    if (mode === "work") return;
    const files = [...(e.clipboardData?.files || [])].filter(isImage);
    if (!files.length) return;
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    await take(files);
    redraw();
  });

  window.NHVision = { take, chips, decorate, attach, clear, stash, unstash, prepare, toParts, blocks, count: () => pending.length };
})();
