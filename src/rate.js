// 0.8: rate an answer. Two small buttons under each answer, Good answer and Not a good answer, kept on the
// answer (item.rating 1 or -1) and counted for the model that wrote it (router.js recordRating). Automatic,
// Best quality and Local first lean toward models you rate well, together with what your comparisons showed;
// Models → Routing lists the counts and can forget them. A rating never leaves this computer.
(() => {
  "use strict";
  const UP = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v11H3V10h4zm2 11h8.3a2 2 0 0 0 2-1.6l1.3-7A2 2 0 0 0 18.6 10H14l.8-4.2a1.6 1.6 0 0 0-2.9-1.2L9 9.5V21z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  const DOWN = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 14V3h4v11h-4zm-2-11H6.7a2 2 0 0 0-2 1.6l-1.3 7A2 2 0 0 0 5.4 14H10l-.8 4.2a1.6 1.6 0 0 0 2.9 1.2L15 14.5V3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

  function itemOf(bubble) {
    const row = bubble.closest(".msg");
    if (typeof shownRows === "undefined" || !row) return null;
    for (const [it, r] of shownRows) if (r === row) return it;
    return null;
  }
  /** The routing key of the model that wrote an answer: a cloud model's key, or "local". */
  function keyOf(it) {
    if (!it.route?.cloud || it.route.fellBack) return "local";
    const m = window.NHRoute?.cloudModels(true).find((x) => x.name === it.model && x.providerName === it.route.provider);
    return m ? m.key : null;
  }
  function rate(bubble, v, buttons) {
    const it = itemOf(bubble);
    if (!it || it.failed || bubble.closest(".msg")?.classList.contains("live")) return;
    const was = it.rating || 0;
    const now = was === v ? 0 : v; // a second press takes it back
    const key = keyOf(it);
    if (key) window.NHRoute?.recordRating(key, was, now);
    if (now) it.rating = now; else delete it.rating;
    saveChats();
    show(buttons, now);
    if (now === -1) setToast("Noted. Retry, or More → Change this answer, may do better. Answers you rate count when New Horizon picks a model.", 7000);
  }
  function show([up, down], v) {
    up.setAttribute("aria-pressed", String(v === 1));
    down.setAttribute("aria-pressed", String(v === -1));
    up.classList.toggle("on", v === 1);
    down.classList.toggle("on", v === -1);
  }

  const prev = window.nhAnswerActions;
  window.nhAnswerActions = (actions, bubble, text) => {
    prev?.(actions, bubble, text);
    if (!bubble || bubble.classList.contains("error")) return;
    const mk = (svg, label) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rate-btn";
      b.innerHTML = svg;
      b.title = label;
      b.setAttribute("aria-label", label);
      return b;
    };
    const up = mk(UP, "Good answer"), down = mk(DOWN, "Not a good answer");
    up.onclick = () => rate(bubble, 1, [up, down]);
    down.onclick = () => rate(bubble, -1, [up, down]);
    actions.append(up, down);
    // The rating already on the answer (the row is in shownRows a moment later).
    queueMicrotask(() => {
      const it = itemOf(bubble);
      if (it?.failed) { up.remove(); down.remove(); return; } // a failed answer has nothing to rate
      show([up, down], it?.rating || 0);
    });
  };

  window.NHRate = { keyOf };
})();
