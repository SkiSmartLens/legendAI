// 0.8: "What changed" in the canvas. After New Horizon changes the writing, this shows the new version with
// added words marked and removed words struck through, against the version before it (canvas Undo history),
// so you can see what an edit did to your essay before you keep it. Words are compared, not letters; very long
// texts are compared line by line. Loaded after canvas.js.
(() => {
  "use strict";
  const btn = document.getElementById("canvas-diff");
  const view = document.getElementById("canvas-diffview");
  const text = document.getElementById("canvas-text");
  if (!btn || !view || !text) return;
  const MAX_CELLS = 12_000_000; // tokens × tokens past this (spaces are tokens too): lines are compared (and past that, nothing)

  /** Longest-common-subsequence diff of two token lists: [{op: "=", "+", "-", t}]. */
  function diff(a, b) {
    const n = a.length, m = b.length;
    // trim the common start and end (most edits are local)
    let s = 0;
    while (s < n && s < m && a[s] === b[s]) s++;
    let e = 0;
    while (e < n - s && e < m - s && a[n - 1 - e] === b[m - 1 - e]) e++;
    const A = a.slice(s, n - e), B = b.slice(s, m - e);
    const rows = A.length + 1, cols = B.length + 1;
    if (rows * cols > MAX_CELLS) return null;
    const L = new Uint16Array(rows * cols); // the common part is never longer than the shorter side (well under 65536 here)
    for (let i = A.length - 1; i >= 0; i--) {
      for (let j = B.length - 1; j >= 0; j--) {
        L[i * cols + j] = A[i] === B[j] ? L[(i + 1) * cols + j + 1] + 1 : Math.max(L[(i + 1) * cols + j], L[i * cols + j + 1]);
      }
    }
    const out = a.slice(0, s).map((t) => ({ op: "=", t }));
    let i = 0, j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] === B[j]) { out.push({ op: "=", t: A[i] }); i++; j++; }
      else if (L[(i + 1) * cols + j] >= L[i * cols + j + 1]) out.push({ op: "-", t: A[i++] });
      else out.push({ op: "+", t: B[j++] });
    }
    while (i < A.length) out.push({ op: "-", t: A[i++] });
    while (j < B.length) out.push({ op: "+", t: B[j++] });
    for (const t of a.slice(n - e)) out.push({ op: "=", t });
    return out;
  }
  /** Words with the spaces after them kept, so the text reads as it was. */
  // Spaces are tokens of their own, so a word followed by new text still matches itself.
  const words = (t) => t.match(/\s+|\S+/g) || [];
  const lines = (t) => t.match(/\n|[^\n]+/g) || [];

  function changes(before, after) {
    let byLine = false;
    let d = diff(words(before), words(after));
    if (!d) { byLine = true; d = diff(lines(before), lines(after)); }
    if (!d) return { d: null, added: 0, removed: 0, byLine };
    const real = (x) => /\S/.test(x.t); // spaces aren't counted as words or lines
    const added = d.filter((x) => x.op === "+" && real(x)).length, removed = d.filter((x) => x.op === "-" && real(x)).length;
    return { d, added, removed, byLine };
  }

  function show() {
    const before = typeof canvas === "object" && canvas?.history?.length ? canvas.history[canvas.history.length - 1] : null;
    if (before == null) return;
    const { d, added, removed, byLine } = changes(before, text.value);
    view.innerHTML = "";
    if (!d) { const p = document.createElement("p"); p.className = "diff-head"; p.textContent = "This is too long to compare here."; view.appendChild(p); return; }
    const head = document.createElement("p");
    head.className = "diff-head";
    head.textContent = !added && !removed ? "No changes from the version before."
      : `Against the version before: ${added} ${byLine ? "line" : "word"}${added === 1 ? "" : "s"} added, ${removed} removed. Added words are marked; removed ones are struck through.`;
    const body = document.createElement("div");
    body.className = "diff-body";
    for (const x of d) {
      if (x.op === "=") { body.appendChild(document.createTextNode(x.t)); continue; }
      const span = document.createElement(x.op === "+" ? "ins" : "del");
      span.textContent = x.t;
      body.appendChild(span);
    }
    view.append(head, body);
  }
  const previewShown = () => document.getElementById("canvas-tab-preview")?.getAttribute("aria-pressed") === "true";
  function setOpen(on) {
    view.hidden = !on;
    text.hidden = on || previewShown(); // back to the Text tab's text, not over the preview
    btn.setAttribute("aria-pressed", String(on));
    btn.textContent = on ? "Edit" : "What changed";
    if (on) show();
  }
  btn.onclick = () => setOpen(view.hidden);
  /** canvas.js: show the button once there is a version before (and close the view when the text changes). */
  window.nhCanvasDiff = () => {
    const has = typeof canvas === "object" && canvas && !canvas.code && canvas.history?.length > 0 && !previewShown();
    btn.hidden = !has;
    // Closed while a change is being written (it streams into the text) and when there is nothing to compare.
    if ((!has || canvas?.busy) && !view.hidden) setOpen(false);
    else if (!view.hidden) show();
  };
  window.NHDiff = { diff, changes, setOpen };
})();
