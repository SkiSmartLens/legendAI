//! Cloud models with your own keys (0.8.0, Stage 1 of the roadmap).
//!
//! New Horizon stays fully offline until someone adds a provider. A provider is a cloud service (OpenAI,
//! Anthropic, Google Gemini, or any service that speaks OpenAI's format, such as OpenRouter, Groq,
//! Mistral, DeepSeek, or Ollama and LM Studio on this computer) and the key the person got from it.
//!
//! - The page asks a cloud model exactly as it asks the engine on this computer: an OpenAI
//!   chat-completions body, answered as an OpenAI-style stream (src/cloudlink.js uses the same channel
//!   messages as enginekey.rs). The adapters here turn that body into Anthropic's or Gemini's own format
//!   and their answers back into OpenAI pieces, so chat, tools, pictures and thinking all work.
//! - Keys live in the computer's password store (secrets.rs) under `provider/<id>`. The page sends a
//!   key once and never gets it back: it sees only the last four characters. A key is sent only to the
//!   address the provider had when the key was saved; changing the address forgets the key.
//! - Privacy is checked here, not only shown in the page: "Local only" for the whole app, "Local only"
//!   per project, and a project's files and memory go to a provider only after a yes for that project
//!   and that provider (`cloudOk` in the project). Share online and the local API never reach this
//!   file: they serve only the engine on this computer, so nobody else can spend the person's credit.
//! - Every answer is written in the usage log (db.rs `usage`) with its tokens and, when the person set
//!   prices for the model, its cost. A monthly limit per provider stops cloud calls when it is reached.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{ipc::Channel, AppHandle, Manager};

const FILE: &str = "providers.json";

#[derive(Clone, Copy, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// OpenAI itself (max_completion_tokens, reasoning_effort).
    Openai,
    Anthropic,
    Gemini,
    /// Any service that speaks OpenAI's chat-completions format.
    Compatible,
}

#[derive(Clone, Serialize, Deserialize, Debug, Default, PartialEq)]
pub struct CloudModel {
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// Dollars per million tokens, when the person entered them (prices change, so none ship with the app).
    #[serde(default)]
    pub price_in: Option<f64>,
    #[serde(default)]
    pub price_out: Option<f64>,
    #[serde(default)]
    pub context: Option<u32>,
    #[serde(default)]
    pub tools: bool,
    #[serde(default)]
    pub vision: bool,
    /// "fast", "balanced" or "best": how the router ranks it (src/router.js).
    #[serde(default)]
    pub tier: Option<String>,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Provider {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub models: Vec<CloudModel>,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Dollars per calendar month; cloud calls stop once the logged cost reaches it.
    #[serde(default)]
    pub monthly_limit: Option<f64>,
    /// The preset it came from ("openai", "ollama", ...), for its icon and help text.
    #[serde(default)]
    pub preset: Option<String>,
    /// The address the saved key belongs to (set when a key is saved).
    #[serde(default)]
    pub key_for: Option<String>,
    /// The key's last four characters, to show without reading the password store (a Mac asks first).
    #[serde(default)]
    pub key_tail: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct Config {
    #[serde(default)]
    pub local_only: bool,
    #[serde(default)]
    pub providers: Vec<Provider>,
    /// 0.8: the most to spend on all cloud models together in a calendar month (dollars), if set.
    #[serde(default)]
    pub monthly_budget: Option<f64>,
}

/// The services offered in "Add a provider": kind, name, address, whether a key is needed, where to get one.
pub const PRESETS: &[(&str, Kind, &str, &str, bool, &str)] = &[
    ("openai", Kind::Openai, "OpenAI", "https://api.openai.com/v1", true, "https://platform.openai.com/api-keys"),
    ("anthropic", Kind::Anthropic, "Anthropic", "https://api.anthropic.com", true, "https://console.anthropic.com/settings/keys"),
    ("gemini", Kind::Gemini, "Google Gemini", "https://generativelanguage.googleapis.com", true, "https://aistudio.google.com/apikey"),
    ("openrouter", Kind::Compatible, "OpenRouter", "https://openrouter.ai/api/v1", true, "https://openrouter.ai/keys"),
    ("groq", Kind::Compatible, "Groq", "https://api.groq.com/openai/v1", true, "https://console.groq.com/keys"),
    ("mistral", Kind::Compatible, "Mistral", "https://api.mistral.ai/v1", true, "https://console.mistral.ai/api-keys"),
    ("deepseek", Kind::Compatible, "DeepSeek", "https://api.deepseek.com/v1", true, "https://platform.deepseek.com/api_keys"),
    ("together", Kind::Compatible, "Together AI", "https://api.together.xyz/v1", true, "https://api.together.ai/settings/api-keys"),
    ("xai", Kind::Compatible, "xAI (Grok)", "https://api.x.ai/v1", true, "https://console.x.ai"),
    ("fireworks", Kind::Compatible, "Fireworks AI", "https://api.fireworks.ai/inference/v1", true, "https://fireworks.ai/account/api-keys"),
    ("cerebras", Kind::Compatible, "Cerebras", "https://api.cerebras.ai/v1", true, "https://cloud.cerebras.ai"),
    ("perplexity", Kind::Compatible, "Perplexity", "https://api.perplexity.ai", true, "https://www.perplexity.ai/settings/api"),
    ("ollama", Kind::Compatible, "Ollama (this computer)", "http://127.0.0.1:11434/v1", false, "https://ollama.com/download"),
    ("lmstudio", Kind::Compatible, "LM Studio (this computer)", "http://127.0.0.1:1234/v1", false, "https://lmstudio.ai"),
    ("custom", Kind::Compatible, "Other (OpenAI-compatible)", "", true, ""),
];

// ---------------- the saved list ----------------

static CONFIG: Mutex<Option<(PathBuf, Config)>> = Mutex::new(None);

fn path_of(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

pub fn load(dir: &Path) -> Config {
    let mut g = CONFIG.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((d, c)) = g.as_ref() {
        if d == dir {
            return c.clone();
        }
    }
    let c: Config = crate::store::read_file(&path_of(dir)).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    *g = Some((dir.to_path_buf(), c.clone()));
    c
}

pub fn save(dir: &Path, c: &Config) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_vec_pretty(c).map_err(|e| e.to_string())?;
    crate::store::write_file(&path_of(dir), &text, true).map_err(|e| format!("Couldn't save the providers: {e}"))?;
    *CONFIG.lock().unwrap_or_else(|e| e.into_inner()) = Some((dir.to_path_buf(), c.clone()));
    Ok(())
}

pub fn account(id: &str) -> String {
    format!("provider/{id}")
}

/// The address a request may go to: https, or plain http only to this computer.
pub fn check_url(url: &str) -> Result<url::Url, String> {
    let u = url::Url::parse(url.trim()).map_err(|_| "That address isn't a web address.".to_string())?;
    let local = matches!(u.host_str(), Some("127.0.0.1") | Some("localhost") | Some("[::1]") | Some("::1"));
    match u.scheme() {
        "https" => Ok(u),
        "http" if local => Ok(u),
        "http" => Err("Use an https address (plain http is only allowed for a server on this computer).".into()),
        _ => Err("That address isn't a web address.".into()),
    }
}

fn clean_id(s: &str) -> String {
    let mut out: String = s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(40).collect();
    if out.is_empty() {
        out = "provider".into();
    }
    out
}

// ---------------- requests: OpenAI shape in, each provider's shape out ----------------

/// What the page's body asked for, beyond the messages.
fn effort_of(body: &Value) -> &str {
    body.get("nh_effort").and_then(Value::as_str).unwrap_or("medium")
}
fn thinks(effort: &str) -> bool {
    matches!(effort, "high" | "xhigh" | "max")
}

fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|p| if p.get("type").and_then(Value::as_str) == Some("text") { p.get("text").and_then(Value::as_str) } else { None })
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// "data:image/png;base64,AAA" -> ("image/png", "AAA").
fn data_url(url: &str) -> Option<(String, String)> {
    let rest = url.strip_prefix("data:")?;
    let (head, data) = rest.split_once(',')?;
    let mime = head.strip_suffix(";base64")?;
    Some((mime.to_string(), data.to_string()))
}

const OPENAI_KEEP: &[&str] = &[
    "messages", "stream", "temperature", "top_p", "max_tokens", "stop", "tools", "tool_choice", "response_format", "seed",
    "presence_penalty", "frequency_penalty", "parallel_tool_calls",
];
/// What a retry leaves out after a provider refused a setting.
const OPTIONAL: &[&str] = &["temperature", "top_p", "stop", "stream_options", "reasoning_effort", "presence_penalty", "frequency_penalty", "seed", "parallel_tool_calls"];

/// The body for OpenAI and OpenAI-compatible services: only what they know (llama.cpp's own settings,
/// such as min_p or chat_template_kwargs, are left out), always streamed, with token counts.
/// 0.8: tool-call ids every provider takes. A chat that used tools with Gemini carries ids like
/// "nhsig:<long signature>|0" and repeats "call_0" in every turn; OpenAI wants ids of 40 characters or fewer
/// and Anthropic wants [A-Za-z0-9_-] ids that don't repeat. Each id that isn't safe (or was used in an earlier
/// turn) gets a short one made from it, and the tool results that answer it follow.
fn safe_tool_ids(msgs: &mut [Value]) {
    use std::hash::{Hash, Hasher};
    let ok = |s: &str| !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    let mut seen = std::collections::HashSet::new();
    let mut map: HashMap<String, String> = HashMap::new();
    for (turn, m) in msgs.iter_mut().enumerate() {
        if let Some(calls) = m.get_mut("tool_calls").and_then(Value::as_array_mut) {
            for c in calls.iter_mut() {
                let orig = c.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                let id = if ok(&orig) && !seen.contains(&orig) {
                    orig.clone()
                } else {
                    let mut h = std::collections::hash_map::DefaultHasher::new();
                    orig.hash(&mut h);
                    format!("call_{turn}_{:x}", h.finish())
                };
                seen.insert(id.clone());
                map.insert(orig, id.clone());
                if let Some(o) = c.as_object_mut() {
                    o.insert("id".into(), json!(id));
                }
            }
        } else if m.get("role").and_then(Value::as_str) == Some("tool") {
            let orig = m.get("tool_call_id").and_then(Value::as_str).unwrap_or("").to_string();
            if let Some(id) = map.get(&orig).cloned() {
                if let Some(o) = m.as_object_mut() {
                    o.insert("tool_call_id".into(), json!(id));
                }
            }
        }
    }
}

pub fn to_openai(body: &Value, model: &str, kind: Kind) -> Value {
    let mut out = Map::new();
    if let Some(o) = body.as_object() {
        for k in OPENAI_KEEP {
            if let Some(v) = o.get(*k) {
                out.insert((*k).to_string(), v.clone());
            }
        }
    }
    out.insert("model".into(), json!(model));
    out.insert("stream".into(), json!(true));
    out.insert("stream_options".into(), json!({ "include_usage": true }));
    // Messages keep only the fields the format has (the page adds none, but a chat's own may ride along).
    if let Some(msgs) = out.get_mut("messages").and_then(Value::as_array_mut) {
        safe_tool_ids(msgs);
        for m in msgs.iter_mut() {
            if let Some(o) = m.as_object_mut() {
                o.retain(|k, _| matches!(k.as_str(), "role" | "content" | "tool_calls" | "tool_call_id" | "name"));
                if o.get("content").is_some_and(Value::is_null) && !o.contains_key("tool_calls") {
                    o.insert("content".into(), json!(""));
                }
            }
        }
    }
    if let Some(Value::String(s)) = out.get("stop") {
        let s = s.clone();
        out.insert("stop".into(), json!([s]));
    }
    if kind == Kind::Openai {
        let given = out.remove("max_tokens").and_then(|n| n.as_u64());
        let effort = effort_of(body);
        if reasons(model) {
            // Reasoning models think before every answer and count it in the token limit: room for both,
            // a low effort unless the person asked for more, and no sampling settings (they refuse them).
            let room = if thinks(effort) { 12000 } else { 3000 };
            out.insert("max_completion_tokens".into(), json!(given.unwrap_or(2000) + room));
            out.insert("reasoning_effort".into(), json!(match effort { "high" => "medium", "xhigh" | "max" => "high", _ => "low" }));
            out.remove("temperature");
            out.remove("top_p");
        } else if let Some(n) = given {
            out.insert("max_completion_tokens".into(), json!(n));
        }
    }
    Value::Object(out)
}

/// OpenAI's reasoning models (o1, o3, o4, gpt-5 and later).
fn reasons(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    let m = m.rsplit('/').next().unwrap_or(&m).to_string();
    ["o1", "o3", "o4"].iter().any(|p| m == *p || m.starts_with(&format!("{p}-"))) || m.starts_with("gpt-5") || m.starts_with("gpt-6")
}

fn finish_of_anthropic(reason: &str) -> &'static str {
    match reason {
        "max_tokens" => "length",
        "tool_use" => "tool_calls",
        "refusal" => "content_filter",
        _ => "stop",
    }
}

