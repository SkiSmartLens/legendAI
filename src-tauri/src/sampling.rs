//! Each model's own recommended settings, from the publishers' model cards (never tried on a model by
//! Claude; the owner asked for no model runs). docs/model-settings.md lists every number with its source.
//!
//! Three places use them:
//! - `engine_args`: the engine's defaults, for every request that doesn't set its own (the API, the
//!   browser extension, shared links, other programs). The Qwen-family models think unless told not to,
//!   so their defaults are the thinking settings.
//! - `fill_request`: the API fills in what a caller left out, for the mode the request asks for
//!   (thinking or not), which the engine's one set of defaults can't do.
//! - `context`: how many tokens each model gets, by the computer's memory.
//! src/sampling.js is the page's copy of the same table (keep the two the same).

use serde_json::{json, Value};

/// One set of sampling settings. None = not published: the request or the engine decides.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sampling {
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub top_k: Option<i32>,
    pub min_p: Option<f32>,
    pub presence_penalty: Option<f32>,
    pub repeat_penalty: Option<f32>,
}

const NONE: Sampling =
    Sampling { temperature: None, top_p: None, top_k: None, min_p: None, presence_penalty: None, repeat_penalty: None };

const fn qwen(temperature: f32, top_p: f32, presence_penalty: f32) -> Sampling {
    Sampling {
        temperature: Some(temperature),
        top_p: Some(top_p),
        top_k: Some(20),
        min_p: Some(0.0),
        presence_penalty: Some(presence_penalty),
        repeat_penalty: Some(1.0),
    }
}

/// The models that think before answering unless a request says `enable_thinking: false` (Qwen3.5 and
/// Qwen3.8 templates: thinking is the default).
pub fn thinks_by_default(id: &str) -> bool {
    matches!(id, "mini" | "lite" | "pro" | "ultra" | "titan" | "coder" | "qwen4-iq1" | "qwen4" | "qwen4-iq3" | "qwen4-iq4" | "qwen4-heretic")
}

/// The publisher's settings for model `id`, thinking or not.
/// - legend (BitNet b1.58 2B4T): generation_config.json: do_sample, temperature 0.6, top_p 0.9.
/// - plus (Falcon3 10B 1.58-bit): TII publishes no sampling (generation_config.json has only the token
///   ids), so nothing is set here.
/// - mini, lite and pro (Ternary Bonsai 2 2B, 4B and 9B): PrismML's cards (the same numbers on all three), thinking temp 1.0 / top_p 0.95 / top_k 20 / min_p 0 /
///   presence 1.0; not thinking 0.7 / 0.8 / 20 / 0 / presence 1.5; repetition penalty 1.0.
/// - ultra, coder (Ternary Bonsai 2.5 27B) and titan (Qwen3.8-27B): PrismML's, Qwen's and Unsloth's cards,
///   thinking 1.0 / 0.95 / 20 / 0 / presence 0; not thinking 0.7 / 0.8 / 20 / 0 / presence 1.5. The cards
///   give no separate coding setting (Bonsai 2.5's coding scores were measured with the general one).
///   Coder keeps presence 0 when not thinking: a presence penalty over the last 64 tokens pushes a model
///   away from the brackets and names code keeps reusing (Qwen3.5's card sets 0 for precise coding).
/// - qwen4, qwen4-iq3, qwen4-iq4 (Qwen4-35B-A3B, Unsloth's guide, Dec 2026): thinking 1.0 / 0.95 / 20 / 0 /
///   presence 0; not thinking 0.7 / 0.8 / 20 / 0 / presence 1.5. For its 1- and 2-bit files (our 16 GB
///   size, UD-IQ2_XXS) the guide adds min_p 0.01 and presence 1.5 in both modes, against loops; the
///   1-bit size (qwen4-iq1, UD-IQ1_M) gets the same.
/// - qwen4-heretic (Qwen4-35B-A3B-Heretic, its publisher's card, Dec 2026): temp 0.7 / top_p 0.85 /
///   top_k 20 / min_p 0.05, thinking or not; no presence or repetition penalty given.
pub fn for_model(id: &str, thinking: bool) -> Sampling {
    match id {
        "legend" => Sampling { temperature: Some(0.6), top_p: Some(0.9), ..NONE },
        "qwen4-heretic" => Sampling { min_p: Some(0.05), presence_penalty: None, ..qwen(0.7, 0.85, 0.0) },
        "qwen4" | "qwen4-iq1" => Sampling { min_p: Some(0.01), ..if thinking { qwen(1.0, 0.95, 1.5) } else { qwen(0.7, 0.8, 1.5) } },
        "qwen4-iq3" | "qwen4-iq4" if thinking => qwen(1.0, 0.95, 0.0),
        "qwen4-iq3" | "qwen4-iq4" => qwen(0.7, 0.8, 1.5),
        "mini" | "lite" | "pro" if thinking => qwen(1.0, 0.95, 1.0),
        "ultra" | "titan" | "coder" if thinking => qwen(1.0, 0.95, 0.0),
        "coder" => qwen(0.7, 0.8, 0.0),
        "mini" | "lite" | "pro" | "ultra" | "titan" => qwen(0.7, 0.8, 1.5),
        _ => NONE,
    }
}

