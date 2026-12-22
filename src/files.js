// New Horizon: reading PDF and Word files attached to a message.
// main.js asks NHDocs for any file it recognises (in readTextFiles); the app turns it into text in
// Rust (src-tauri/src/docs.rs, command read_document). In a normal browser (Use in browser) there
// is no app to read them, so we say so instead.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const DOC_EXT = /\.(pdf|docx|odt|rtf|doc|xlsx|pptx)$/i;
  const MAX_BYTES = 20 * 1024 * 1024; // the same limit as text files
  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  /** Is this a document the app reads for us (rather than a plain text file)? */
  function isDoc(file) {
    return DOC_EXT.test(file?.name || "") || file?.type === "application/pdf";
  }

  /**
   * Read one document. Returns { file: {name, text, info}, cut, note }. `room` is how many
   * characters are still free for this message's attachments.
   */
  async function read(file, room) {
    const name = file.name || "document";
    const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || (file.type === "application/pdf" ? "pdf" : "")).toLowerCase();
    if (!invoke) return { note: "Open this in the New Horizon app to read PDFs and Word files." };
    if (ext === "doc") return { note: `${name} is an older Word file (.doc). Save it as .docx or PDF, then attach that.` };
    if (file.size > MAX_BYTES) return { note: `${name} is bigger than 20 MB, so I left it out.` };
    if (room <= 0) return { cut: true };
    let d;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      d = await invoke("read_document", bytes, { headers: { "x-kind": ext } });
    } catch (e) {
      return { note: `I couldn't read ${name}. ${String(e?.message || e || "")}`.trim() };
    }
    if (d.scanned) {
      return { note: `${name} looks like scanned pages (pictures of text), so there is no text in it to read. New Horizon can't read pictures yet.` };
    }
    let text = (d.text || "").trim();
    if (!text) return { note: `${name} has no text in it.` };
    const cut = text.length > room;
    if (cut) text = text.slice(0, room);
    const info = d.pages ? (d.kind === "pptx" ? `Read ${plural(d.pages, "slide", "slides")}` : `Read ${plural(d.pages, "page", "pages")}`) : `Read ${plural(d.words, "word", "words")}`;
    return { file: { name, text, info }, cut };
  }

  window.NHDocs = { isDoc, read };
})();
