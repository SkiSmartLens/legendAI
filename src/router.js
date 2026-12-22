// New Horizon 0.8: which model answers (Stages 1 and 2 of the roadmap).
//
// The engine on this computer is always there; cloud models come from the providers the person added
// (src-tauri/src/providers.rs). The person either picks one model by hand (Manual) or lets a rule pick it
// for each question:
//   - Local first: this computer, unless the question needs something its model can't do (pictures, a
//     message longer than it can read); then the best cloud model that can.
//   - Best quality: the strongest cloud model set up, for every question.
//   - Budget: free first (this computer), else the cheapest cloud model that can do it.
//   - Automatic: privacy first, then what the question needs, then how hard it looks.
// Every answer says which model wrote it and why, with a Change button (decorate). Rules, not a judge
// model: a small model guessing difficulty would be slow and unreliable (see the audit).
//
// While a cloud model answers, the page's `engine` shows that model (overlay): main.js's checks for
// tools, pictures and context size then fit it, and ask.js sends the request to the cloud (cloudlink.js).
// Loaded before main.js; it uses main.js's globals only when called.
(() => {
  const T = window.__TAURI__?.core;
  const KEY = "nh-route";
  const MODES = {
    manual: { label: "Manual", sub: "The model you pick answers everything" },
    local: { label: "Local first", sub: "This computer, cloud only when it can't" },
    best: { label: "Best quality", sub: "Your strongest cloud model" },
    budget: { label: "Budget", sub: "Free on this computer, else the cheapest" },
    auto: { label: "Automatic", sub: "Privacy, then what the question needs" },
  };
  const NONE_TRAITS = Object.freeze({ qwen: false, depth: null, stop: [] });

  /** A rule's words, and whether `text` has one as a whole word ("art" isn't in "start"). */
  const ruleWords = (r) => String(r.words || "").split(",").map((w) => w.trim()).filter(Boolean);
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasWord = (text, w) => new RegExp(`(^|[^\\p{L}\\p{N}_])${esc(w)}($|[^\\p{L}\\p{N}_])`, "iu").test(text || "");
  // 0.8: your own rules (Models → Routing): "code questions go to this model". In the automatic modes the
  // first rule that matches the question, and whose model can take it, picks the model.
  const RULE_KINDS = {
    code: { label: "Code", test: (q) => /```|\b(code|coding|function|bug|debug|error|exception|stack trace|compile|python|javascript|typescript|rust|java|golang|sql|regex|script|html|css|api|repo)\b|\bc(?:\+\+|#)(?!\w)/i.test(q.text || "") },
    math: { label: "Math", test: (q) => /\b(solve|equation|integral|derivative|calculus|algebra|geometry|probability|statistics|matrix|proof|prove|theorem)\b|\d\s*[\^×÷]\s*\d/i.test(q.text || "") },
    writing: { label: "Writing", test: (q) => /\b(write|draft|rewrite|reword|essay|email|letter|story|poem|blog|cover letter|proofread|edit my|summari[sz]e)\b/i.test(q.text || "") },
    translate: { label: "Translation", test: (q) => /\btranslat|\b(?:in|into|to) (spanish|french|german|chinese|mandarin|japanese|korean|italian|portuguese|arabic|hindi|russian|dutch|turkish|vietnamese|polish)\b/i.test(q.text || "") },
    pictures: { label: "Questions with pictures", test: (q) => !!q.images },
    words: { label: "Words you choose", test: (q, r) => ruleWords(r).some((w) => hasWord(q.text, w)) },
  };
  let state = (() => {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && MODES[s.mode]) return { mode: s.mode, pick: s.pick || null, ask: s.ask ?? 0.05, fallback: s.fallback !== false, picks: s.picks && typeof s.picks === "object" ? s.picks : {}, rules: Array.isArray(s.rules) ? s.rules.filter((r) => r && RULE_KINDS[r.kind]) : [] };
    } catch { /* none saved */ }
    return { mode: "manual", pick: null, ask: 0.05, fallback: true, picks: {}, rules: [] };
  })();
  let overview = { local_only: false, providers: [], presets: [] };
  let turn = null; // the route chosen for the question being answered: {key, why}
  const listeners = new Set();

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* full */ } };
  const changed = () => { for (const f of listeners) try { f(); } catch (e) { console.error(e); } };

  /** Every cloud model that can be used now: enabled providers that have a key (or need none). */
  function cloudModels(all) {
    const out = [];
    // Past the monthly budget for all cloud models, routing uses only servers on this computer.
    const overBudget = overview.monthly_budget > 0 && overview.spent_month >= overview.monthly_budget;
    for (const p of overview.providers || []) {
      if (!p.enabled || (p.needs_key && !p.has_key)) continue;
      if (!all && overBudget && p.needs_key) continue;
      // Routing skips a provider that reached its monthly limit (picking it by hand still says why it stops).
      if (!all && p.monthly_limit > 0 && p.spent_month >= p.monthly_limit) continue;
      for (const m of p.models || []) {
        out.push({
          key: `cloud:${p.id}/${m.id}`, provider: p.id, providerName: p.name, preset: p.preset, model: m.id,
          name: m.name || m.id, tools: !!m.tools, vision: !!m.vision, context: m.context || 128000,
          tier: m.tier || "balanced", price_in: m.price_in ?? null, price_out: m.price_out ?? null,
          local: typeof p.here === "boolean" ? p.here : /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(p.base_url || ""),
        });
      }
    }
    return out;
  }
  const byKey = (key) => cloudModels(true).find((m) => m.key === key) || null;

  async function refresh() {
    if (!T?.invoke) return overview;
    let read = false;
    try { overview = await T.invoke("providers_get"); read = true; } catch (e) { console.error(e); }
    // A picked model whose provider or model is gone from the list (removed, not just switched off) falls back
    // to this computer. Not after a failed read: that list is empty for a moment, not for good.
    const gone = (key) => {
      const m = /^cloud:([^/]+)\/(.+)$/.exec(key);
      const p = m && (overview.providers || []).find((x) => x.id === m[1]);
      return !p || !(p.models || []).some((x) => x.id === m[2]);
    };
    if (read && state.pick && gone(state.pick)) { state.pick = null; save(); }
    changed();
    return overview;
  }

  /** Is a project or the whole app kept on this computer? */
  function localOnly(projectId, chat) {
    if (overview.local_only) return "Local only is on for the whole app";
    if (chat?.private) return "This chat is kept on this computer";
    const p = typeof projects !== "undefined" ? projects.find((x) => x.id === projectId) : null;
    if (p?.localOnly) return `${p.name} is set to Local only`;
    // Set to the model on this computer (the chat's own choice wins over its project's).
    if (chat?.model === "local") return "This chat uses the model on this computer";
    if (!chat?.model && p?.model === "local") return `${p.name} uses the model on this computer`;
    return "";
  }

  const TIER = { fast: 1, balanced: 2, best: 3 };
  /** How much you prefer a model: comparisons you kept its answer from (wins minus losses), and half of your
   *  ratings of its answers (rate.js: good minus not good). */
  const liked = (m) => { const p = state.picks?.[m.key]; return p ? (p.won || 0) - (p.lost || 0) + Math.trunc(((p.up || 0) - (p.down || 0)) / 2) : 0; };
  const price = (m) => (m.price_in == null || m.price_out == null ? null : m.price_in + 3 * m.price_out);
  const local = () => (typeof engine === "object" && engine ? (engine.local || engine) : {});
  // 0.8: not ready while the model here is still downloading or starting (main.js has no address for it yet).
  const localOk = () => { const l = local(); return !!(l.model && !l.error) && (typeof baseUrl === "undefined" || !!baseUrl); };

  /** Rough tokens of a question and the chat so far. */
  function sizeOf(q) {
    return Math.ceil(((q.text || "").length + (q.history || 0)) / 3.2) + (q.images || 0) * 1100;
  }

  /** What the question needs, from its words. */
  function looksHard(text, effortId) {
    if (["xhigh", "max"].includes(effortId)) return true;
    const t = text || "";
    if (t.length > 1500) return true;
    const signs = [/```/, /\b(prove|derive|debug|refactor|architecture|optimi[sz]e|algorithm|complexity|theorem|step[- ]by[- ]step|analy[sz]e|compare .* and)\b/i, /\b(write|build|implement) (a|an|the) (program|app|function|class|script|parser|server)\b/i];
    return signs.filter((r) => r.test(t)).length >= 1 && t.length > 120;
  }

  /**
   * Picks the model for one question. `q`: {text, images, history (characters of chat so far), project,
   * tools (needs tools)}. Returns {key: "cloud:..." or null for this computer, why}.
   */
  /** Can this model take this question: pictures, tools, and the chat's length? */
  const able = (m, q) => (!q.images || m.vision) && (!q.tools || m.tools) && sizeOf(q) < m.context * 0.8;
  function decide(q) {
    const all = cloudModels();
    const private_ = localOnly(q.project, q.chat);
    // 0.8: a chat can keep one model (its menu, "Model for this chat"): it wins over its project's and the app's.
    if (q.chat?.model && !private_) {
      if (q.chat.model === "local") return { key: null, why: "This chat uses the model on this computer", forced: true };
      const cm = byKey(q.chat.model);
      if (cm && able(cm, q)) return { key: cm.key, why: `This chat uses ${cm.name}`, forced: true };
      // Its model is switched off, has no key or was removed: not another provider without a word.
      if (!cm) return { key: null, why: "This chat's own model isn't available now (switched off or removed), so this computer answered", forced: true };
    }
    // A project can name its own model (its page, Privacy and model): it wins over the app's choice.
    const proj = typeof projects !== "undefined" ? projects.find((x) => x.id === q.project) : null;
    if (proj?.model && !private_) {
      if (proj.model === "local") return { key: null, why: `${proj.name} uses the model on this computer`, forced: true };
      const pm = byKey(proj.model);
      if (pm && able(pm, q)) return { key: pm.key, why: `${proj.name} uses ${pm.name}`, forced: true }; // a model that can't see pictures leaves them to the mode
      if (!pm) return { key: null, why: `${proj.name}'s model isn't available now (switched off or removed), so this computer answered`, forced: true };
    }
    if (state.mode === "manual") {
      const m = state.pick ? byKey(state.pick) : null;
      if (m && private_) return { key: null, why: `${private_}, so this computer answered`, forced: true };
      return { key: m ? m.key : null, why: "" };
    }
    if (private_) return { key: null, why: `${private_}, so this computer answered` };
    const l = local();
    const need = sizeOf(q);
    const localCtx = (l.context || 4096) * 0.8;
    const localCan = localOk() && (!q.images || l.vision) && need < localCtx && (!q.tools || l.tools);
    const fits = all.filter((m) => (!q.images || m.vision) && (!q.tools || m.tools) && need < m.context * 0.8);
    // Your rules come first in the automatic modes (a rule whose model can't take this question is skipped).
    for (const r of state.rules || []) {
      const kind = RULE_KINDS[r.kind];
      if (!kind || !kind.test(q, r)) continue;
      const what = r.kind === "words" ? `Questions with "${ruleWords(r).find((w) => hasWord(q.text, w)) || r.words}"` : `${kind.label} questions`;
      // Kept here even when the model here may struggle with it: the rule promises it doesn't leave.
      if (r.key === "local") return { key: null, why: `Your rule: ${what} stay on this computer${localCan ? "" : " (the model here may not manage it)"}` };
      const m = fits.find((x) => x.key === r.key);
      if (m) return { key: m.key, why: `Your rule: ${what} go to ${m.name}` };
    }
    // Your comparisons count: a model you clearly prefer (3 or more picks ahead) is "best", and within a
    // tier the one you picked more often comes first.
    const favorite = [...fits].filter((m) => liked(m) >= 3).sort((a, b) => liked(b) - liked(a))[0];
    const best = favorite || [...fits].sort((a, b) => (TIER[b.tier] || 2) - (TIER[a.tier] || 2) || liked(b) - liked(a) || (price(b) ?? 0) - (price(a) ?? 0))[0];
    const fav = (why) => {
      if (!favorite || best !== favorite) return why;
      const head = why.split(":")[0]; // "Best quality", "Automatic", or "Local first, but …"
      return `${head}: ${favorite.name}, because you preferred its answers`;
    };
    const cheap = [...fits].sort((a, b) => (a.local ? 0 : price(a) ?? 1e9) - (b.local ? 0 : price(b) ?? 1e9) || (a.local ? -1 : 0) - (b.local ? -1 : 0))[0]; // a server on this computer is free
    const balanced = fits.find((m) => m.tier === "balanced") || best;
    const reasonNot = !localOk() ? "no model on this computer is ready"
      : q.images && !l.vision ? "the model on this computer can't see pictures"
      : need >= localCtx ? "this is more than the model on this computer can read at once"
      : q.tools && !l.tools ? "the model on this computer can't use tools" : "";
    switch (state.mode) {
      case "local":
        if (localCan) return { key: null, why: "Local first: this computer can answer it" };
        return best ? { key: best.key, why: fav(`Local first, but ${reasonNot}`) } : { key: null, why: "Local first (no cloud model can do more)" };
      case "best":
        return best ? { key: best.key, why: fav("Best quality: your strongest cloud model") } : { key: null, why: "Best quality, but no cloud model is set up" };
      case "budget":
        if (localCan) return { key: null, why: "Budget: free on this computer" };
        return cheap ? { key: cheap.key, why: `Budget: the cheapest model that can do it (${reasonNot})` } : { key: null, why: "Budget (no cloud model can do more)" };
      default: { // auto
        const eff = typeof effort === "string" ? effort : "medium";
        if (!localCan && best) return { key: (q.images || need >= localCtx ? best : balanced).key, why: `Automatic: ${reasonNot}` };
        if (looksHard(q.text, eff) && best) return { key: best.key, why: fav("Automatic: this looks like a hard question") };
        if (localCan) return { key: null, why: "Automatic: a quick question, answered on this computer" };
        return balanced ? { key: balanced.key, why: "Automatic: no model on this computer is ready" } : { key: null, why: "Automatic" };
      }
    }
  }

  /** The `engine` the page should see: this computer's, or a cloud model's on top of it. */
  function overlay(base) {
    const loc = base?.local || base || {};
    const key = turn?.key !== undefined ? turn.key : state.mode === "manual" ? state.pick : null;
    const m = key ? byKey(key) : null;
    // Privacy is judged for the chat this turn answers (another chat may be open meanwhile).
    const chat = turn?.chat || (typeof current === "object" ? current : null);
    if (!m || localOnly(chat?.project ?? null, chat)) return loc;
    return {
      ...loc, local: loc, model: m.key, name: m.name, tools: m.tools, vision: m.vision, context: m.context,
      traits: NONE_TRAITS, error: null, asleep: false, port: loc.port || "cloud",
      cloud: { provider: m.provider, model: m.model, providerName: m.providerName, local: m.local, price_in: m.price_in, price_out: m.price_out },
    };
  }

  /** Choose the model for the next question (main.js sendChat, before the request is built). */
  function forQuestion(q) {
    // "Ask another model" under an answer: that model answers the next question once (privacy still wins).
    if (nextKey !== undefined) {
      const k = nextKey;
      nextKey = undefined;
      const m = k ? byKey(k) : null;
      if (!k || (m && !localOnly(q.project, q.chat) && able(m, q))) {
        turn = { key: m ? m.key : null, why: m ? `You asked ${m.name} to answer` : "You asked the model on this computer to answer", forced: true, chat: q.chat };
        return turn;
      }
    }
    turn = { ...decide(q), chat: q.chat };
    return turn;
  }
  let nextKey; // undefined: none; null: this computer; else a cloud model's key
  let menuFind = ""; // the model menu's find box
  function answerNextWith(key) { nextKey = key || null; }
  function clearFind() { menuFind = ""; }
  function endQuestion() { turn = null; }
  /** The chat the question being answered belongs to (another may be open meanwhile), or undefined. */
  const turnChat = () => (turn ? turn.chat : undefined);

  /** What the answer was stamped with: shown under it ("Claude Sonnet · Anthropic · why"). */
  function stamp() {
    const e = typeof engine === "object" ? engine : {};
    const why = turn?.why && (state.mode !== "manual" || turn.forced) ? turn.why : undefined;
    if (e.cloud) return { cloud: true, provider: e.cloud.providerName, local: !!e.cloud.local, why };
    return { cloud: false, why };
  }

  /** Tokens an answer used, and its cost when the model has prices: {in, out, cost}. */
  function cost(u) {
    const e = typeof engine === "object" ? engine : {};
    const i = Number(u?.prompt_tokens) || 0, o = Number(u?.completion_tokens) || 0;
    if (!i && !o) return null;
    // The app's own figure when it gave one (cache reads at their lower rate), as in the usage log.
    const c = Number.isFinite(u?.nh_cost) ? u.nh_cost : e.cloud && e.cloud.price_in != null && e.cloud.price_out != null ? (i * e.cloud.price_in + o * e.cloud.price_out) / 1e6 : null;
    return { in: i, out: o, cost: c };
  }

  /** The line under an answer's name: where it ran, why, and a Change button. */
  function decorate(who, route) {
    if (!route) return;
    who.classList.toggle("cloud", !!route.cloud && !route.local && !route.fellBack);
    const bits = [];
    if (route.fellBack) bits.push(`offline: ${route.fellBack} couldn't be reached, answered on this computer`);
    else if (route.cloud) bits.push(route.local ? `${route.provider} on this computer` : `${route.provider} · cloud`);
    if (route.cloud && route.usage && !route.fellBack) bits.push(route.usage.cost != null ? `$${route.usage.cost < 0.01 ? route.usage.cost.toFixed(4) : route.usage.cost.toFixed(3)}` : `${(route.usage.in + route.usage.out).toLocaleString()} tokens`);
    else if (route.why) bits.push("this computer");
    if (!bits.length) return;
    const tag = document.createElement("span");
    tag.className = "route-tag" + (route.cloud && !route.local && !route.fellBack ? " cloud" : "");
    tag.textContent = bits.join(" · ");
    tag.title = [route.why, route.usage ? `${route.usage.in.toLocaleString()} tokens in, ${route.usage.out.toLocaleString()} out` : ""].filter(Boolean).join(" · ");
    who.append(" ", tag);
    if (route.why) {
      const why = document.createElement("button");
      why.type = "button";
      why.className = "route-why";
      why.textContent = "Why?";
      why.title = route.why;
      why.onclick = (ev) => {
        ev.stopPropagation();
        const s = typeof setToast === "function" ? setToast : alert;
        s(`${route.why}.`, 7000);
      };
      who.append(" ", why);
    }
    if (route.why || route.cloud) {
      const ch = document.createElement("button");
      ch.type = "button";
      ch.className = "route-why";
      ch.textContent = "Change";
      ch.title = "Choose another model or how New Horizon picks one";
      ch.onclick = (ev) => { ev.stopPropagation(); document.getElementById("model-button")?.click(); };
      who.append(" ", ch);
    }
  }

  /** Estimated dollars for a request, when the model has prices. */
  function estimate(body) {
    const e = typeof engine === "object" ? engine : {};
    if (!e.cloud || e.cloud.price_in == null || e.cloud.price_out == null) return null;
    const chars = JSON.stringify(body.messages || []).length;
    const input = chars / 3.5, output = body.max_tokens || 2000;
    return (input * e.cloud.price_in + output * e.cloud.price_out) / 1e6;
  }

  function choose(key) {
    state.pick = key && byKey(key) ? key : null;
    state.mode = "manual";
    save();
    changed();
  }
  function setMode(m) {
    if (!MODES[m]) return;
    state.mode = m;
    save();
    changed();
  }
  function setAsk(v) { state.ask = Math.max(0, Number(v) || 0); save(); }
  /** A comparison where you kept `won`'s answer over `lost`'s (model keys, or "local"). */
  function recordPick(won, lost) {
    if (!won || !lost || won === lost) return;
    state.picks = state.picks || {};
    const add = (k, f) => { const p = (state.picks[k] = state.picks[k] || { won: 0, lost: 0 }); p[f] = (p[f] || 0) + 1; };
    add(won, "won");
    add(lost, "lost");
    save();
  }
  function resetPicks() { state.picks = {}; save(); }
  /** An answer's rating changed from `was` to `now` (1, 0 or -1) for model `key` (a cloud key or "local"). */
  function recordRating(key, was, now) {
    if (!key || was === now) return;
    state.picks = state.picks || {};
    const p = (state.picks[key] = state.picks[key] || { won: 0, lost: 0 });
    if (was === 1) p.up = Math.max(0, (p.up || 0) - 1); else if (was === -1) p.down = Math.max(0, (p.down || 0) - 1);
    if (now === 1) p.up = (p.up || 0) + 1; else if (now === -1) p.down = (p.down || 0) + 1;
    save();
  }
  /** Your routing rules: {kind, words (for "words"), key: a cloud model's key or "local"}. */
  function addRule(r) {
    if (!r || !RULE_KINDS[r.kind] || !r.key) return false;
    if (r.kind === "words" && !String(r.words || "").trim()) return false;
    state.rules = [...(state.rules || []), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: r.kind, words: r.kind === "words" ? String(r.words).trim().slice(0, 200) : undefined, key: r.key }];
    save();
    changed();
    return true;
  }
  function removeRule(id) { state.rules = (state.rules || []).filter((r) => r.id !== id); save(); changed(); }
  function moveRule(id, d) {
    const rs = [...(state.rules || [])];
    const i = rs.findIndex((r) => r.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= rs.length) return;
    [rs[i], rs[j]] = [rs[j], rs[i]];
    state.rules = rs;
    save();
  }
  /** Whether the model on this computer answers when a cloud model can't be reached. */
  function setFallback(on) { state.fallback = !!on; save(); }

  // The model menu under the message box: cloud models and the routing modes, after this computer's models.
  function menu(box, findFocused = false) {
    const all = cloudModels(true);
    const atLimit = new Set((overview.providers || []).filter((p) => p.monthly_limit > 0 && p.spent_month >= p.monthly_limit).map((p) => p.id));
    const sep = () => { const d = document.createElement("div"); d.className = "menu-sep"; return d; };
    const label = (text, sub) => { const p = document.createElement("p"); p.className = "menu-label"; p.textContent = text; if (sub) { const s = document.createElement("span"); s.textContent = sub; p.append(" ", s); } return p; };
    const check = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const item = (name, sub, on, click, tag) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "menu-item" + (on ? " current" : "");
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(on));
      b.innerHTML = `<span class="check">${on ? check : ""}</span><span class="mi-text"><p class="mi-name"></p><p class="mi-sub"></p></span><span class="mi-tag"></span>`;
      b.querySelector(".mi-name").textContent = name;
      b.querySelector(".mi-sub").textContent = sub;
      b.querySelector(".mi-tag").textContent = tag || "";
      b.onclick = (ev) => { ev.stopPropagation(); click(); };
      return b;
    };
    if (all.length) {
      box.append(sep(), label("Cloud", "your own keys"));
      const rows = [];
      for (const m of all) {
        const on = state.mode === "manual" && state.pick === m.key;
        const cost = atLimit.has(m.provider) ? "monthly limit reached" : price(m) == null ? "" : `$${m.price_in}/$${m.price_out} per M`;
        const b = item(m.name, `${m.providerName}${m.local ? " (this computer)" : ""}${m.vision ? " · pictures" : ""}${m.tools ? " · tools" : ""}`, on, () => { closeMenuSafe(); choose(m.key); }, cost);
        b.dataset.find = `${m.name} ${m.providerName} ${m.model}`.toLowerCase();
        rows.push(b);
      }
      // Many models (OpenRouter has hundreds): a box to narrow the list by name.
      if (rows.length > 8) {
        const had = findFocused || document.activeElement?.classList?.contains("menu-find");
        const f = document.createElement("input");
        f.type = "search";
        f.className = "menu-find";
        f.placeholder = `Find among ${rows.length} cloud models`;
        f.setAttribute("aria-label", "Find a cloud model");
        f.onclick = (ev) => ev.stopPropagation();
        f.onkeydown = (ev) => { if (ev.key !== "Escape" && ev.key !== "ArrowDown") ev.stopPropagation(); };
        const apply = () => {
          const words = f.value.toLowerCase().split(/\s+/).filter(Boolean);
          for (const r of rows) r.hidden = !words.every((w) => r.dataset.find.includes(w));
        };
        // The menu is drawn again often (downloads, memory checks): what was typed, and the focus, stay.
        f.value = menuFind;
        f.oninput = () => { menuFind = f.value; apply(); };
        apply();
        box.append(f);
        if (had) setTimeout(() => { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }, 0);
      }
      box.append(...rows);
    }
    box.append(sep(), label("How to pick", all.length ? "for each question" : "add a cloud provider for more"));
    for (const [id, m] of Object.entries(MODES)) {
      const on = state.mode === id;
      const b = item(m.label, m.sub, on, () => { setMode(id); if (typeof renderMenu === "function") renderMenu(); });
      if (id !== "manual" && !all.length) b.disabled = true;
      box.append(b);
    }
    const add = document.createElement("button");
    add.type = "button";
    add.className = "menu-item add-provider";
    add.innerHTML = '<span class="check"></span><span class="mi-text"><p class="mi-name">Add a cloud model…</p><p class="mi-sub">OpenAI, Anthropic, Gemini, OpenRouter, Ollama and more, with your own key</p></span>';
    add.onclick = (ev) => { ev.stopPropagation(); closeMenuSafe(); window.NHShell?.go("models", "providers"); };
    box.append(add);
  }
  const closeMenuSafe = () => { try { if (typeof closeMenu === "function") closeMenu(); } catch { /* */ } };

  /** Routing (not Manual) would send a question with pictures to a cloud model that can see them. */
  function couldSee() {
    if (state.mode === "manual" || localOnly(typeof current === "object" ? current?.project : null, typeof current === "object" ? current : null)) return false;
    return cloudModels().some((m) => m.vision);
  }

  /** A local model was chosen by hand: cloud picking stops. */
  function localPicked(quiet) {
    if (state.mode === "manual" && state.pick) { state.pick = null; save(); if (!quiet) changed(); }
  }

  window.NHRoute = {
    MODES, refresh, cloudModels, byKey, decide, forQuestion, endQuestion, turnChat, overlay, stamp, decorate, estimate,
    choose, setMode, setAsk, setFallback, recordPick, recordRating, resetPicks, liked, answerNextWith, menu, clearFind, addRule, removeRule, moveRule, RULE_KINDS, localOnly, localPicked, couldSee, cost,
    get state() { return state; }, get overview() { return overview; },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    _set(o) { overview = o; }, // tests
  };
  refresh();
})();