/// Engine command-line defaults for model `id` (its default mode). llama-server (v1.1.1, server-schema.cpp)
/// and the BitNet engine's server (examples/server/server.cpp) both use these as the defaults of every
/// request; a request's own values still win. Flags checked in both engines' common/arg.cpp.
pub fn engine_args(id: &str) -> Vec<String> {
    let s = for_model(id, thinks_by_default(id));
    let mut a = Vec::new();
    let mut put = |flag: &str, v: Option<String>| {
        if let Some(v) = v {
            a.push(flag.to_string());
            a.push(v);
        }
    };
    put("--temp", s.temperature.map(num));
    put("--top-p", s.top_p.map(num));
    put("--top-k", s.top_k.map(|k| k.to_string()));
    put("--min-p", s.min_p.map(num));
    put("--presence-penalty", s.presence_penalty.map(num));
    a
}

fn num(v: f32) -> String {
    let s = format!("{v:.2}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// Whether an API request lets model `id` think (its template's default unless it says otherwise).
pub fn request_thinks(id: &str, data: &Value) -> bool {
    thinks_by_default(id) && data["chat_template_kwargs"]["enable_thinking"].as_bool() != Some(false)
}

/// Fill in the model's settings a caller left out, for the mode the request asks for. Only for chat
/// requests; `/v1/completions` (raw text) has no thinking mode, so it gets the engine's defaults.
pub fn fill_request(id: &str, data: &mut Value) {
    let s = for_model(id, request_thinks(id, data));
    let Some(obj) = data.as_object_mut() else { return };
    let mut put = |key: &str, v: Option<Value>| {
        if let Some(v) = v {
            obj.entry(key).or_insert(v);
        }
    };
    put("temperature", s.temperature.map(val));
    put("top_p", s.top_p.map(val));
    put("top_k", s.top_k.map(|v| json!(v)));
    put("min_p", s.min_p.map(val));
    put("presence_penalty", s.presence_penalty.map(val));
}

/// A setting as JSON, written as on the card (0.95, not 0.949999988 from the f32).
fn val(v: f32) -> Value {
    json!(num(v).parse::<f64>().unwrap_or(f64::from(v)))
}

// ---------------- how much the model can see ----------------

/// The longer context PrismML's cards use in their own llama-server examples (`-c 32768`); the models
/// themselves take 262,144 tokens. With thinking on, PrismML asks for at least 8,192 tokens of answer room,
/// which leaves a 16K context little for the conversation.
const LONG: u32 = 32_768;

/// Tokens model `m` gets on a computer with `ram_gb` of memory. The catalog's `context` is what the
/// picker's memory number (`uses_gb`) was worked out for, so a computer at the model's minimum gets
/// exactly that. With 8 GB more than the minimum, Mini, Lite, Pro, Ultra and Coder get 32K: their conversation memory
/// is small (only every 4th layer keeps one; 4 KV heads of 256), so the extra 16K tokens cost about
/// 0.29 GB for Pro (8 layers, 8-bit) and 0.30 GB for Ultra/Coder (16 layers, 4-bit), well inside the
/// spare 8 GB. Titan keeps 32K (its 32 GB tier is planned for it); the BitNet models keep 4,096 (BitNet
/// b1.58 2B4T's whole window; Falcon3 takes 32K, but its 16-bit memory is 160 KB a token on the BitNet
/// engine, whose long prompts crashed before, so it stays where it was measured). Qwen 4 keeps its
/// catalog window: 8K for the 16 GB size, whose model barely fits, 16K for 24 GB and 32K for 32 GB.
pub fn context_for(m: &crate::models::ModelSpec, ram_gb: u64) -> u32 {
    // Under 8 GB the conversation memory of a 16K context is too much to spare: 8K is plenty for chat.
    if m.engine == crate::models::Engine::Gguf && ram_gb > 0 && ram_gb < 8 {
        return m.context.min(LOW_RAM_CONTEXT);
    }
    let long = matches!(m.id, "mini" | "lite" | "pro" | "ultra" | "coder");
    if long && ram_gb >= m.min_ram_gb + 8 {
        LONG.max(m.context)
    } else {
        m.context
    }
}

/// `context_for` on this computer (its memory is read once).
pub fn context(m: &crate::models::ModelSpec) -> u32 {
    context_for(m, crate::models::ram_gb())
}
const LOW_RAM_CONTEXT: u32 = 8192;

// ---------------- shared links (share.rs) ----------------

/// The request a shared-link question sends: short answers without thinking (a thinking model would
/// spend the whole small answer budget thinking and say nothing), the model's own non-thinking settings,
/// and only as many of the latest messages as fit what the model can see. `msgs[0]` is the system message.
pub fn share_body(id: Option<&str>, mut msgs: Vec<Value>, max_tokens: u32, context: u32) -> Value {
    // About 3.2 characters a token for English (as the page counts) and one a character for other scripts
    // (Chinese, Japanese, Korean…), plus a little for each message's markers.
    let count = |c: &str| {
        let (ascii, other) = c.chars().fold((0u32, 0u32), |(a, o), ch| if ch.is_ascii() { (a + 1, o) } else { (a, o + 1) });
        ascii * 10 / 32 + other
    };
    let tokens = |m: &Value| m["content"].as_str().map_or(0, count) + 8;
    let room = context.saturating_sub(max_tokens + 64);
    while msgs.len() > 2 && msgs.iter().map(tokens).sum::<u32>() > room {
        msgs.remove(1);
    }
    // Still too long with only the question: its start is cut so the newest words go.
    let total: u32 = msgs.iter().map(tokens).sum();
    if total > room {
        if let Some(last) = msgs.last_mut() {
            let text = last["content"].as_str().unwrap_or("").to_string();
            let over = (total - room) as f32;
            let chars: Vec<char> = text.chars().collect();
            let (mut cut, mut from) = (0f32, 0usize);
            while cut < over && from < chars.len() {
                cut += if chars[from].is_ascii() { 0.3125 } else { 1.0 };
                from += 1;
            }
            last["content"] = json!(chars[from..].iter().collect::<String>());
        }
    }
    while msgs.len() > 2 && msgs[1]["role"] != "user" {
        msgs.remove(1);
    }
    let mut body = json!({ "messages": msgs, "max_tokens": max_tokens, "temperature": 0.6, "cache_prompt": true });
    if let Some(id) = id {
        if thinks_by_default(id) {
            body["chat_template_kwargs"] = json!({ "enable_thinking": false });
        }
        let s = for_model(id, false);
        if let Some(t) = s.temperature {
            body["temperature"] = val(t);
        }
        fill_request(id, &mut body);
        match id {
            "legend" => body["stop"] = json!(["User:", "<|eot_id|>"]),
            "plus" => body["stop"] = json!(["<|user|>"]),
            _ => {}
        }
    }
    body
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{spec, CATALOG};

    fn args(id: &str) -> String {
        engine_args(id).join(" ")
    }

    #[test]
    fn shared_questions_in_other_scripts_fit() {
        let long = "你好".repeat(1000); // 2,000 characters: about 2,000 tokens, not 625
        let msgs = vec![json!({ "role": "system", "content": "Be brief." }), json!({ "role": "user", "content": long.clone() }), json!({ "role": "assistant", "content": long.clone() }), json!({ "role": "user", "content": long.repeat(3) })];
        let b = share_body(None, msgs, 400, 4096);
        let m = b["messages"].as_array().unwrap();
        let chars: usize = m.iter().map(|x| x["content"].as_str().unwrap().chars().count()).sum();
        assert_eq!(m.len(), 2, "only the system message and the question are left");
        assert!(chars < 3700, "{chars} characters still sent");
    }

    #[test]
    fn every_model_gets_its_cards_settings() {
        // PrismML's Ternary Bonsai 2 9B card.
        assert_eq!(for_model("pro", true), qwen(1.0, 0.95, 1.0));
        assert_eq!(for_model("pro", false), qwen(0.7, 0.8, 1.5));
        // Qwen3.8 / Ternary Bonsai 2.5 / Unsloth cards.
        for id in ["ultra", "titan", "coder"] {
            assert_eq!(for_model(id, true), qwen(1.0, 0.95, 0.0), "{id}");
        }
        assert_eq!(for_model("ultra", false), qwen(0.7, 0.8, 1.5));
        assert_eq!(for_model("titan", false), qwen(0.7, 0.8, 1.5));
        assert_eq!(for_model("coder", false).presence_penalty, Some(0.0));
        // Qwen 4 (Unsloth's guide); the 2-bit size gets the guide's settings against loops.
        assert_eq!(for_model("qwen4-iq4", true), qwen(1.0, 0.95, 0.0));
        assert_eq!(for_model("qwen4-iq3", false), qwen(0.7, 0.8, 1.5));
        assert_eq!(for_model("qwen4", true), Sampling { min_p: Some(0.01), ..qwen(1.0, 0.95, 1.5) });
        assert_eq!(args("qwen4"), "--temp 1 --top-p 0.95 --top-k 20 --min-p 0.01 --presence-penalty 1.5");
        assert_eq!(for_model("qwen4-iq1", false), for_model("qwen4", false));
        // Qwen 4 Uncensored: its publisher's card.
        assert_eq!(for_model("qwen4-heretic", true), for_model("qwen4-heretic", false));
        assert_eq!(for_model("qwen4-heretic", true).min_p, Some(0.05));
        assert_eq!(for_model("qwen4-heretic", true).top_p, Some(0.85));
        // BitNet b1.58 2B4T generation_config.json.
        assert_eq!(for_model("legend", false), Sampling { temperature: Some(0.6), top_p: Some(0.9), ..NONE });
        // Falcon3: nothing published.
        assert_eq!(for_model("plus", false), NONE);
        // Every catalog model is covered on purpose.
        for m in CATALOG {
            assert!(
                matches!(m.id, "mini" | "legend" | "lite" | "plus" | "pro" | "ultra" | "titan" | "coder" | "qwen4-iq1" | "qwen4" | "qwen4-iq3" | "qwen4-iq4" | "qwen4-heretic"),
                "{}: add its settings",
                m.id
            );
            assert_eq!(thinks_by_default(m.id), m.tools, "{}", m.id);
        }
    }

    #[test]
    fn engine_defaults_are_the_default_mode() {
        assert_eq!(args("pro"), "--temp 1 --top-p 0.95 --top-k 20 --min-p 0 --presence-penalty 1");
        assert_eq!(args("ultra"), "--temp 1 --top-p 0.95 --top-k 20 --min-p 0 --presence-penalty 0");
        assert_eq!(args("titan"), args("ultra"));
        assert_eq!(args("coder"), args("ultra"));
        assert_eq!(args("legend"), "--temp 0.6 --top-p 0.9");
        assert_eq!(args("plus"), "");
        assert_eq!(num(0.95), "0.95");
        assert_eq!(num(0.8), "0.8");
    }

    #[test]
    fn api_fills_only_what_the_caller_left_out() {
        let mut d = json!({ "messages": [], "temperature": 0.2 });
        fill_request("pro", &mut d);
        assert_eq!(d["temperature"], json!(0.2)); // the caller's own
        assert_eq!(d["top_p"], json!(0.95));
        assert_eq!(d["presence_penalty"], json!(1.0));
        assert_eq!(d["min_p"], json!(0.0));
        assert!(request_thinks("pro", &d));

        let mut d = json!({ "messages": [], "chat_template_kwargs": { "enable_thinking": false } });
        fill_request("ultra", &mut d);
        assert!(!request_thinks("ultra", &d));
        assert_eq!(d["temperature"], json!(0.7));
        assert_eq!(d["top_p"], json!(0.8));
        assert_eq!(d["presence_penalty"], json!(1.5));

        let mut d = json!({ "messages": [] });
        fill_request("plus", &mut d);
        assert_eq!(d, json!({ "messages": [] }));
        fill_request("legend", &mut d);
        assert_eq!(d["temperature"], json!(0.6));
        assert_eq!(d["top_p"], json!(0.9));
        assert!(d.get("presence_penalty").is_none());
    }

    #[test]
    fn context_fits_the_memory_the_picker_promises() {
        let m = |id| spec(id).unwrap();
        // At each model's minimum: exactly what uses_gb was worked out for.
        for x in CATALOG {
            // Never more than uses_gb was worked out for (less under 8 GB).
            assert!(context_for(x, x.min_ram_gb) <= x.context, "{}", x.id);
        }
        // Little memory: 8K for the llama.cpp models, BitNet's 4K unchanged.
        assert_eq!(context_for(m("mini"), 4), 8192);
        assert_eq!(context_for(m("lite"), 6), 8192);
        assert_eq!(context_for(m("mini"), 8), 16_384);
        assert_eq!(context_for(m("legend"), 4), 4096);
        assert_eq!(context_for(m("pro"), 8), 16_384);
        assert_eq!(context_for(m("pro"), 16), 32_768);
        assert_eq!(context_for(m("ultra"), 16), 16_384);
        assert_eq!(context_for(m("ultra"), 24), 32_768);
        assert_eq!(context_for(m("coder"), 32), 32_768);
        assert_eq!(context_for(m("titan"), 64), 32_768);
        assert_eq!(context_for(m("legend"), 64), 4096);
        assert_eq!(context_for(m("plus"), 64), 4096);
        // Qwen 4: a shorter window on smaller computers (8K on 16 GB), its memory is the model's.
        assert_eq!(context_for(m("qwen4"), 16), 8192);
        assert_eq!(context_for(m("qwen4-iq1"), 16), 8192);
        assert_eq!(context_for(m("qwen4-heretic"), 64), 8192);
        assert_eq!(context_for(m("qwen4-iq3"), 24), 16_384);
        assert_eq!(context_for(m("qwen4-iq4"), 64), 32_768);
        // The extra memory a 32K context needs stays far inside the 8 GB more the rule asks for:
        // KV numbers per token x bytes per number x 16,384 more tokens.
        let pro = 8.0 * 4.0 * 256.0 * 2.0 * (34.0 / 32.0) * 16_384.0 / 1e9; // 8-bit
        let ultra = 16.0 * 4.0 * 256.0 * 2.0 * (18.0 / 32.0) * 16_384.0 / 1e9; // 4-bit
        assert!(pro < 0.3 && ultra < 0.31, "{pro} {ultra}");
        // Even at 16-bit (the engine refused the smaller kinds) Ultra stays well inside 60% of 24 GB.
        let ultra16 = 16.0 * 4.0 * 256.0 * 2.0 * 2.0 * 32_768.0 / 1e9;
        assert!(f64::from(m("ultra").uses_gb) - 0.30 + ultra16 < 24.0 * 0.6);
    }

    #[test]
    fn shared_links_answer_without_thinking_and_fit() {
        let sys = json!({ "role": "system", "content": "You are New Horizon." });
        let long = "x".repeat(2000);
        let mut msgs = vec![sys.clone()];
        for i in 0..6 {
            msgs.push(json!({ "role": if i % 2 == 0 { "user" } else { "assistant" }, "content": long }));
        }
        msgs.push(json!({ "role": "user", "content": "And now?" }));
        // A 4,096-token model: 7 x 2,000 characters would not fit with 400 tokens to answer.
        let b = share_body(Some("legend"), msgs.clone(), 400, 4096);
        let kept = b["messages"].as_array().unwrap();
        assert!(kept.len() < msgs.len() && kept.len() >= 2);
        assert_eq!(kept[0], sys);
        assert_eq!(kept[1]["role"], "user");
        assert_eq!(kept.last().unwrap()["content"], "And now?");
        let chars: usize = kept.iter().map(|m| m["content"].as_str().unwrap().len()).sum();
        assert!((chars as f64 / 3.2) as u32 + 400 < 4096);
        assert_eq!(b["temperature"], json!(0.6));
        assert_eq!(b["top_p"], json!(0.9));
        assert_eq!(b["stop"], json!(["User:", "<|eot_id|>"]));

        let b = share_body(Some("pro"), msgs.clone(), 400, 16_384);
        assert_eq!(b["messages"].as_array().unwrap().len(), msgs.len()); // all fit
        assert_eq!(b["chat_template_kwargs"]["enable_thinking"], json!(false));
        assert_eq!(b["temperature"], json!(0.7));
        assert_eq!(b["presence_penalty"], json!(1.5));

        let b = share_body(Some("plus"), msgs.clone(), 400, 4096);
        assert_eq!(b["temperature"], json!(0.6)); // nothing published: as before
        assert_eq!(b["stop"], json!(["<|user|>"]));
        assert!(b.get("chat_template_kwargs").is_none());
    }
}