/// Anthropic's Messages format: system apart, roles taking turns, pictures and tool results as blocks.
pub fn to_anthropic(body: &Value, model: &str) -> Value {
    let mut system = Vec::new();
    let mut out: Vec<Value> = Vec::new();
    let push = |out: &mut Vec<Value>, role: &str, blocks: Vec<Value>| {
        if blocks.is_empty() {
            return;
        }
        if let Some(last) = out.last_mut() {
            if last["role"] == role {
                if let Some(arr) = last["content"].as_array_mut() {
                    arr.extend(blocks);
                    return;
                }
            }
        }
        out.push(json!({ "role": role, "content": blocks }));
    };
    let mut msgs: Vec<Value> = body.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    safe_tool_ids(&mut msgs);
    for m in msgs.iter() {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("user");
        let content = m.get("content").cloned().unwrap_or(Value::Null);
        match role {
            "system" | "developer" => {
                let t = text_of(&content);
                if !t.trim().is_empty() {
                    system.push(t);
                }
            }
            "tool" => {
                let id = m.get("tool_call_id").and_then(Value::as_str).unwrap_or("");
                let t = text_of(&content);
                push(&mut out, "user", vec![json!({ "type": "tool_result", "tool_use_id": id, "content": if t.is_empty() { "(empty)".to_string() } else { t } })]);
            }
            "assistant" => {
                let mut blocks = Vec::new();
                let t = text_of(&content);
                if !t.trim().is_empty() {
                    blocks.push(json!({ "type": "text", "text": t }));
                }
                for c in m.get("tool_calls").and_then(Value::as_array).into_iter().flatten() {
                    let f = &c["function"];
                    let args = f.get("arguments").and_then(Value::as_str).unwrap_or("{}");
                    let input: Value = serde_json::from_str(args).ok().filter(Value::is_object).unwrap_or_else(|| json!({}));
                    blocks.push(json!({ "type": "tool_use", "id": c.get("id").and_then(Value::as_str).unwrap_or("call"), "name": f.get("name").and_then(Value::as_str).unwrap_or("tool"), "input": input }));
                }
                push(&mut out, "assistant", blocks);
            }
            _ => {
                let mut blocks = Vec::new();
                match &content {
                    Value::Array(parts) => {
                        for p in parts {
                            match p.get("type").and_then(Value::as_str) {
                                Some("text") => {
                                    let t = p.get("text").and_then(Value::as_str).unwrap_or("");
                                    if !t.trim().is_empty() {
                                        blocks.push(json!({ "type": "text", "text": t }));
                                    }
                                }
                                Some("image_url") => {
                                    let url = p["image_url"].get("url").and_then(Value::as_str).unwrap_or("");
                                    if let Some((mime, data)) = data_url(url) {
                                        blocks.push(json!({ "type": "image", "source": { "type": "base64", "media_type": mime, "data": data } }));
                                    } else if url.starts_with("https://") {
                                        blocks.push(json!({ "type": "image", "source": { "type": "url", "url": url } }));
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    other => {
                        let t = text_of(other);
                        if !t.trim().is_empty() {
                            blocks.push(json!({ "type": "text", "text": t }));
                        }
                    }
                }
                push(&mut out, "user", blocks);
            }
        }
    }
    if out.first().is_some_and(|m| m["role"] != "user") {
        out.insert(0, json!({ "role": "user", "content": [{ "type": "text", "text": "(continue)" }] }));
    }
    if out.is_empty() {
        out.push(json!({ "role": "user", "content": [{ "type": "text", "text": "(empty)" }] }));
    }
    let mut req = json!({ "model": model, "messages": out, "stream": true });
    let o = req.as_object_mut().expect("object");
    let mut max = body.get("max_tokens").and_then(Value::as_u64).unwrap_or(8192).max(16);
    if !system.is_empty() {
        let text = system.join("\n\n");
        // A long system message (project files, memory, instructions) is cached by Anthropic, so the
        // next questions in the chat cost a tenth for that part (it must be about 1,024 tokens or more).
        if text.len() > 4500 {
            o.insert("system".into(), json!([{ "type": "text", "text": text, "cache_control": { "type": "ephemeral" } }]));
        } else {
            o.insert("system".into(), json!(text));
        }
    }
    let effort = effort_of(body);
    // Thinking with tools needs the earlier thinking blocks sent back, which the page doesn't keep, so a
    // conversation with tool calls in it goes without thinking.
    let tool_turns = body.get("messages").and_then(Value::as_array).is_some_and(|m| m.iter().any(|x| x.get("tool_calls").is_some_and(|t| t.as_array().is_some_and(|a| !a.is_empty())) || x.get("role").and_then(Value::as_str) == Some("tool")));
    if thinks(effort) && !tool_turns {
        let budget: u64 = match effort {
            "high" => 2048,
            "xhigh" => 8192,
            _ => 16000,
        };
        max = max.max(budget + 4096);
        o.insert("thinking".into(), json!({ "type": "enabled", "budget_tokens": budget }));
    } else {
        if let Some(t) = body.get("temperature").and_then(Value::as_f64) {
            o.insert("temperature".into(), json!(t.clamp(0.0, 1.0)));
        }
    }
    o.insert("max_tokens".into(), json!(max));
    let stops: Vec<String> = match body.get("stop") {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => vec![],
    };
    let stops: Vec<String> = stops.into_iter().filter(|s| !s.trim().is_empty()).collect();
    if !stops.is_empty() {
        o.insert("stop_sequences".into(), json!(stops));
    }
    if let Some(tools) = body.get("tools").and_then(Value::as_array) {
        let defs: Vec<Value> = tools
            .iter()
            .filter_map(|t| {
                let f = t.get("function")?;
                Some(json!({
                    "name": f.get("name")?.as_str()?,
                    "description": f.get("description").and_then(Value::as_str).unwrap_or(""),
                    "input_schema": f.get("parameters").cloned().filter(Value::is_object).unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
                }))
            })
            .collect();
        if !defs.is_empty() {
            o.insert("tools".into(), json!(defs));
            let choice = match body.get("tool_choice") {
                Some(Value::String(s)) if s == "required" => Some(json!({ "type": "any" })),
                Some(Value::String(s)) if s == "none" => Some(json!({ "type": "none" })),
                Some(Value::Object(c)) => c.get("function").and_then(|f| f.get("name")).and_then(Value::as_str).map(|n| json!({ "type": "tool", "name": n })),
                _ => None,
            };
            if let Some(c) = choice {
                o.insert("tool_choice".into(), c);
            }
        }
    }
    req
}

/// A JSON Schema cut down to what Gemini's older `parameters` field takes (no $schema, $ref, defaults,
/// additionalProperties, formats it doesn't know...).
fn schema_subset(v: &Value) -> Value {
    match v {
        Value::Object(o) => {
            let mut out = Map::new();
            for (k, x) in o {
                if matches!(k.as_str(), "$schema" | "$ref" | "$defs" | "definitions" | "$id" | "additionalProperties" | "default" | "examples" | "title" | "const" | "patternProperties" | "if" | "then" | "else" | "not" | "allOf" | "oneOf") {
                    continue;
                }
                if k == "format" && !matches!(x.as_str(), Some("enum") | Some("date-time")) {
                    continue;
                }
                if k == "type" && x.is_array() {
                    // ["string", "null"] -> "string" (nullable)
                    let first = x.as_array().and_then(|a| a.iter().find(|t| *t != "null")).cloned().unwrap_or(json!("string"));
                    out.insert("type".into(), first);
                    out.insert("nullable".into(), json!(true));
                    continue;
                }
                out.insert(k.clone(), schema_subset(x));
            }
            Value::Object(out)
        }
        Value::Array(a) => Value::Array(a.iter().map(schema_subset).collect()),
        other => other.clone(),
    }
}

/// A Gemini tool call's id carries its thought signature, which Gemini wants back with the call.
const SIG: &str = "nhsig:";

/// Gemini's generateContent format (tests: the model's name only changes how much it may think).
#[cfg(test)]
pub fn to_gemini(body: &Value) -> Value {
    to_gemini_for(body, "")
}

/// Gemini 2.5 and later think before answering, and the thinking counts in maxOutputTokens.
fn gemini_thinks(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    m.contains("2.5") || m.contains("gemini-3") || m.contains("gemini-4")
}

pub fn to_gemini_for(body: &Value, model: &str) -> Value {
    let mut system = Vec::new();
    let mut contents: Vec<Value> = Vec::new();
    let mut names: HashMap<String, String> = HashMap::new();
    let push = |contents: &mut Vec<Value>, role: &str, parts: Vec<Value>| {
        if parts.is_empty() {
            return;
        }
        if let Some(last) = contents.last_mut() {
            if last["role"] == role {
                if let Some(arr) = last["parts"].as_array_mut() {
                    arr.extend(parts);
                    return;
                }
            }
        }
        contents.push(json!({ "role": role, "parts": parts }));
    };
    for m in body.get("messages").and_then(Value::as_array).into_iter().flatten() {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("user");
        let content = m.get("content").cloned().unwrap_or(Value::Null);
        match role {
            "system" | "developer" => {
                let t = text_of(&content);
                if !t.trim().is_empty() {
                    system.push(t);
                }
            }
            "tool" => {
                let id = m.get("tool_call_id").and_then(Value::as_str).unwrap_or("");
                let name = names.get(id).cloned().unwrap_or_else(|| "tool".into());
                push(&mut contents, "user", vec![json!({ "functionResponse": { "name": name, "response": { "content": text_of(&content) } } })]);
            }
            "assistant" => {
                let mut parts = Vec::new();
                let t = text_of(&content);
                if !t.trim().is_empty() {
                    parts.push(json!({ "text": t }));
                }
                for c in m.get("tool_calls").and_then(Value::as_array).into_iter().flatten() {
                    let id = c.get("id").and_then(Value::as_str).unwrap_or("");
                    let f = &c["function"];
                    let name = f.get("name").and_then(Value::as_str).unwrap_or("tool").to_string();
                    names.insert(id.to_string(), name.clone());
                    let args: Value = f.get("arguments").and_then(Value::as_str).and_then(|a| serde_json::from_str(a).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
                    let mut part = json!({ "functionCall": { "name": name, "args": args } });
                    if let Some(sig) = id.strip_prefix(SIG).and_then(|r| r.split_once('|')).map(|(s, _)| s) {
                        part["thoughtSignature"] = json!(sig);
                    }
                    parts.push(part);
                }
                push(&mut contents, "model", parts);
            }
            _ => {
                let mut parts = Vec::new();
                match &content {
                    Value::Array(items) => {
                        for p in items {
                            match p.get("type").and_then(Value::as_str) {
                                Some("text") => {
                                    let t = p.get("text").and_then(Value::as_str).unwrap_or("");
                                    if !t.trim().is_empty() {
                                        parts.push(json!({ "text": t }));
                                    }
                                }
                                Some("image_url") => {
                                    if let Some((mime, data)) = p["image_url"].get("url").and_then(Value::as_str).and_then(data_url) {
                                        parts.push(json!({ "inline_data": { "mime_type": mime, "data": data } }));
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    other => {
                        let t = text_of(other);
                        if !t.trim().is_empty() {
                            parts.push(json!({ "text": t }));
                        }
                    }
                }
                push(&mut contents, "user", parts);
            }
        }
    }
    if contents.is_empty() {
        contents.push(json!({ "role": "user", "parts": [{ "text": "(empty)" }] }));
    }
    let mut req = json!({ "contents": contents });
    let o = req.as_object_mut().expect("object");
    if !system.is_empty() {
        o.insert("systemInstruction".into(), json!({ "parts": [{ "text": system.join("\n\n") }] }));
    }
    let mut gen = Map::new();
    if let Some(t) = body.get("temperature").and_then(Value::as_f64) {
        gen.insert("temperature".into(), json!(t.clamp(0.0, 2.0)));
    }
    if let Some(t) = body.get("top_p").and_then(Value::as_f64) {
        gen.insert("topP".into(), json!(t));
    }
    let thinking_model = gemini_thinks(model) && body.get("nh_plain").is_none();
    if let Some(n) = body.get("max_tokens").and_then(Value::as_u64) {
        gen.insert("maxOutputTokens".into(), json!(n.max(16) + if thinking_model { if thinks(effort_of(body)) { 12000 } else { 2048 } } else { 0 }));
    }
    let stops: Vec<String> = match body.get("stop") {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).map(str::to_string).collect(),
        _ => vec![],
    };
    let stops: Vec<String> = stops.into_iter().filter(|s| !s.trim().is_empty()).take(5).collect();
    if !stops.is_empty() {
        gen.insert("stopSequences".into(), json!(stops));
    }
    if thinks(effort_of(body)) && body.get("nh_plain").is_none() {
        gen.insert("thinkingConfig".into(), json!({ "includeThoughts": true }));
    } else if thinking_model {
        // Low effort: a small thinking budget, so the answer isn't spent on thoughts.
        gen.insert("thinkingConfig".into(), json!({ "thinkingBudget": 512 }));
    }
    if !gen.is_empty() {
        o.insert("generationConfig".into(), Value::Object(gen));
    }
    if let Some(tools) = body.get("tools").and_then(Value::as_array) {
        let decls: Vec<Value> = tools
            .iter()
            .filter_map(|t| {
                let f = t.get("function")?;
                let mut d = json!({ "name": f.get("name")?.as_str()?, "description": f.get("description").and_then(Value::as_str).unwrap_or("") });
                if let Some(p) = f.get("parameters").filter(|p| p.is_object()) {
                    // Full JSON Schema where Gemini takes it; its older OpenAPI subset after a refusal.
                    if body.get("nh_gemini_subset").is_some() {
                        d["parameters"] = schema_subset(p);
                    } else {
                        d["parametersJsonSchema"] = p.clone();
                    }
                }
                Some(d)
            })
            .collect();
        if !decls.is_empty() {
            o.insert("tools".into(), json!([{ "functionDeclarations": decls }]));
            let mode = match body.get("tool_choice") {
                Some(Value::String(s)) if s == "required" => Some(json!({ "mode": "ANY" })),
                Some(Value::String(s)) if s == "none" => Some(json!({ "mode": "NONE" })),
                Some(Value::Object(c)) => c.get("function").and_then(|f| f.get("name")).and_then(Value::as_str).map(|n| json!({ "mode": "ANY", "allowedFunctionNames": [n] })),
                _ => None,
            };
            if let Some(m) = mode {
                o.insert("toolConfig".into(), json!({ "functionCallingConfig": m }));
            }
        }
    }
    req
}

// ---------------- answers: each provider's stream out as OpenAI pieces ----------------

#[derive(Default, Debug, Clone, Copy, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    /// Of `input`: tokens read from the provider's prompt cache (billed at a fraction) and written to it.
    pub cache_read: u64,
    pub cache_write: u64,
    /// No counts came with the answer: these were estimated from its length.
    pub estimated: bool,
}

/// Turns one provider's stream events into OpenAI chat-completion chunks.
#[derive(Default)]
pub struct Translator {
    kind: Option<Kind>,
    /// Anthropic: content block index -> tool call index.
    blocks: HashMap<u64, usize>,
    tools: usize,
    pub usage: Usage,
    pub finish: Option<String>,
    pub chars: usize,
    pub error: Option<String>,
    /// The request's size in characters: the input estimate when the provider sends no counts.
    pub request_chars: usize,
}

fn chunk(delta: Value) -> Value {
    json!({ "object": "chat.completion.chunk", "choices": [{ "index": 0, "delta": delta, "finish_reason": Value::Null }] })
}

impl Translator {
    pub fn new(kind: Kind) -> Self {
        Translator { kind: Some(kind), ..Default::default() }
    }

    /// One `data:` line's JSON in, the chunks for the page out.
    pub fn feed(&mut self, ev: &Value) -> Vec<Value> {
        match self.kind.unwrap_or(Kind::Compatible) {
            Kind::Anthropic => self.anthropic(ev),
            Kind::Gemini => self.gemini(ev),
            _ => self.openai(ev),
        }
    }

    fn openai(&mut self, ev: &Value) -> Vec<Value> {
        if let Some(e) = ev.get("error") {
            self.error = Some(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| e.to_string()));
            return vec![];
        }
        if let Some(u) = ev.get("usage").filter(|u| u.is_object()) {
            self.usage.input = u.get("prompt_tokens").and_then(Value::as_u64).unwrap_or(self.usage.input);
            self.usage.cache_read = u.pointer("/prompt_tokens_details/cached_tokens").and_then(Value::as_u64).unwrap_or(self.usage.cache_read);
            self.usage.output = u.get("completion_tokens").and_then(Value::as_u64).unwrap_or(self.usage.output);
        }
        let Some(c) = ev.get("choices").and_then(|c| c.get(0)) else { return vec![] };
        if let Some(f) = c.get("finish_reason").and_then(Value::as_str) {
            self.finish = Some(f.to_string());
        }
        let mut d = c.get("delta").cloned().unwrap_or_else(|| json!({}));
        // OpenRouter and others call the thinking "reasoning"; the page reads reasoning_content.
        if let Some(r) = d.get("reasoning").and_then(Value::as_str).map(str::to_string) {
            if d.get("reasoning_content").is_none() {
                d["reasoning_content"] = json!(r);
            }
        }
        if let Some(o) = d.as_object_mut() {
            o.remove("reasoning");
            o.remove("reasoning_details");
        }
        self.chars += d.get("content").and_then(Value::as_str).map(str::len).unwrap_or(0);
        self.chars += d.get("reasoning_content").and_then(Value::as_str).map(str::len).unwrap_or(0);
        let empty = d.as_object().is_none_or(|o| o.values().all(|v| v.is_null() || v == "" ));
        if empty && c.get("finish_reason").is_none_or(Value::is_null) {
            return vec![];
        }
        let mut out = chunk(d);
        out["choices"][0]["finish_reason"] = c.get("finish_reason").cloned().unwrap_or(Value::Null);
        vec![out]
    }

    fn anthropic(&mut self, ev: &Value) -> Vec<Value> {
        match ev.get("type").and_then(Value::as_str).unwrap_or("") {
            "message_start" => {
                let u = &ev["message"]["usage"];
                let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
                self.usage.input = n("input_tokens") + n("cache_read_input_tokens") + n("cache_creation_input_tokens");
                self.usage.cache_read = n("cache_read_input_tokens");
                self.usage.cache_write = n("cache_creation_input_tokens");
                self.usage.output = n("output_tokens");
                vec![]
            }
            "content_block_start" => {
                let b = &ev["content_block"];
                if b.get("type").and_then(Value::as_str) == Some("tool_use") {
                    let i = self.tools;
                    self.tools += 1;
                    self.blocks.insert(ev.get("index").and_then(Value::as_u64).unwrap_or(0), i);
                    vec![chunk(json!({ "tool_calls": [{ "index": i, "id": b["id"], "type": "function", "function": { "name": b["name"], "arguments": "" } }] }))]
                } else {
                    vec![]
                }
            }
            "content_block_delta" => {
                let d = &ev["delta"];
                match d.get("type").and_then(Value::as_str).unwrap_or("") {
                    "text_delta" => {
                        let t = d.get("text").and_then(Value::as_str).unwrap_or("");
                        self.chars += t.len();
                        if t.is_empty() { vec![] } else { vec![chunk(json!({ "content": t }))] }
                    }
                    "thinking_delta" => {
                        let t = d.get("thinking").and_then(Value::as_str).unwrap_or("");
                        self.chars += t.len();
                        if t.is_empty() { vec![] } else { vec![chunk(json!({ "reasoning_content": t }))] }
                    }
                    "input_json_delta" => {
                        let i = self.blocks.get(&ev.get("index").and_then(Value::as_u64).unwrap_or(0)).copied().unwrap_or(0);
                        let t = d.get("partial_json").and_then(Value::as_str).unwrap_or("");
                        vec![chunk(json!({ "tool_calls": [{ "index": i, "function": { "arguments": t } }] }))]
                    }
                    _ => vec![],
                }
            }
            "message_delta" => {
                if let Some(o) = ev["usage"].get("output_tokens").and_then(Value::as_u64) {
                    self.usage.output = o;
                }
                if let Some(r) = ev["delta"].get("stop_reason").and_then(Value::as_str) {
                    self.finish = Some(finish_of_anthropic(r).into());
                }
                vec![]
            }
            "error" => {
                self.error = Some(ev["error"].get("message").and_then(Value::as_str).unwrap_or("The provider stopped with an error.").to_string());
                vec![]
            }
            _ => vec![],
        }
    }

    fn gemini(&mut self, ev: &Value) -> Vec<Value> {
        if let Some(e) = ev.get("error") {
            self.error = Some(e.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| e.to_string()));
            return vec![];
        }
        if let Some(u) = ev.get("usageMetadata") {
            let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
            self.usage.input = n("promptTokenCount");
            self.usage.cache_read = n("cachedContentTokenCount");
            self.usage.output = n("candidatesTokenCount") + n("thoughtsTokenCount");
        }
        let mut out = Vec::new();
        let Some(c) = ev.get("candidates").and_then(|c| c.get(0)) else { return out };
        for p in c["content"].get("parts").and_then(Value::as_array).into_iter().flatten() {
            if let Some(fc) = p.get("functionCall") {
                let i = self.tools;
                self.tools += 1;
                let sig = p.get("thoughtSignature").and_then(Value::as_str);
                let id = match sig {
                    Some(s) => format!("{SIG}{s}|{i}"),
                    None => format!("call_{i}"),
                };
                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                out.push(chunk(json!({ "tool_calls": [{ "index": i, "id": id, "type": "function", "function": { "name": fc["name"], "arguments": args.to_string() } }] })));
            } else if let Some(t) = p.get("text").and_then(Value::as_str) {
                if t.is_empty() {
                    continue;
                }
                self.chars += t.len();
                let thought = p.get("thought").and_then(Value::as_bool).unwrap_or(false);
                out.push(chunk(if thought { json!({ "reasoning_content": t }) } else { json!({ "content": t }) }));
            }
        }
        if let Some(r) = c.get("finishReason").and_then(Value::as_str) {
            self.finish = Some(
                match r {
                    "MAX_TOKENS" => "length",
                    "STOP" | "FINISH_REASON_UNSPECIFIED" => "stop",
                    _ => "content_filter",
                }
                .into(),
            );
        }
        out
    }

    /// The tokens used so far (estimated from lengths when the provider hasn't said yet): for an answer
    /// that was stopped or broke off, which the provider still bills.
    pub fn partial(&self, request_chars: usize) -> Usage {
        if self.usage.input > 0 || self.usage.output > 0 {
            let mut u = self.usage;
            if u.output == 0 {
                u.output = (self.chars as u64).div_ceil(4);
            }
            return u;
        }
        Usage { input: (request_chars as u64).div_ceil(4), output: (self.chars as u64).div_ceil(4), estimated: true, ..Default::default() }
    }

    /// The last chunk: why it ended and the tokens used.
    pub fn last(&mut self) -> Value {
        if self.usage.input == 0 && self.usage.output == 0 {
            // No counts from the provider: estimated from the lengths, so limits and budgets still see the cost.
            self.usage = Usage { input: (self.request_chars as u64).div_ceil(4), output: (self.chars as u64).div_ceil(4), estimated: true, ..Default::default() };
        }
        let mut finish = self.finish.clone().unwrap_or_else(|| "stop".into());
        if self.tools > 0 && finish == "stop" {
            finish = "tool_calls".into();
        }
        json!({
            "object": "chat.completion.chunk",
            "choices": [{ "index": 0, "delta": {}, "finish_reason": finish }],
            "usage": { "prompt_tokens": self.usage.input, "completion_tokens": self.usage.output },
        })
    }
}

/// The most tool calls one answer may hold (Whole::add).
const MAX_TOOL_CALLS: u64 = 64;

/// Puts streamed chunks back together, for a request that asked for one whole answer (the tool loop).
#[derive(Default)]
pub struct Whole {
    content: String,
    thinking: String,
    calls: Vec<Value>,
    finish: Option<String>,
    usage: Value,
}

impl Whole {
    pub fn add(&mut self, c: &Value) {
        if let Some(u) = c.get("usage").filter(|u| u.is_object()) {
            self.usage = u.clone();
        }
        let Some(ch) = c.get("choices").and_then(|x| x.get(0)) else { return };
        if let Some(f) = ch.get("finish_reason").and_then(Value::as_str) {
            self.finish = Some(f.into());
        }
        let d = &ch["delta"];
        if let Some(t) = d.get("content").and_then(Value::as_str) {
            self.content.push_str(t);
        }
        if let Some(t) = d.get("reasoning_content").and_then(Value::as_str) {
            self.thinking.push_str(t);
        }
        for tc in d.get("tool_calls").and_then(Value::as_array).into_iter().flatten() {
            let i = tc.get("index").and_then(Value::as_u64).unwrap_or(self.calls.len() as u64);
            // An index far past the calls so far is the provider's mistake (or worse): it isn't followed.
            if i >= MAX_TOOL_CALLS || i > self.calls.len() as u64 + 8 {
                continue;
            }
            let i = i as usize;
            while self.calls.len() <= i {
                self.calls.push(json!({ "id": format!("call_{}", self.calls.len()), "type": "function", "function": { "name": "", "arguments": "" } }));
            }
            let slot = &mut self.calls[i];
            if let Some(id) = tc.get("id").and_then(Value::as_str) {
                slot["id"] = json!(id);
            }
            if let Some(n) = tc["function"].get("name").and_then(Value::as_str) {
                let had = slot["function"]["name"].as_str().unwrap_or("").to_string();
                slot["function"]["name"] = json!(had + n);
            }
            if let Some(a) = tc["function"].get("arguments").and_then(Value::as_str) {
                let had = slot["function"]["arguments"].as_str().unwrap_or("").to_string();
                slot["function"]["arguments"] = json!(had + a);
            }
        }
    }

    pub fn done(self) -> Value {
        let mut msg = json!({ "role": "assistant", "content": self.content });
        if !self.thinking.is_empty() {
            msg["reasoning_content"] = json!(self.thinking);
        }
        if !self.calls.is_empty() {
            msg["tool_calls"] = json!(self.calls);
        }
        json!({ "object": "chat.completion", "choices": [{ "index": 0, "message": msg, "finish_reason": self.finish.unwrap_or_else(|| "stop".into()) }], "usage": self.usage })
    }
}

// ---------------- the requests themselves ----------------

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        // No redirects: a key goes only to the address it was saved for (reqwest would send Anthropic's
        // x-api-key and Gemini's x-goog-api-key on to wherever a redirect points).
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        // A provider that stops sending (mid-answer, or before its first word) ends with an error instead of a
        // wait with no end. Long: a model can think for minutes before it says anything.
        .read_timeout(Duration::from_secs(300))
        .user_agent(concat!("New Horizon/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

fn trim_base(p: &Provider) -> String {
    p.base_url.trim().trim_end_matches('/').to_string()
}

/// The HTTP request for `p` (address, headers and body), the key added here and nowhere else.
fn build(c: &reqwest::Client, p: &Provider, key: Option<&str>, model: &str, body: &Value) -> reqwest::RequestBuilder {
    let base = trim_base(p);
    match p.kind {
        Kind::Anthropic => {
            let mut r = c.post(format!("{base}/v1/messages")).header("anthropic-version", "2023-06-01").header("content-type", "application/json").body(to_anthropic(body, model).to_string());
            if let Some(k) = key {
                r = r.header("x-api-key", k);
            }
            r
        }
        Kind::Gemini => {
            let m = model.trim_start_matches("models/");
            let mut r = c.post(format!("{base}/v1beta/models/{m}:streamGenerateContent?alt=sse")).header("content-type", "application/json").body(to_gemini_for(body, m).to_string());
            if let Some(k) = key {
                r = r.header("x-goog-api-key", k);
            }
            r
        }
        _ => {
            let mut r = c.post(format!("{base}/chat/completions")).header("content-type", "application/json").body(to_openai(body, model, p.kind).to_string());
            if let Some(k) = key {
                r = r.bearer_auth(k);
            }
            if p.preset.as_deref() == Some("openrouter") {
                r = r.header("HTTP-Referer", "https://newhorizon.app").header("X-Title", "New Horizon");
            }
            r
        }
    }
}

/// A provider's error answer in plain words.
pub fn plain_error(p_name: &str, status: u16, text: &str) -> String {
    let detail = serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|v| {
            let e = if v.is_array() { v.get(0).cloned()? } else { v };
            e.get("error").and_then(|e| e.get("message").and_then(Value::as_str).map(str::to_string).or_else(|| e.as_str().map(str::to_string))).or_else(|| e.get("message").and_then(Value::as_str).map(str::to_string))
        })
        .unwrap_or_else(|| text.chars().take(300).collect());
    let why = match status {
        300..=399 => "answered with a redirect to another address, which New Horizon doesn't follow with your key. Check the provider's address.",
        401 | 403 => "didn't accept the key. Check it in Models → Providers.",
        402 => "says the account is out of credit.",
        404 => "doesn't know that model (or the address is wrong).",
        408 | 504 => "took too long to answer.",
        429 => "says too many requests or the account's limit was reached. Wait a moment, or check your plan.",
        500..=599 => "had a problem on its side. Try again in a moment.",
        _ => "refused the request.",
    };
    if detail.trim().is_empty() { format!("{p_name} {why}") } else { format!("{p_name} {why} ({})", detail.trim()) }
}

/// A refusal over a setting the model doesn't take (temperature on a reasoning model, and the like).
fn refused_setting(status: u16, text: &str) -> bool {
    if status != 400 && status != 422 {
        return false;
    }
    let t = text.to_ascii_lowercase();
    ["unsupported", "not supported", "unknown", "unrecognized", "not allowed", "invalid", "does not support", "extra inputs", "only the default"].iter().any(|w| t.contains(w))
        && ["temperature", "top_p", "stop", "stream_options", "reasoning", "max_tokens", "penalty", "seed", "parameter", "argument", "field", "thinking", "includethoughts", "parallel_tool_calls", "parametersjsonschema"].iter().any(|w| t.contains(w))
}

/// The same body without the optional settings, for one retry.
fn plainer(body: &Value, text: &str) -> Value {
    let mut b = body.clone();
    if let Some(o) = b.as_object_mut() {
        if text.contains("parametersJsonSchema") {
            o.insert("nh_gemini_subset".into(), json!(true));
        }
        for k in OPTIONAL {
            o.remove(*k);
        }
        o.insert("nh_effort".into(), json!("medium"));
        o.insert("nh_plain".into(), json!(true));
        if text.to_ascii_lowercase().contains("max_tokens") {
            o.remove("max_tokens");
        }
    }
    b
}

// ---------------- the commands ----------------

/// Requests that can be stopped: id -> stop flag.
static OPEN: Mutex<Option<HashMap<u32, Arc<tokio::sync::Notify>>>> = Mutex::new(None);

fn open_add(id: u32) -> Arc<tokio::sync::Notify> {
    // A Stop that came first left a stopped entry here: it is kept, so the request ends at once.
    OPEN.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).entry(id).or_insert_with(|| Arc::new(tokio::sync::Notify::new())).clone()
}
fn open_done(id: u32) {
    if let Some(m) = OPEN.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        m.remove(&id);
    }
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}
fn store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("store"))
}

#[derive(Serialize)]
pub struct View {
    #[serde(flatten)]
    pub provider: Provider,
    pub has_key: bool,
    pub needs_key: bool,
    pub spent_month: f64,
    /// A server on this computer, as the app itself decides it (the parsed host), for the router's labels.
    pub here: bool,
}

fn needs_key(p: &Provider) -> bool {
    !is_here(p)
}

/// A model server on this computer (Ollama, LM Studio): free, so budgets don't stop it.
fn is_here(p: &Provider) -> bool {
    url::Url::parse(&p.base_url).ok().and_then(|u| u.host_str().map(|h| matches!(h, "127.0.0.1" | "localhost" | "[::1]" | "::1"))).unwrap_or(false)
}

fn tail_of(k: &str) -> String {
    k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect()
}

/// What the page sees of a provider. The password store isn't read here: opening the app or the Models
/// page must not make a Mac ask for the keychain.
fn view(store: &Path, p: &Provider) -> View {
    let has = p.key_for.as_deref() == Some(p.base_url.as_str());
    let mut shown = p.clone();
    if !has {
        shown.key_tail = None;
    }
    View {
        provider: shown,
        has_key: has,
        needs_key: needs_key(p),
        spent_month: crate::db::usage_month(store, &p.id).unwrap_or(0.0),
        here: is_here(p),
    }
}

#[derive(Serialize)]
pub struct Overview {
    pub local_only: bool,
    pub monthly_budget: Option<f64>,
    /// All cloud models together this month (dollars, from the usage log).
    pub spent_month: f64,
    pub where_kept: &'static str,
    pub providers: Vec<View>,
    pub presets: Vec<Value>,
}

/// Everything the Providers tab shows (never a key: only its last four characters).
#[tauri::command]
pub async fn providers_get(app: AppHandle) -> Result<Overview, String> {
    let dir = data_dir(&app)?;
    let store = store_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let c = load(&dir);
        Ok(Overview {
            local_only: c.local_only,
            monthly_budget: c.monthly_budget.filter(|b| *b > 0.0),
            spent_month: crate::db::usage_month_all(&store).unwrap_or(0.0),
            where_kept: crate::secrets::where_kept(),
            providers: c.providers.iter().map(|p| view(&store, p)).collect(),
            presets: PRESETS
                .iter()
                .map(|(id, kind, name, url, key, help)| json!({ "id": id, "kind": kind, "name": name, "base_url": url, "needs_key": key, "key_help": help }))
                .collect(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Adds or changes a provider. `key`: a new key to keep (never sent back); `forget_key`: remove it.
#[tauri::command]
pub async fn providers_save(app: AppHandle, provider: Provider, key: Option<String>, forget_key: Option<bool>) -> Result<Overview, String> {
    let dir = data_dir(&app)?;
    {
        let mut p = provider;
        let url = if p.base_url.trim().is_empty() { Err("Enter the provider's address.".to_string()) } else { check_url(&p.base_url) }?;
        p.base_url = url.as_str().trim_end_matches('/').to_string();
        p.name = p.name.trim().chars().take(60).collect();
        if p.name.is_empty() {
            p.name = url.host_str().unwrap_or("Provider").to_string();
        }
        let mut c = load(&dir);
        if p.id.trim().is_empty() {
            let base = clean_id(p.preset.as_deref().unwrap_or(&p.name.to_ascii_lowercase()));
            let mut id = base.clone();
            let mut n = 2;
            while c.providers.iter().any(|x| x.id == id) {
                id = format!("{base}-{n}");
                n += 1;
            }
            p.id = id;
        } else {
            p.id = clean_id(&p.id);
        }
        p.models.retain(|m| !m.id.trim().is_empty());
        p.models.dedup_by(|a, b| a.id == b.id);
        let old = c.providers.iter().find(|x| x.id == p.id).cloned();
        let acct = account(&p.id);
        // A key belongs to the address it was saved for: a new address forgets it.
        let moved = old.as_ref().is_some_and(|o| o.base_url != p.base_url);
        if moved || forget_key == Some(true) {
            let _ = crate::secrets::forget(&acct);
            p.key_for = None;
            p.key_tail = None;
        } else {
            p.key_for = old.as_ref().and_then(|o| o.key_for.clone());
            p.key_tail = old.as_ref().and_then(|o| o.key_tail.clone());
        }
        if let Some(k) = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
            if k.len() > 400 || k.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
                return Err("That doesn't look like a key (it has spaces or is very long).".into());
            }
            crate::secrets::write(&acct, &k)?;
            p.key_for = Some(p.base_url.clone());
            p.key_tail = Some(tail_of(&k));
        }
        match c.providers.iter_mut().find(|x| x.id == p.id) {
            Some(x) => *x = p,
            None => c.providers.push(p),
        }
        save(&dir, &c)?;
    }
    providers_get(app).await
}

#[tauri::command]
pub async fn providers_remove(app: AppHandle, id: String) -> Result<Overview, String> {
    let dir = data_dir(&app)?;
    let mut c = load(&dir);
    c.providers.retain(|p| p.id != id);
    let _ = crate::secrets::forget(&account(&id));
    save(&dir, &c)?;
    providers_get(app).await
}

/// 0.8: the most all cloud models together may cost in a calendar month (None: no budget).
#[tauri::command]
pub async fn providers_budget(app: AppHandle, dollars: Option<f64>) -> Result<Overview, String> {
    let dir = data_dir(&app)?;
    let mut c = load(&dir);
    c.monthly_budget = dollars.filter(|d| d.is_finite() && *d > 0.0);
    save(&dir, &c)?;
    providers_get(app).await
}

/// "Local only" for the whole app: no request leaves the computer while it is on.
#[tauri::command]
pub async fn providers_local_only(app: AppHandle, on: bool) -> Result<Overview, String> {
    let dir = data_dir(&app)?;
    let mut c = load(&dir);
    c.local_only = on;
    save(&dir, &c)?;
    providers_get(app).await
}

fn find(dir: &Path, id: &str) -> Result<(Provider, Option<String>), String> {
    let c = load(dir);
    let p = c.providers.iter().find(|p| p.id == id).cloned().ok_or("That provider isn't set up any more.")?;
    let key = crate::secrets::read(&account(&p.id))?;
    // A key goes only to the address it was saved for.
    let key = key.filter(|_| p.key_for.as_deref() == Some(p.base_url.as_str()));
    if key.is_none() && needs_key(&p) {
        return Err(format!("{} has no key yet. Add one in Models → Providers.", p.name));
    }
    Ok((p, key))
}

/// What a model's name says it can do, as a first guess the person can change.
pub fn guess(kind: Kind, id: &str) -> CloudModel {
    let l = id.to_ascii_lowercase();
    let big = ["opus", "pro", "gpt-5", "large", "sonnet", "o3", "o4", "r1", "70b", "405b", "max", "ultra"].iter().any(|w| l.contains(w));
    let small = ["mini", "nano", "haiku", "flash-lite", "lite", "small", "8b", "7b", "3b", "1b", "tiny"].iter().any(|w| l.contains(w));
    let tier = if small { "fast" } else if big { "best" } else { "balanced" };
    let vision = match kind {
        Kind::Anthropic | Kind::Gemini => true,
        Kind::Openai => l.contains("gpt-4o") || l.contains("gpt-4.1") || l.contains("gpt-5") || l.starts_with("o3") || l.starts_with("o4"),
        Kind::Compatible => l.contains("vision") || l.contains("-vl") || l.contains("llava") || l.contains("gemma-3") || l.contains("pixtral"),
    };
    let tools = !matches!(kind, Kind::Compatible) || !l.contains("embed");
    CloudModel { id: id.to_string(), name: id.to_string(), tier: Some(tier.into()), vision, tools, ..Default::default() }
}

/// The models the provider offers (asked from the provider itself).
#[tauri::command]
pub async fn provider_models(app: AppHandle, id: String) -> Result<Vec<CloudModel>, String> {
    let dir = data_dir(&app)?;
    let (p, key) = find(&dir, &id)?;
    if load(&dir).local_only && !is_here(&p) {
        return Err("Local only is on in Models → Providers, so New Horizon doesn't contact cloud providers.".into());
    }
    list_models(&p, key, false).await
}

/// 0.8: tries a key for one of the presets without saving anything: the provider's model list when the key
/// works (asking for that list needs a good key), its refusal when it doesn't. For "Paste your keys", so a
/// bad key never replaces a saved one.
#[tauri::command]
pub async fn provider_try_key(app: AppHandle, preset: String, key: String) -> Result<Vec<CloudModel>, String> {
    let dir = data_dir(&app)?;
    let (id, kind, name, url, needs, _) = PRESETS.iter().find(|x| x.0 == preset && !x.3.is_empty()).copied().ok_or("New Horizon doesn't know that provider.")?;
    let key = key.trim().to_string();
    if !needs {
        return Err(format!("{name} doesn't use a key."));
    }
    if key.is_empty() || key.len() > 400 || key.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return Err("That doesn't look like a key (it's empty, has spaces or is very long).".into());
    }
    let p = Provider { id: id.into(), kind, name: name.into(), base_url: url.into(), models: vec![], enabled: true, monthly_limit: None, preset: Some(id.into()), key_for: Some(url.into()), key_tail: None };
    if load(&dir).local_only {
        return Err("Local only is on in Models → Providers, so New Horizon doesn't contact cloud providers.".into());
    }
    list_models(&p, Some(key), true).await
}

/// Perplexity has no list of models to ask for: these are its usual ones.
const PERPLEXITY_MODELS: &[&str] = &["sonar", "sonar-pro", "sonar-reasoning-pro", "sonar-deep-research"];

/// The provider's models. `check_key`: the key is being tried, so it must be checked even where listing
/// models doesn't need one.
async fn list_models(p: &Provider, key: Option<String>, check_key: bool) -> Result<Vec<CloudModel>, String> {
    let c = client()?;
    let base = trim_base(p);
    if p.preset.as_deref() == Some("perplexity") {
        // No model list: a one-word request checks the key (a tiny cost), only when trying a key.
        if check_key {
            let k = key.as_deref().unwrap_or_default();
            let body = json!({ "model": PERPLEXITY_MODELS[0], "messages": [{ "role": "user", "content": "Hi" }], "max_tokens": 1 });
            let res = c.post(format!("{base}/chat/completions")).bearer_auth(k).header("content-type", "application/json").body(body.to_string()).timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("Couldn't reach {}: {}", p.name, short_err(&e)))?;
            let status = res.status().as_u16();
            // Only a refusal says the key is bad; no credit or a busy server isn't the key's fault.
            if status == 401 || status == 403 {
                let text = res.text().await.unwrap_or_default();
                return Err(plain_error(&p.name, status, &text));
            }
        }
        return Ok(PERPLEXITY_MODELS.iter().map(|id| guess(p.kind, id)).collect());
    }
    // OpenRouter lists its models to anyone, so its key is checked on its own first (a free request).
    if let (Some(k), Some("openrouter")) = (key.as_deref(), p.preset.as_deref()) {
        let res = c.get(format!("{base}/key")).bearer_auth(k).timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("Couldn't reach {}: {}", p.name, short_err(&e)))?;
        let status = res.status().as_u16();
        if !(200..300).contains(&status) {
            let text = res.text().await.unwrap_or_default();
            return Err(plain_error(&p.name, status, &text));
        }
    }
    let req = match p.kind {
        Kind::Anthropic => {
            let mut r = c.get(format!("{base}/v1/models?limit=100")).header("anthropic-version", "2023-06-01");
            if let Some(k) = &key {
                r = r.header("x-api-key", k);
            }
            r
        }
        Kind::Gemini => {
            let mut r = c.get(format!("{base}/v1beta/models?pageSize=200"));
            if let Some(k) = &key {
                r = r.header("x-goog-api-key", k);
            }
            r
        }
        _ => {
            let mut r = c.get(format!("{base}/models"));
            if let Some(k) = &key {
                r = r.bearer_auth(k);
            }
            r
        }
    };
    let res = req.timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("Couldn't reach {}: {}", p.name, short_err(&e)))?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(plain_error(&p.name, status, &text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| format!("{} answered in a way New Horizon doesn't understand.", p.name))?;
    let mut out = Vec::new();
    match p.kind {
        Kind::Gemini => {
            for m in v.get("models").and_then(Value::as_array).into_iter().flatten() {
                let can = m.get("supportedGenerationMethods").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x == "generateContent"));
                let Some(name) = m.get("name").and_then(Value::as_str) else { continue };
                if !can || name.contains("embedding") || name.contains("aqa") || name.contains("imagen") || name.contains("tts") {
                    continue;
                }
                let id = name.trim_start_matches("models/");
                let mut g = guess(p.kind, id);
                g.name = m.get("displayName").and_then(Value::as_str).unwrap_or(id).to_string();
                g.context = m.get("inputTokenLimit").and_then(Value::as_u64).map(|n| n.min(u32::MAX as u64) as u32);
                out.push(g);
            }
        }
        _ => {
            for m in v.get("data").and_then(Value::as_array).into_iter().flatten() {
                let Some(id) = m.get("id").and_then(Value::as_str) else { continue };
                let l = id.to_ascii_lowercase();
                if ["embed", "whisper", "tts", "dall-e", "moderation", "image", "audio", "realtime", "transcribe", "search"].iter().any(|w| l.contains(w)) {
                    continue;
                }
                let mut g = guess(p.kind, id);
                if let Some(n) = m.get("display_name").or_else(|| m.get("name")).and_then(Value::as_str) {
                    g.name = n.to_string();
                }
                g.context = m.get("context_length").or_else(|| m.get("context_window")).and_then(Value::as_u64).map(|n| n.min(u32::MAX as u64) as u32);
                // OpenRouter gives prices per token.
                if let Some(pr) = m.get("pricing") {
                    let per = |k: &str| pr.get(k).and_then(|x| x.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| x.as_f64())).map(|x| (x * 1e6 * 1000.0).round() / 1000.0);
                    g.price_in = per("prompt");
                    g.price_out = per("completion");
                    if let Some(a) = m.get("architecture").and_then(|a| a.get("input_modalities")).and_then(Value::as_array) {
                        g.vision = a.iter().any(|x| x == "image");
                    }
                    if let Some(sp) = m.get("supported_parameters").and_then(Value::as_array) {
                        g.tools = sp.iter().any(|x| x == "tools");
                    }
                }
                out.push(g);
            }
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

fn short_err(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "it took too long to answer".into()
    } else if e.is_connect() {
        "no connection (is the computer online, or is that server running?)".into()
    } else {
        e.to_string().chars().take(200).collect()
    }
}

/// 0.8: model servers already running on this computer (Ollama, LM Studio) that aren't added yet, with the
/// names of their models, so the Cloud providers tab can offer them in one click. Only looks at their usual
/// local addresses, for a second each.
#[tauri::command]
pub async fn providers_detect(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = data_dir(&app)?;
    let have: Vec<String> = load(&dir).providers.iter().map(|p| p.base_url.trim_end_matches('/').to_string()).collect();
    let c = client()?;
    let mut out = vec![];
    for (id, _, name, base, _, _) in PRESETS.iter().filter(|p| matches!(p.0, "ollama" | "lmstudio")) {
        if have.iter().any(|h| h == base.trim_end_matches('/')) {
            continue;
        }
        let Ok(res) = c.get(format!("{base}/models")).timeout(Duration::from_millis(1200)).send().await else { continue };
        if !res.status().is_success() {
            continue;
        }
        let v: Value = serde_json::from_str(&res.text().await.unwrap_or_default()).unwrap_or(Value::Null);
        let ids = model_ids(&v);
        out.push(json!({ "preset": id, "name": name, "base_url": base, "models": ids }));
    }
    Ok(out)
}

/// The model names in an OpenAI-style /models answer.
fn model_ids(v: &Value) -> Vec<String> {
    v.get("data").and_then(Value::as_array).into_iter().flatten().filter_map(|m| m.get("id").and_then(Value::as_str).map(str::to_string)).take(50).collect()
}

/// Sends "Say OK." to the model and says how it went.
#[tauri::command]
pub async fn provider_test(app: AppHandle, id: String, model: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    let (p, key) = find(&dir, &id)?;
    // A test is a request like any other: Local only, the off switch and the limits hold for it too.
    let c0 = load(&dir);
    if c0.local_only && !is_here(&p) {
        return Err("Local only is on in Models → Providers, so nothing was sent.".into());
    }
    if !p.enabled {
        return Err(format!("{} is switched off in Models → Providers.", p.name));
    }
    if !is_here(&p) {
        let store0 = store_dir(&app)?;
        if let Some(budget) = c0.monthly_budget.filter(|b| *b > 0.0) {
            if crate::db::usage_month_all(&store0).map_err(|e| e.to_string())? >= budget {
                return Err("Your cloud models have reached the monthly budget you set, so nothing was sent.".into());
            }
        }
        if let Some(limit) = p.monthly_limit.filter(|l| *l > 0.0) {
            if crate::db::usage_month(&store0, &p.id).map_err(|e| e.to_string())? >= limit {
                return Err(format!("{} has reached the monthly limit you set, so nothing was sent.", p.name));
            }
        }
    }
    let body = json!({ "messages": [{ "role": "user", "content": "Reply with the single word OK." }], "max_tokens": 16, "nh_effort": "low" });
    let c = client()?;
    let started = std::time::Instant::now();
    let (text, usage) = ask_whole(&c, &p, key.as_deref(), &model, &body).await?;
    let store = store_dir(&app)?;
    record(&store, &p, &model, usage, None, "test");
    let said: String = text.trim().chars().take(40).collect();
    Ok(format!("{} answered in {:.1} s{}", p.name, started.elapsed().as_secs_f32(), if said.is_empty() { String::new() } else { format!(": \"{said}\"") }))
}

/// About how many characters of the request a model reads: the words of its messages and tool definitions,
/// with a picture counted as about 1,100 tokens (not its base64 size), for the input estimate when a provider
/// sends no token counts.
fn text_chars(body: &str) -> usize {
    let Ok(v) = serde_json::from_str::<Value>(body) else { return body.len() };
    let mut n = 0usize;
    for m in v.get("messages").and_then(Value::as_array).into_iter().flatten() {
        match &m["content"] {
            Value::String(t) => n += t.len(),
            Value::Array(parts) => {
                for part in parts {
                    if let Some(t) = part.get("text").and_then(Value::as_str) {
                        n += t.len();
                    } else if part.get("image_url").is_some() || part.get("type").and_then(Value::as_str) == Some("image_url") {
                        n += 4400;
                    }
                }
            }
            _ => {}
        }
        if let Some(tc) = m.get("tool_calls") {
            n += tc.to_string().len();
        }
        n += 16;
    }
    if let Some(tools) = v.get("tools") {
        n += tools.to_string().len();
    }
    n
}

/// The next whole line (with its newline) taken from the front of `buf`, decoded only once it's whole, so a
/// character whose bytes came in two pieces stays one character.
fn take_line(buf: &mut Vec<u8>) -> Option<String> {
    let i = buf.iter().position(|b| *b == b'\n')?;
    let line: Vec<u8> = buf.drain(..=i).collect();
    Some(String::from_utf8_lossy(&line).into_owned())
}

/// One request read to its end, for tests and short jobs (summaries, routing checks).
async fn ask_whole(c: &reqwest::Client, p: &Provider, key: Option<&str>, model: &str, body: &Value) -> Result<(String, Usage), String> {
    let mut body = body.clone();
    for attempt in 0..2 {
        let res = build(c, p, key, model, &body).timeout(Duration::from_secs(120)).send().await.map_err(|e| format!("Couldn't reach {}: {}", p.name, short_err(&e)))?;
        let status = res.status().as_u16();
        if !(200..300).contains(&status) {
            let text = res.text().await.unwrap_or_default();
            if attempt == 0 && refused_setting(status, &text) {
                body = plainer(&body, &text);
                continue;
            }
            return Err(plain_error(&p.name, status, &text));
        }
        let mut t = Translator::new(p.kind);
        t.request_chars = text_chars(&body.to_string());
        let mut whole = Whole::default();
        let mut buf: Vec<u8> = Vec::new();
        let mut stream = res.bytes_stream();
        while let Some(piece) = stream.next().await {
            let piece = piece.map_err(|e| format!("{} stopped answering: {}", p.name, short_err(&e)))?;
            buf.extend_from_slice(&piece);
            while let Some(line) = take_line(&mut buf) {
                for c in lines_to_chunks(&mut t, &line) {
                    whole.add(&c);
                }
            }
        }
        for c in lines_to_chunks(&mut t, &String::from_utf8_lossy(&buf)) {
            whole.add(&c);
        }
        if let Some(e) = t.error.take() {
            return Err(format!("{}: {e}", p.name));
        }
        let last = t.last();
        whole.add(&last);
        let done = whole.done();
        let text = done["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string();
        return Ok((text, t.usage));
    }
    Err(format!("{} refused the request.", p.name))
}

fn lines_to_chunks(t: &mut Translator, line: &str) -> Vec<Value> {
    let line = line.trim();
    let Some(data) = line.strip_prefix("data:") else { return vec![] };
    let data = data.trim();
    if data.is_empty() || data == "[DONE]" {
        return vec![];
    }
    match serde_json::from_str::<Value>(data) {
        Ok(v) => t.feed(&v),
        Err(_) => vec![],
    }
}

/// What a request cost, from the model's prices; tokens read from a prompt cache are billed at the provider's
/// lower rate (Anthropic 0.1×, Gemini 0.25×, OpenAI and others about 0.5×) and Anthropic's cache writes at 1.25×.
fn cost_of(p: &Provider, model: &str, u: &Usage) -> Option<f64> {
    let m = p.models.iter().find(|m| m.id == model)?;
    let (a, b) = (m.price_in?, m.price_out?);
    let (read, write) = match p.kind { Kind::Anthropic => (0.1, 1.25), Kind::Gemini => (0.25, 1.0), _ => (0.5, 1.0) };
    let plain = u.input.saturating_sub(u.cache_read + u.cache_write) as f64;
    Some((plain + u.cache_read as f64 * read + u.cache_write as f64 * write) * a / 1e6 + u.output as f64 * b / 1e6)
}

fn record(store: &Path, p: &Provider, model: &str, u: Usage, project: Option<&str>, purpose: &str) {
    let cost = cost_of(p, model, &u);
    let _ = crate::db::usage_add(store, &crate::db::UsageRow {
        provider: p.id.clone(),
        provider_name: p.name.clone(),
        model: model.to_string(),
        input: u.input,
        output: u.output,
        estimated: u.estimated,
        cost,
        project: project.map(str::to_string),
        purpose: purpose.to_string(),
    });
}

/// What the project allows: Ok, or why the request may not leave the computer.
#[cfg(test)]
pub fn project_allows(project: &Value, provider: &str, provider_name: &str) -> Result<(), String> {
    project_allows_with(project, false, provider, provider_name)
}

/// As `project_allows`, with `has_folder`: the project has a reference folder (folders.js, kv "project-folders"),
/// whose passages its Ask can send, so it needs the same yes as its files.
pub fn project_allows_with(project: &Value, has_folder: bool, provider: &str, provider_name: &str) -> Result<(), String> {
    if project.get("localOnly").and_then(Value::as_bool) == Some(true) {
        let name = project.get("name").and_then(Value::as_str).unwrap_or("This project");
        return Err(format!("LOCAL_ONLY: {name} is set to Local only, so its chats use only the models on this computer."));
    }
    let has_files = project.get("files").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    let has_memory = project.get("memory").and_then(Value::as_array).is_some_and(|a| a.iter().any(|m| m.get("status").and_then(Value::as_str) != Some("proposed")));
    let ok = project.get("cloudOk").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x == provider));
    if (has_files || has_memory || has_folder) && !ok {
        return Err(format!("CONSENT: This project's files and memory would be sent to {provider_name}."));
    }
    Ok(())
}

/// The window's request to a cloud model: same messages as enginekey.rs's relay (`{status, type}`, then
/// `{data}` pieces of OpenAI-style stream text, then `{end}` or `{error}`).
/// `project`: the chat's project, whose privacy settings are checked here.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn cloud_fetch(
    app: AppHandle,
    id: u32,
    provider: String,
    model: String,
    body: String,
    project: Option<String>,
    purpose: Option<String>,
    on_event: Channel<Value>,
) -> Result<(), String> {
    // Registered first, so a Stop pressed while the key or the project is read still stops it.
    let stop = open_add(id);
    struct Done(u32);
    impl Drop for Done {
        fn drop(&mut self) {
            open_done(self.0);
        }
    }
    let _done = Done(id);
    let dir = data_dir(&app)?;
    let store = store_dir(&app)?;
    let c = load(&dir);
    if c.local_only {
        return Err("LOCAL_ONLY: Local only is on in Models → Providers, so nothing leaves this computer.".into());
    }
    let (p, key) = find(&dir, &provider)?;
    if !p.enabled {
        return Err(format!("{} is switched off in Models → Providers.", p.name));
    }
    if let Some(pid) = project.as_deref().filter(|s| !s.is_empty()) {
        let st = store.clone();
        let pid2 = pid.to_string();
        let (row, folders) = tauri::async_runtime::spawn_blocking(move || {
            // An unreadable folder map is an error, not "no folder": the check mustn't pass by accident.
            Ok::<_, String>((crate::db::row(&st, "projects", &pid2)?, crate::db::kv_get(&st, "project-folders")?))
        })
        .await
        .map_err(|e| e.to_string())??;
        if let Some(text) = row {
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            let has_folder = folders
                .and_then(|f| serde_json::from_str::<Value>(&f).ok())
                .and_then(|f| f.get(pid).and_then(Value::as_str).map(|s| !s.is_empty()))
                .unwrap_or(false);
            project_allows_with(&v, has_folder, &p.id, &p.name)?;
        } else {
            // Not saved yet (or gone): its Local only and consent settings can't be checked, so nothing goes.
            return Err("This project isn't saved yet, so its privacy settings can't be checked. Try again in a moment.".into());
        }
    }
    if let Some(budget) = c.monthly_budget.filter(|b| *b > 0.0) {
        // An unreadable log isn't $0 spent: the budget would stop nothing.
        let spent = crate::db::usage_month_all(&store).map_err(|e| format!("LIMIT: New Horizon couldn't check this month's cloud spending ({e}), so nothing was sent. Try again in a moment."))?;
        if spent >= budget && !is_here(&p) {
            return Err(format!("LIMIT: Your cloud models have reached the monthly budget you set (${budget:.2}; ${spent:.2} used this month). Raise it in Models → Usage, or use a model on this computer."));
        }
    }
    // 7. A model with no prices adds nothing to what's counted: with a limit or budget, it would never stop.
    let limited = p.monthly_limit.is_some_and(|l| l > 0.0) || c.monthly_budget.is_some_and(|b| b > 0.0);
    if limited && !is_here(&p) && !p.models.iter().any(|m| m.id == model && m.price_in.is_some() && m.price_out.is_some()) {
        return Err(format!("LIMIT: {model} has no prices in Models → Providers, so its spending can't be counted against your limit. Add its prices there (per million tokens), or remove the limit."));
    }
    if let Some(limit) = p.monthly_limit.filter(|l| *l > 0.0) {
        let spent = crate::db::usage_month(&store, &p.id).map_err(|e| format!("LIMIT: New Horizon couldn't check this month's spending with {} ({e}), so nothing was sent. Try again in a moment.", p.name))?;
        if spent >= limit {
            return Err(format!("LIMIT: {} has reached the monthly limit you set (${limit:.2}; ${spent:.2} used this month). Raise it in Models → Providers, or use a model on this computer.", p.name));
        }
    }
    let mut req: Value = serde_json::from_str(&body).map_err(|_| "The request wasn't valid JSON.".to_string())?;
    let streamed = req.get("stream").and_then(Value::as_bool).unwrap_or(false);
    let send = |v: Value| on_event.send(v).is_ok();
    let http = client()?;
    let request_chars = text_chars(&body);
    // Tokens used so far, kept for an answer that is stopped or breaks off (the provider bills those too).
    let partial: Mutex<Usage> = Mutex::new(Usage::default());
    let result: Result<Usage, String> = async {
        for attempt in 0..2 {
            let fut = build(&http, &p, key.as_deref(), &model, &req).send();
            // OFFLINE: no connection at all, so the page may let the model on this computer answer instead.
            let res = race::first(fut, stop.clone()).await.ok_or("STOPPED")?.map_err(|e| {
                let tag = if e.is_connect() && !is_here(&p) { "OFFLINE: " } else { "" };
                format!("{tag}Couldn't reach {}: {}", p.name, short_err(&e))
            })?;
            let status = res.status().as_u16();
            if !(200..300).contains(&status) {
                let text = res.text().await.unwrap_or_default();
                if attempt == 0 && refused_setting(status, &text) {
                    req = plainer(&req, &text);
                    continue;
                }
                let msg = plain_error(&p.name, status, &text);
                send(json!({ "status": status, "type": "application/json" }));
                send(json!({ "data": json!({ "error": { "message": msg, "provider": p.name } }).to_string() }));
                send(json!({ "end": true }));
                return Ok(Usage::default());
            }
            send(json!({ "status": 200, "type": if streamed { "text/event-stream" } else { "application/json" } }));
            let mut t = Translator::new(p.kind);
            t.request_chars = request_chars;
            // The provider took the request: its input is billed even if it's stopped before any answer.
            *partial.lock().unwrap_or_else(|e| e.into_inner()) = t.partial(request_chars);
            let mut whole = Whole::default();
            let mut buf: Vec<u8> = Vec::new();
            let mut stream = res.bytes_stream();
            let mut out = String::new();
            loop {
                let next = race::first(stream.next(), stop.clone()).await;
                let Some(next) = next else { return Err("STOPPED".into()) };
                let Some(piece) = next else { break };
                let piece = piece.map_err(|e| format!("{} stopped answering: {}", p.name, short_err(&e)))?;
                buf.extend_from_slice(&piece);
                while let Some(line) = take_line(&mut buf) {
                    for ch in lines_to_chunks(&mut t, &line) {
                        if streamed {
                            out.push_str(&format!("data: {ch}\n\n"));
                        } else {
                            whole.add(&ch);
                        }
                    }
                }
                *partial.lock().unwrap_or_else(|e| e.into_inner()) = t.partial(request_chars);
                if streamed && !out.is_empty() {
                    for part in crate::enginekey::split_text(&out, crate::enginekey::PIECE_MAX) {
                        if !send(json!({ "data": part })) {
                            return Err("STOPPED".into());
                        }
                    }
                    out.clear();
                }
            }
            for ch in lines_to_chunks(&mut t, &String::from_utf8_lossy(&buf)) {
                if streamed {
                    out.push_str(&format!("data: {ch}\n\n"));
                } else {
                    whole.add(&ch);
                }
            }
            *partial.lock().unwrap_or_else(|e| e.into_inner()) = t.partial(request_chars);
            if let Some(e) = t.error.take() {
                return Err(format!("{}: {e}", p.name));
            }
            let mut last = t.last();
            // The cost as the usage log has it (cache reads at their lower rate), for the line under the answer.
            if let Some(c) = cost_of(&p, &model, &t.usage) {
                last["usage"]["nh_cost"] = json!(c);
            }
            if streamed {
                out.push_str(&format!("data: {last}\n\ndata: [DONE]\n\n"));
                for part in crate::enginekey::split_text(&out, crate::enginekey::PIECE_MAX) {
                    send(json!({ "data": part }));
                }
            } else {
                whole.add(&last);
                send(json!({ "data": whole.done().to_string() }));
            }
            send(json!({ "end": true }));
            return Ok(t.usage);
        }
        Err(format!("{} refused the request.", p.name))
    }
    .await;
    open_done(id);
    match result {
        Ok(u) => {
            if u.input + u.output > 0 {
                record(&store, &p, &model, u, project.as_deref(), purpose.as_deref().unwrap_or("chat"));
            }
            Ok(())
        }
        Err(e) => {
            let u = *partial.lock().unwrap_or_else(|x| x.into_inner());
            if u.input + u.output > 0 {
                record(&store, &p, &model, u, project.as_deref(), purpose.as_deref().unwrap_or("chat"));
            }
            if e == "STOPPED" {
                send(json!({ "end": true }));
                Ok(())
            } else {
                send(json!({ "error": e.clone() }));
                Err(e)
            }
        }
    }
}

