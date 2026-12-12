// New Horizon: each model's own recommended sampling, from the publishers' model cards (n-sampling).
// The page's copy of src-tauri/src/sampling.rs (keep the two the same); docs/model-settings.md lists every
// number with its source. Never tried on a model (the owner asked for no model runs).
// The presence penalty lives in repeat.js (NHRepeat.options), next to the other guards against repeats,
// with the same per-model values from the same cards.
// Loaded before repeat.js; main.js, assist.js and coder.js reach it through window.NHSampling.
(() => {
  const qwen = (temperature, top_p) => ({ temperature, top_p, top_k: 20, min_p: 0 });

  /** The models that think unless a request says enable_thinking: false (Qwen3.5 / Qwen3.8 templates). */
  const THINKERS = ["mini", "lite", "pro", "ultra", "titan", "coder", "qwen4-iq1", "qwen4", "qwen4-iq3", "qwen4-iq4", "qwen4-heretic"];

  /**
   * Sampling for model `id`, thinking or not. An empty object when the publisher gives none (Falcon3,
   * New Horizon Plus): the request's own temperature then stays.
   * - legend (BitNet b1.58 2B4T): generation_config.json, temperature 0.6, top_p 0.9.
   * - mini, lite and pro (Ternary Bonsai 2 2B, 4B and 9B), ultra and coder (Ternary Bonsai 2.5 27B), titan (Qwen3.8-27B): thinking
   *   temp 1.0, top_p 0.95; not thinking 0.7, 0.8; top_k 20 and min_p 0 always (llama.cpp's own min_p is
   *   0.05, so it is sent). Their cards give no separate coding setting, so Coder uses the same.
   * - qwen4, qwen4-iq3, qwen4-iq4 (Qwen4-35B-A3B, Unsloth's guide): the same numbers; the 2-bit size
   *   ("qwen4", UD-IQ2_XXS) and the 1-bit size ("qwen4-iq1", UD-IQ1_M) get min_p 0.01, the guide's
   *   setting for its 1- and 2-bit files.
   * - qwen4-heretic (Qwen 4 Uncensored, its publisher's card): temp 0.7, top_p 0.85, top_k 20, min_p 0.05,
   *   thinking or not.
   */
  function request(id, think) {
    if (id === "legend") return { temperature: 0.6, top_p: 0.9 };
    if (id === "qwen4-heretic") return { temperature: 0.7, top_p: 0.85, top_k: 20, min_p: 0.05 };
    if (id === "qwen4" || id === "qwen4-iq1") return { ...(think ? qwen(1.0, 0.95) : qwen(0.7, 0.8)), min_p: 0.01 };
    if (THINKERS.includes(id)) return think ? qwen(1.0, 0.95) : qwen(0.7, 0.8);
    return {};
  }

  window.NHSampling = { request, thinksByDefault: (id) => THINKERS.includes(id) };
})();
