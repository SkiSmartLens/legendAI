// 0.8: "Change this answer" (the last answer's More menu): simpler, more detail, shorter, with an example, as
// steps, or for a younger reader. It asks for it as the next message in the chat, in plain words the person can
// see ("Explain that more simply."), so the conversation stays honest and the earlier answer stays above. A
// draft in the message box is kept and put back.
(() => {
  "use strict";
  const WAYS = [
    ["Simpler", "Plainer words, shorter sentences", "Explain that more simply, in plain words and short sentences."],
    ["More detail", "Go deeper on the same points", "Go into more detail on that, with the reasons behind each point."],
    ["Shorter", "Just the key points", "Make that much shorter: just the key points."],
    ["With an example", "A worked example makes it concrete", "Give a concrete example that shows it, worked through step by step."],
    ["As steps", "A numbered list of what to do", "Turn that into a numbered list of steps."],
    ["For a 10-year-old", "Like explaining to a kid", "Explain that as you would to a 10-year-old."],
  ];

  /** Sends a follow-up as if typed, keeping whatever was in the message box. */
  function ask(text) {
    const box = els.prompt;
    const draft = box.value;
    // Files and pictures attached for the next message aren't for this follow-up: set aside, then back.
    const files = attachments;
    const pics = window.NHVision?.count?.() ? window.NHVision.stash() : null;
    attachments = [];
    const putBack = () => { attachments = files; if (pics) window.NHVision?.unstash(pics); renderAttachments(); updateSend(); };
    box.value = text;
    box.dispatchEvent(new Event("input"));
    if (els.send.disabled) { box.value = draft; box.dispatchEvent(new Event("input")); putBack(); setToast("New Horizon can't answer just now: wait for the model, then try again.", 5000); return; }
    const t0 = Date.now();
    els.form.requestSubmit();
    if (draft) { box.value = draft; box.dispatchEvent(new Event("input")); }
    // Back once the follow-up has gone out with none (the send can wait for plugins to start first).
    let tries = 0;
    const wait = () => {
      const sent = (current?.items || []).some((it) => it.role === "user" && it.content === text && (it.ts || 0) >= t0);
      if (sent || ++tries > 200) putBack(); else setTimeout(wait, 50);
    };
    wait();
  }

  function answerItems(bubble) {
    if (typeof current !== "object" || !current || mode === "work") return [];
    return [{
      name: "Change this answer",
      sub: "Simpler, more detail, shorter, an example…",
      run: () => {
        if (bubble.closest(".msg")?.classList.contains("live") || busy) { setToast("Wait for the answer to finish, then change it.", 4000); return; }
        // The last answer only: a follow-up is about what was said last. (Decided now: the menu's items are
        // made before the answer's row is on the page.)
        const rows = [...document.querySelectorAll("#messages .msg.ai")];
        if (rows[rows.length - 1] !== bubble.closest(".msg")) { setToast("Only the last answer can be changed this way. For this one, ask about it in a new message.", 6000); return; }
        if (typeof nhNext === "object" && nhNext.mode) { setToast(`Finish or cancel "${nhNext.mode.label}" above the message box first.`, 5000); return; }
        const btn = bubble.closest(".msg")?.querySelector(".msg-actions button:last-of-type") || bubble;
        NHShell.popMenu(btn, WAYS.map(([name, sub, text]) => ({ name, sub, run: () => ask(text) })), "How should it change?");
      },
    }];
  }

  window.NHAdjust = { answerItems, WAYS, ask };
})();
