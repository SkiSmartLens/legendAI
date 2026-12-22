// New Horizon 0.7.0: add any model from Hugging Face (hfimport.rs). In Models, under the list: search
// Hugging Face, pick a model and one of its sizes, and it downloads like the others. Each size shows the
// memory it needs and whether it fits this computer. Added models can use plugins (llama.cpp tool calling).
(() => {
  if (!invoke || WEB) { const box = $("hf-add"); if (box) box.hidden = true; return; }
  const box = $("hf-add");
  const st = { open: false, q: "", results: null, busy: false, error: "", repo: null, files: null };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const count = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n);

  function render() {
    box.innerHTML = "";
    const head = el("div", "hf-head");
    const t = el("div");
    t.append(el("p", "m-name", "Add any model from Hugging Face"), el("p", "m-sub", "Search thousands of open models. New Horizon shows which sizes fit this computer, downloads the one you pick, and it works with your plugins."));
    head.appendChild(t);
    if (!st.open) {
      const b = el("button", "btn-outline small", "Search Hugging Face");
      b.type = "button";
      b.onclick = () => { st.open = true; render(); setTimeout(() => $("hf-q")?.focus(), 30); };
      head.appendChild(b);
      box.appendChild(head);
      return;
    }
    box.appendChild(head);
    const form = el("form", "hf-search");
    const q = el("input", "text-input");
    q.id = "hf-q"; q.type = "search"; q.value = st.q; q.autocomplete = "off";
    q.placeholder = "Model name or link, like Llama 3.1 8B or Gemma";
    q.setAttribute("aria-label", "Search Hugging Face models");
    const go = el("button", "btn-primary small", st.busy && !st.repo ? "Searching…" : "Search");
    go.type = "submit"; go.disabled = st.busy;
    form.append(q, go);
    form.onsubmit = (e) => { e.preventDefault(); st.q = q.value; search(); };
    box.appendChild(form);
    if (st.error) box.appendChild(el("p", "m-warn", st.error));
    if (st.repo) return renderFiles();
    if (!st.results) return;
    if (!st.results.length) { box.appendChild(el("p", "m-sub", "No models with downloadable files matched. Try fewer words.")); return; }
    const list = el("div", "hf-list");
    for (const r of st.results) {
      const row = el("button", "hf-row");
      row.type = "button";
      const txt = el("span", "hf-row-text");
      txt.append(el("strong", "", r.name + (r.params ? ` · ${r.params}` : "")), el("small", "", `${r.repo} · ${count(r.downloads)} downloads${r.chat ? "" : " · may not be a chat model"}`));
      row.append(txt, el("span", "hf-go", "Sizes ›"));
      row.onclick = () => openRepo(r.repo);
      list.appendChild(row);
    }
    box.appendChild(list);
  }

  function renderFiles() {
    const back = el("button", "link-btn", "‹ Back to results");
    back.type = "button";
    back.onclick = () => { st.repo = null; st.files = null; st.error = ""; render(); };
    box.appendChild(back);
    box.appendChild(el("p", "m-name hf-repo", st.repo));
    if (!st.files) { box.appendChild(el("p", "m-sub", "Reading its files…")); return; }
    const files = st.files.files;
    if (!files.length) { box.appendChild(el("p", "m-sub", "This model has no GGUF files New Horizon can run. Look for a repository whose name ends in GGUF.")); return; }
    const ram = st.files.ram_gb;
    const good = files.filter((f) => f.ok && f.fits);
    // The biggest size that fits is usually the best pick: the least compressed this computer can hold. Not
    // F32, BF16 or F16: they're several times slower here than Q8_0 for about the same answers.
    const quantized = good.filter((f) => !/^(F32|BF16|F16|FP16)$/i.test(f.quant));
    const pool = quantized.length ? quantized : good;
    const pick = pool.length ? pool[pool.length - 1].path : null;
    box.appendChild(el("p", "m-sub", ram ? `This computer has ${ram} GB of memory. Smaller sizes are more compressed: lighter, a little less sharp.` : "Smaller sizes are more compressed: lighter, a little less sharp."));
    const list = el("div", "hf-list");
    for (const f of files) {
      const row = el("div", "hf-row hf-file" + (f.path === pick ? " best" : ""));
      const txt = el("span", "hf-row-text");
      txt.append(el("strong", "", f.quant + (f.path === pick ? " · best fit" : "")));
      const already = f.id ? models.find((m) => m.id === f.id) : models.find((m) => m.custom && m.base === st.repo && m.name.endsWith(`(${f.quant})`));
      const sub = !f.ok ? f.why : `${fmtGB(f.size)} download · needs about ${Number(f.uses_gb).toFixed(1)} GB of memory${f.fits ? "" : ` (this computer has ${ram} GB, so it may be very slow or not start)`}`;
      txt.appendChild(el("small", f.ok && !f.fits ? "warn" : "", sub));
      row.appendChild(txt);
      if (f.ok) {
        const b = el("button", f.path === pick ? "btn-primary small" : "btn-outline small", already ? "Added" : "Add and download");
        b.type = "button";
        b.disabled = !!already || st.busy;
        b.onclick = () => add(f);
        row.appendChild(b);
      }
      list.appendChild(row);
    }
    box.appendChild(list);
    box.appendChild(el("p", "m-sub hf-note", "Models on Hugging Face are made by other people. New Horizon checks each download against the fingerprint Hugging Face lists for it."));
  }

  async function search() {
    if (!st.q.trim()) return;
    st.busy = true; st.error = ""; st.repo = null; render();
    try { st.results = await invoke("hf_search", { query: st.q }); } catch (e) { st.error = String(e); st.results = null; }
    st.busy = false; render();
    $("hf-q")?.focus();
  }

  async function openRepo(repo) {
    st.repo = repo; st.files = null; st.error = ""; render();
    let files = null, error = "";
    try { files = await invoke("hf_files", { repo }); } catch (e) { error = String(e); }
    if (st.repo !== repo) return; // Back, then another model, while this one was read: that one shows
    if (error) { st.error = error; st.repo = null; } else st.files = files;
    render();
  }

  async function add(f) {
    if (freeBytes && f.size > freeBytes) { st.error = `Not enough free space: ${fmtGB(f.size)} needed, ${fmtGB(freeBytes)} free.`; render(); return; }
    st.busy = true; st.error = ""; render();
    try {
      const id = await invoke("hf_add", { repo: st.repo, revision: st.files.revision, path: f.path });
      await loadModels();
      queueDownloads([id]);
      st.repo = null; st.files = null; st.open = false;
      setToast?.("Added to your models. It's downloading now.", 4000);
    } catch (e) { st.error = String(e); }
    st.busy = false; render();
  }

  window.nhForgetModel = async (m) => {
    try { await invoke("hf_forget", { id: m.id }); } catch (e) { alert(e); return; }
    await loadModels();
    refreshModelViews();
  };

  render();
})();