/// Stop a cloud request (the Stop button, a new chat).
#[tauri::command]
pub fn cloud_fetch_cancel(id: u32) {
    let mut g = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let m = g.get_or_insert_with(HashMap::new);
    // Stop can arrive before the request is registered (a slow password-store read): keep it for then.
    // (notify_one keeps one permit for the next wait.) Old stops nobody picked up are dropped past 200.
    if !m.contains_key(&id) && m.len() > 200 {
        m.clear();
    }
    m.entry(id).or_insert_with(|| Arc::new(tokio::sync::Notify::new())).notify_one();
}

/// The usage log: totals by provider and model for the last `days`, and the newest requests.
#[tauri::command]
pub async fn usage_get(app: AppHandle, days: Option<u32>) -> Result<Value, String> {
    let store = store_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::db::usage_summary(&store, days.unwrap_or(30))).await.map_err(|e| e.to_string())?
}

/// Small helper: race a future against a stop signal (no tokio "macros" feature needed).
mod race {
    use futures_util::future::{select, Either};
    use std::future::Future;
    use std::sync::Arc;

    /// The future's output, or None when `stop` was notified first.
    pub async fn first<F: Future>(fut: F, stop: Arc<tokio::sync::Notify>) -> Option<F::Output> {
        let f = Box::pin(fut);
        let s = Box::pin(async move { stop.notified().await });
        match select(f, s).await {
            Either::Left((v, _)) => Some(v),
            Either::Right(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body() -> Value {
        json!({
            "messages": [
                { "role": "system", "content": "Be brief." },
                { "role": "user", "content": [ { "type": "text", "text": "What is this?" }, { "type": "image_url", "image_url": { "url": "data:image/png;base64,AAAA" } } ] },
                { "role": "assistant", "content": "", "tool_calls": [ { "id": "c1", "type": "function", "function": { "name": "lookup", "arguments": "{\"q\":\"cat\"}" } } ] },
                { "role": "tool", "tool_call_id": "c1", "content": "A cat." },
            ],
            "temperature": 0.6, "max_tokens": 500, "min_p": 0.05, "chat_template_kwargs": { "enable_thinking": false }, "stop": "User:",
            "tools": [ { "type": "function", "function": { "name": "lookup", "description": "Look up", "parameters": { "type": "object", "properties": { "q": { "type": "string" } } } } } ],
        })
    }

    #[test]
    fn openai_body_keeps_only_known_settings() {
        let b = to_openai(&body(), "gpt-x", Kind::Openai);
        assert_eq!(b["model"], "gpt-x");
        assert!(b.get("min_p").is_none() && b.get("chat_template_kwargs").is_none());
        assert_eq!(b["max_completion_tokens"], 500);
        assert!(b.get("max_tokens").is_none());
        assert_eq!(b["stop"], json!(["User:"]));
        assert_eq!(b["stream"], true);
        let c = to_openai(&body(), "llama", Kind::Compatible);
        assert_eq!(c["max_tokens"], 500);
    }

    #[test]
    fn reasoning_models_get_room_and_a_low_effort() {
        let b = to_openai(&body(), "gpt-5-mini", Kind::Openai);
        assert_eq!(b["reasoning_effort"], "low");
        assert!(b["max_completion_tokens"].as_u64().unwrap() > 500);
        assert!(b.get("temperature").is_none());
        let mut hard = body();
        hard["nh_effort"] = json!("max");
        assert_eq!(to_openai(&hard, "o3", Kind::Openai)["reasoning_effort"], "high");
        let plain = to_openai(&body(), "gpt-4.1", Kind::Openai);
        assert!(plain.get("reasoning_effort").is_none());
        assert_eq!(plain["max_completion_tokens"], 500);
        assert!(reasons("openai/o4-mini") && !reasons("gpt-4o") && !reasons("o1x"));
        let g = to_gemini_for(&body(), "gemini-2.5-flash");
        assert_eq!(g["generationConfig"]["thinkingConfig"]["thinkingBudget"], 512);
        assert!(g["generationConfig"]["maxOutputTokens"].as_u64().unwrap() > 500);
        let old = to_gemini_for(&body(), "gemini-2.0-flash");
        assert!(old["generationConfig"].get("thinkingConfig").is_none());
        let mut retry = body();
        retry["nh_plain"] = json!(true);
        assert!(to_gemini_for(&retry, "gemini-2.5-pro")["generationConfig"].get("thinkingConfig").is_none());
    }

    #[test]
    fn anthropic_thinks_only_without_tool_turns() {
        let mut b = body();
        b["nh_effort"] = json!("max");
        assert!(to_anthropic(&b, "c").get("thinking").is_none()); // the body has a tool call and a tool answer
        let mut plain = json!({ "messages": [{ "role": "user", "content": "hi" }], "nh_effort": "max" });
        assert!(to_anthropic(&plain, "c").get("thinking").is_some());
        plain["nh_effort"] = json!("low");
        assert!(to_anthropic(&plain, "c").get("thinking").is_none());
    }

    #[test]
    fn model_names_from_a_models_list() {
        let v = json!({ "object": "list", "data": [{ "id": "llama3.2:3b" }, { "id": "qwen3:8b" }, { "x": 1 }] });
        assert_eq!(model_ids(&v), vec!["llama3.2:3b", "qwen3:8b"]);
        assert!(model_ids(&Value::Null).is_empty());
    }

    #[test]
    fn stopped_answers_still_count() {
        let mut t = Translator::new(Kind::Compatible);
        t.feed(&json!({ "choices": [{ "index": 0, "delta": { "content": "abcdefghij" } }] }));
        let u = t.partial(400);
        assert_eq!((u.input, u.output, u.estimated), (100, 3, true));
    }

    #[test]
    fn anthropic_body_takes_turns_and_carries_tools_and_pictures() {
        let b = to_anthropic(&body(), "claude-x");
        assert_eq!(b["system"], "Be brief.");
        let mut long = body();
        long["messages"][0]["content"] = json!("x".repeat(5000));
        assert_eq!(to_anthropic(&long, "c")["system"][0]["cache_control"]["type"], "ephemeral");
        let m = b["messages"].as_array().unwrap();
        assert_eq!(m.len(), 3);
        assert_eq!(m[0]["role"], "user");
        assert_eq!(m[0]["content"][1]["type"], "image");
        assert_eq!(m[0]["content"][1]["source"]["media_type"], "image/png");
        assert_eq!(m[1]["content"][0]["type"], "tool_use");
        assert_eq!(m[1]["content"][0]["input"]["q"], "cat");
        assert_eq!(m[2]["content"][0]["type"], "tool_result");
        assert_eq!(b["tools"][0]["input_schema"]["type"], "object");
        assert_eq!(b["stop_sequences"], json!(["User:"]));
        assert_eq!(b["temperature"], 0.6);
        let hard = json!({ "messages": [{ "role": "user", "content": "hi" }], "nh_effort": "max", "temperature": 0.6, "max_tokens": 500 });
        let h = to_anthropic(&hard, "claude-x");
        assert!(h.get("temperature").is_none());
        assert!(h["max_tokens"].as_u64().unwrap() > h["thinking"]["budget_tokens"].as_u64().unwrap());
    }

    #[test]
    fn tool_ids_from_gemini_are_made_safe() {
        let b = json!({ "messages": [
            { "role": "user", "content": "hi" },
            { "role": "assistant", "content": null, "tool_calls": [{ "id": "nhsig:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA|0", "type": "function", "function": { "name": "w", "arguments": "{}" } }] },
            { "role": "tool", "tool_call_id": "nhsig:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA|0", "content": "x" },
            { "role": "assistant", "content": null, "tool_calls": [{ "id": "call_0", "type": "function", "function": { "name": "w", "arguments": "{}" } }] },
            { "role": "tool", "tool_call_id": "call_0", "content": "y" },
            { "role": "assistant", "content": null, "tool_calls": [{ "id": "call_0", "type": "function", "function": { "name": "w", "arguments": "{}" } }] },
            { "role": "tool", "tool_call_id": "call_0", "content": "z" },
        ] });
        let o = to_openai(&b, "gpt-5", Kind::Openai);
        let ids: Vec<String> = o["messages"].as_array().unwrap().iter().filter_map(|m| m["tool_calls"][0]["id"].as_str().map(str::to_string)).collect();
        let answers: Vec<String> = o["messages"].as_array().unwrap().iter().filter_map(|m| m["tool_call_id"].as_str().map(str::to_string)).collect();
        assert_eq!(ids, answers);
        assert!(ids.iter().all(|i| i.len() <= 40 && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')));
        assert_eq!(ids.iter().collect::<std::collections::HashSet<_>>().len(), 3);
        let a = to_anthropic(&b, "claude");
        let uses: Vec<String> = a["messages"].as_array().unwrap().iter().flat_map(|m| m["content"].as_array().cloned().unwrap_or_default()).filter_map(|c| c["id"].as_str().map(str::to_string)).collect();
        assert_eq!(uses, ids);
    }

    #[test]
    fn cache_reads_cost_less() {
        let p: Provider = serde_json::from_value(json!({ "id": "a", "name": "A", "kind": "anthropic", "base_url": "https://api.anthropic.com", "models": [{ "id": "m", "price_in": 3.0, "price_out": 15.0 }] })).unwrap();
        let u = Usage { input: 20_000, output: 0, cache_read: 19_000, ..Default::default() };
        let c = cost_of(&p, "m", &u).unwrap();
        assert!((c - (1000.0 * 3.0 + 19_000.0 * 0.3) / 1e6).abs() < 1e-9, "{c}");
    }

    #[test]
    fn gemini_body_names_tool_answers_and_keeps_signatures() {
        let mut b = body();
        b["messages"][2]["tool_calls"][0]["id"] = json!("nhsig:SIGN|0");
        b["messages"][3]["tool_call_id"] = json!("nhsig:SIGN|0");
        let g = to_gemini(&b);
        assert_eq!(g["systemInstruction"]["parts"][0]["text"], "Be brief.");
        let c = g["contents"].as_array().unwrap();
        assert_eq!(c[0]["parts"][1]["inline_data"]["data"], "AAAA");
        assert_eq!(c[1]["role"], "model");
        assert_eq!(c[1]["parts"][0]["thoughtSignature"], "SIGN");
        assert_eq!(c[2]["parts"][0]["functionResponse"]["name"], "lookup");
        assert_eq!(g["tools"][0]["functionDeclarations"][0]["parametersJsonSchema"]["type"], "object");
        assert_eq!(g["generationConfig"]["maxOutputTokens"], 500);
        let mut sub = b.clone();
        sub["tools"][0]["function"]["parameters"] = json!({ "$schema": "x", "type": "object", "additionalProperties": false, "properties": { "q": { "type": ["string", "null"], "default": "a" } } });
        sub["nh_gemini_subset"] = json!(true);
        let gs = to_gemini(&sub);
        let p = &gs["tools"][0]["functionDeclarations"][0]["parameters"];
        assert!(p.get("$schema").is_none() && p.get("additionalProperties").is_none());
        assert_eq!(p["properties"]["q"]["type"], "string");
        assert_eq!(p["properties"]["q"]["nullable"], true);
        assert!(refused_setting(400, "Invalid JSON payload received. Unknown name \"parametersJsonSchema\": Cannot find field."));
        assert_eq!(plainer(&b, "Unknown name \"parametersJsonSchema\"")["nh_gemini_subset"], true);
    }

    #[test]
    fn anthropic_stream_becomes_openai_pieces() {
        let mut t = Translator::new(Kind::Anthropic);
        let mut w = Whole::default();
        for ev in [
            json!({ "type": "message_start", "message": { "usage": { "input_tokens": 12, "output_tokens": 1 } } }),
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "Hel" } }),
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "lo" } }),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "tool_use", "id": "tu1", "name": "lookup", "input": {} } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"q\":" } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "\"dog\"}" } }),
            json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 30 } }),
        ] {
            for c in t.feed(&ev) {
                w.add(&c);
            }
        }
        let last = t.last();
        assert_eq!(last["usage"]["prompt_tokens"], 12);
        assert_eq!(last["usage"]["completion_tokens"], 30);
        w.add(&last);
        let d = w.done();
        let m = &d["choices"][0]["message"];
        assert_eq!(m["content"], "Hello");
        assert_eq!(m["tool_calls"][0]["id"], "tu1");
        assert_eq!(m["tool_calls"][0]["function"]["arguments"], "{\"q\":\"dog\"}");
        assert_eq!(d["choices"][0]["finish_reason"], "tool_calls");
    }

    #[test]
    fn a_character_split_between_pieces_stays_whole() {
        let mut buf: Vec<u8> = Vec::new();
        let line = "data: {\"x\":\"caf\u{e9} \u{1F600}\"}\n".as_bytes().to_vec();
        let cut = line.len() - 4; // inside the emoji
        buf.extend_from_slice(&line[..cut]);
        assert!(take_line(&mut buf).is_none());
        buf.extend_from_slice(&line[cut..]);
        let got = take_line(&mut buf).unwrap();
        assert!(got.contains("caf\u{e9} \u{1F600}"), "{got}");
        assert!(!got.contains('\u{FFFD}'));
        assert!(buf.is_empty());
    }

    #[test]
    fn a_huge_tool_call_index_is_ignored() {
        let mut w = Whole::default();
        w.add(&json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 1_000_000_000_000u64, "function": { "name": "x" } }] } }] }));
        w.add(&json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "function": { "name": "ok", "arguments": "{}" } }] }, "finish_reason": "tool_calls" }] }));
        let d = w.done();
        assert_eq!(d["choices"][0]["message"]["tool_calls"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn pictures_count_as_tokens_not_as_their_base64() {
        let pic = "A".repeat(2_000_000);
        let body = json!({ "messages": [{ "role": "user", "content": [{ "type": "text", "text": "What is this?" }, { "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{pic}") } }] }] }).to_string();
        let n = text_chars(&body);
        assert!(n > 4400 && n < 5000, "{n}");
        assert_eq!(text_chars("not json"), 8);
    }

    #[test]
    fn no_counts_from_the_provider_still_counts_the_input() {
        let mut t = Translator::new(Kind::Compatible);
        t.request_chars = 4000;
        let last = t.last();
        assert_eq!(last["usage"]["prompt_tokens"], 1000);
    }

    #[test]
    fn gemini_stream_becomes_openai_pieces() {
        let mut t = Translator::new(Kind::Gemini);
        let mut w = Whole::default();
        for ev in [
            json!({ "candidates": [{ "content": { "parts": [{ "text": "hmm", "thought": true }, { "text": "Hi" }] } }] }),
            json!({ "candidates": [{ "content": { "parts": [{ "functionCall": { "name": "lookup", "args": { "q": "x" } }, "thoughtSignature": "S1" }] }, "finishReason": "STOP" }], "usageMetadata": { "promptTokenCount": 5, "candidatesTokenCount": 7 } }),
        ] {
            for c in t.feed(&ev) {
                w.add(&c);
            }
        }
        w.add(&t.last());
        let d = w.done();
        let m = &d["choices"][0]["message"];
        assert_eq!(m["content"], "Hi");
        assert_eq!(m["reasoning_content"], "hmm");
        assert_eq!(m["tool_calls"][0]["id"], "nhsig:S1|0");
        assert_eq!(d["choices"][0]["finish_reason"], "tool_calls");
        assert_eq!(d["usage"]["completion_tokens"], 7);
    }

    #[test]
    fn openai_stream_names_thinking_and_counts_tokens() {
        let mut t = Translator::new(Kind::Compatible);
        let a = t.feed(&json!({ "choices": [{ "index": 0, "delta": { "reasoning": "think" } }] }));
        assert_eq!(a[0]["choices"][0]["delta"]["reasoning_content"], "think");
        t.feed(&json!({ "choices": [], "usage": { "prompt_tokens": 3, "completion_tokens": 4 } }));
        assert_eq!(t.usage, Usage { input: 3, output: 4, estimated: false, ..Default::default() });
        let mut e = Translator::new(Kind::Compatible);
        e.feed(&json!({ "choices": [{ "index": 0, "delta": { "content": "abcdefgh" } }] }));
        assert!(e.last()["usage"]["completion_tokens"].as_u64().unwrap() >= 2);
        assert!(e.usage.estimated);
    }

    #[test]
    fn addresses_and_errors() {
        assert!(check_url("https://api.openai.com/v1").is_ok());
        assert!(check_url("http://127.0.0.1:11434/v1").is_ok());
        assert!(check_url("http://example.com/v1").is_err());
        assert!(check_url("file:///etc/passwd").is_err());
        let e = plain_error("OpenAI", 401, r#"{"error":{"message":"Incorrect API key"}}"#);
        assert!(e.contains("didn't accept the key") && e.contains("Incorrect API key"));
        assert!(refused_setting(400, r#"{"error":{"message":"Unsupported parameter: 'temperature'"}}"#));
        assert!(!refused_setting(401, "temperature unsupported"));
        let p = plainer(&json!({ "temperature": 1, "messages": [] }), "");
        assert!(p.get("temperature").is_none());
    }

    #[test]
    fn projects_guard_their_files() {
        let p = json!({ "name": "Taxes", "localOnly": true });
        assert!(project_allows(&p, "openai", "OpenAI").unwrap_err().starts_with("LOCAL_ONLY"));
        let f = json!({ "name": "Book", "files": [{ "name": "a", "text": "b" }] });
        assert!(project_allows(&f, "openai", "OpenAI").unwrap_err().starts_with("CONSENT"));
        let ok = json!({ "name": "Book", "files": [{ "name": "a" }], "cloudOk": ["openai"] });
        assert!(project_allows(&ok, "openai", "OpenAI").is_ok());
        assert!(project_allows(&json!({ "name": "Empty" }), "openai", "OpenAI").is_ok());
        // A reference folder needs the same yes as files.
        assert!(project_allows_with(&json!({ "name": "Notes" }), true, "openai", "OpenAI").unwrap_err().starts_with("CONSENT"));
        assert!(project_allows_with(&json!({ "name": "Notes", "cloudOk": ["openai"] }), true, "openai", "OpenAI").is_ok());
    }

    #[test]
    fn guesses_are_reasonable() {
        assert_eq!(guess(Kind::Anthropic, "claude-haiku-9").tier.as_deref(), Some("fast"));
        assert_eq!(guess(Kind::Openai, "gpt-5").tier.as_deref(), Some("best"));
        assert!(guess(Kind::Gemini, "gemini-x").vision);
    }

    /// A pretend provider on this computer: answers every request with `body` as an event stream.
    fn fake_server(body: &'static str) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let h = std::thread::spawn(move || {
            let mut seen = Vec::new();
            if let Ok(Some(mut req)) = server.recv_timeout(Duration::from_secs(20)) {
                let mut b = String::new();
                let _ = req.as_reader().read_to_string(&mut b);
                let headers: Vec<String> = req.headers().iter().map(|h| format!("{}: {}", h.field, h.value)).collect();
                seen.push(req.url().to_string());
                seen.push(b);
                seen.extend(headers);
                let resp = tiny_http::Response::from_string(body).with_header("Content-Type: text/event-stream".parse::<tiny_http::Header>().unwrap());
                let _ = req.respond(resp);
            }
            seen
        });
        (format!("http://127.0.0.1:{port}"), h)
    }

    fn provider(kind: Kind, base: &str) -> Provider {
        Provider { id: "t".into(), kind, name: "Test".into(), base_url: base.into(), models: vec![], enabled: true, monthly_limit: None, preset: None, key_for: None, key_tail: None }
    }

    #[test]
    fn talks_to_an_openai_style_server() {
        let (base, h) = fake_server("data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"O\"}}]}\n\ndata: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"K\"},\"finish_reason\":\"stop\"}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":2}}\n\ndata: [DONE]\n\n");
        let p = provider(Kind::Compatible, &format!("{base}/v1"));
        let c = client().unwrap();
        let (text, u) = tauri::async_runtime::block_on(ask_whole(&c, &p, Some("sk-1"), "m", &json!({ "messages": [{ "role": "user", "content": "hi" }], "min_p": 0.1 }))).unwrap();
        assert_eq!(text, "OK");
        assert_eq!((u.input, u.output), (9, 2));
        let seen = h.join().unwrap();
        assert_eq!(seen[0], "/v1/chat/completions");
        assert!(seen[1].contains("\"model\":\"m\"") && !seen[1].contains("min_p"));
        assert!(seen.iter().any(|h| h.eq_ignore_ascii_case("authorization: Bearer sk-1")));
    }

    #[test]
    fn talks_to_an_anthropic_style_server() {
        let (base, h) = fake_server("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":4,\"output_tokens\":1}}}\n\nevent: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi\"}}\n\nevent: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":3}}\n\n");
        let p = provider(Kind::Anthropic, &base);
        let c = client().unwrap();
        let (text, u) = tauri::async_runtime::block_on(ask_whole(&c, &p, Some("ak"), "claude", &json!({ "messages": [{ "role": "system", "content": "s" }, { "role": "user", "content": "hi" }] }))).unwrap();
        assert_eq!(text, "Hi");
        assert_eq!((u.input, u.output), (4, 3));
        let seen = h.join().unwrap();
        assert_eq!(seen[0], "/v1/messages");
        assert!(seen.iter().any(|h| h.eq_ignore_ascii_case("x-api-key: ak")));
        assert!(seen.iter().any(|h| h.eq_ignore_ascii_case("anthropic-version: 2023-06-01")));
    }

    #[test]
    fn talks_to_a_gemini_style_server() {
        let (base, h) = fake_server("data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Yo\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":2,\"candidatesTokenCount\":1}}\n\n");
        let p = provider(Kind::Gemini, &base);
        let c = client().unwrap();
        let (text, _) = tauri::async_runtime::block_on(ask_whole(&c, &p, Some("gk"), "models/gemini-x", &json!({ "messages": [{ "role": "user", "content": "hi" }] }))).unwrap();
        assert_eq!(text, "Yo");
        let seen = h.join().unwrap();
        assert_eq!(seen[0], "/v1beta/models/gemini-x:streamGenerateContent?alt=sse");
        assert!(seen.iter().any(|h| h.eq_ignore_ascii_case("x-goog-api-key: gk")));
    }

    #[test]
    fn a_refused_setting_is_retried_without_it() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let h = std::thread::spawn(move || {
            let mut bodies = Vec::new();
            for n in 0..2 {
                let Ok(Some(mut req)) = server.recv_timeout(Duration::from_secs(20)) else { break };
                let mut b = String::new();
                let _ = req.as_reader().read_to_string(&mut b);
                bodies.push(b);
                let resp = if n == 0 {
                    tiny_http::Response::from_string("{\"error\":{\"message\":\"Unsupported parameter: 'temperature' is not supported with this model.\"}}").with_status_code(400)
                } else {
                    tiny_http::Response::from_string("data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"done\"},\"finish_reason\":\"stop\"}]}\n\n")
                };
                let _ = req.respond(resp);
            }
            bodies
        });
        let p = provider(Kind::Openai, &format!("http://127.0.0.1:{port}/v1"));
        let c = client().unwrap();
        let (text, _) = tauri::async_runtime::block_on(ask_whole(&c, &p, Some("k"), "o9", &json!({ "messages": [{ "role": "user", "content": "x" }], "temperature": 0.5 }))).unwrap();
        assert_eq!(text, "done");
        let bodies = h.join().unwrap();
        assert!(bodies[0].contains("temperature") && !bodies[1].contains("temperature"));
    }
}
