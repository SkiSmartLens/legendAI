//! Add any model from Hugging Face (0.7.0). The person searches, picks a repository and one of its GGUF
//! files, and New Horizon adds it to Models like any other: pinned to the repository's current revision,
//! checked against the SHA-256 that Hugging Face lists for the file (its LFS id), and run on the same
//! llama.cpp engine with `--jinja`, so it can use tools and plugins when the model was trained for them.
//!
//! What was added is kept in `custom-models.json` in the app's data folder and loaded at start
//! (`models::add_custom`). Ids start "hf-". Gated or private repositories are left out (they need a sign-in
//! to download), and so are files split into more than two parts.

use crate::models::{self, Engine, ModelSpec, Shard};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Runtime};

const API: &str = "https://huggingface.co/api";
const FILE: &str = "custom-models.json";
/// Conversation length for added models: plenty for chat and tools, and light on memory.
const CONTEXT: u32 = 8192;

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// One added model, as saved in custom-models.json.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Saved {
    pub id: String,
    pub repo: String,
    pub revision: String,
    pub path: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub part2: Option<Part>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Part {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(25)).user_agent("NewHorizon").build()
}

fn get(url: &str) -> Result<Value, String> {
    agent()
        .get(url)
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(404, _) => "Hugging Face doesn't have that model (or it's private).".to_string(),
            ureq::Error::Status(401 | 403, _) => "That model needs a Hugging Face sign-in to download, so it can't be added here.".to_string(),
            e => format!("Couldn't reach Hugging Face ({e}). Is the internet connected?"),
        })?
        .into_json()
        .map_err(|e| e.to_string())
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// "unsloth/Qwen3.5-4B-GGUF" style names only (no slashes beyond the one, no dots at the ends).
fn ok_repo(r: &str) -> bool {
    let re = regex::Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$").unwrap();
    re.is_match(r) && !r.contains("..")
}

fn ok_path(p: &str) -> bool {
    !p.is_empty() && !p.starts_with('/') && !p.contains("..") && !p.contains('\\') && p.to_lowercase().ends_with(".gguf")
}

/// "Qwen3.5-4B-GGUF" from "unsloth/Qwen3.5-4B-GGUF", without the GGUF ending.
fn short_name(repo: &str) -> String {
    let name = repo.rsplit('/').next().unwrap_or(repo);
    let re = regex::Regex::new(r"(?i)[-_.]?gguf$").unwrap();
    re.replace(name, "").to_string()
}

/// "4B", "35B-A3B" -> "35B", "1.5B"; empty when the name doesn't say.
fn params(name: &str) -> String {
    let re = regex::Regex::new(r"(?i)(?:^|[-_ .])(\d+(?:\.\d+)?)\s?([bm])(?:$|[-_ .])").unwrap();
    re.captures(name).map(|c| format!("{}{}", &c[1], c[2].to_uppercase())).unwrap_or_default()
}

/// The compression level from a file name: "Q4_K_M", "UD-IQ2_XXS", "BF16".
fn quant(path: &str) -> String {
    let file = path.rsplit('/').next().unwrap_or(path);
    let re = regex::Regex::new(r"(?i)((?:UD-)?(?:IQ\d_[A-Z0-9_]+|Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32|TQ\d_\d|I2_S))").unwrap();
    re.find_iter(file).last().map(|m| m.as_str().trim_end_matches('_').to_uppercase()).unwrap_or_else(|| "GGUF".into())
}

/// Memory it needs while running (GB): the file, plus the conversation memory and working buffers.
fn uses_gb(bytes: u64) -> f32 {
    ((bytes as f64 / 1e9) * 1.05 + 1.0) as f32
}

/// The computer's memory it should have: what it uses, plus room for the system and other apps.
fn min_ram(bytes: u64) -> u64 {
    ((uses_gb(bytes) as f64 + 3.0).ceil() as u64).max(4)
}

/// A file split as "<prefix>-00001-of-00002.gguf": (prefix, part, parts).
fn split(path: &str) -> Option<(&str, u32, u32)> {
    let stem = path.strip_suffix(".gguf")?;
    let (rest, total) = stem.rsplit_once("-of-")?;
    let (prefix, part) = rest.rsplit_once('-')?;
    Some((prefix, part.parse().ok()?, total.parse().ok()?))
}

/// The id of an added file: "hf-" and a readable slug, made unique with a short hash of repo + file.
fn make_id(repo: &str, path: &str) -> String {
    use sha2::{Digest, Sha256};
    let h = hex::encode(Sha256::digest(format!("{repo}/{path}").as_bytes()));
    let slug: String = format!("{}-{}", short_name(repo), quant(path))
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let slug = slug.split('-').filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
    let slug: String = slug.chars().take(36).collect();
    format!("hf-{}-{}", slug.trim_end_matches('-'), &h[..6])
}

/// The local file name: unique per added model, so two repos with the same file name don't collide.
/// A two-part model keeps its "-00001-of-00002" ending, so llama.cpp finds part 2 beside it.
fn local_file(id: &str, path: &str) -> String {
    let file = path.rsplit('/').next().unwrap_or(path);
    format!("{id}--{file}")
}

fn spec_of(s: &Saved) -> ModelSpec {
    let name = short_name(&s.repo);
    let total = s.size + s.part2.as_ref().map_or(0, |p| p.size);
    let url = |p: &str| format!("https://huggingface.co/{}/resolve/{}/{}", s.repo, s.revision, p);
    let shard = s.part2.as_ref().map(|p| {
        &*Box::leak(Box::new(Shard { file: leak(local_file(&s.id, &p.path)), url: leak(url(&p.path)), size: p.size, sha256: leak(p.sha256.clone()) }))
    });
    ModelSpec {
        id: leak(s.id.clone()),
        name: leak(format!("{name} ({})", quant(&s.path))),
        base: leak(s.repo.clone()),
        params: leak(params(&name)),
        detail: "Added from Hugging Face",
        engine: Engine::Gguf,
        file: leak(local_file(&s.id, &s.path)),
        url: Some(leak(url(&s.path))),
        size: s.size,
        sha256: leak(s.sha256.clone()),
        context: CONTEXT,
        tools: true,
        min_ram_gb: min_ram(total),
        uses_gb: uses_gb(total),
        full_gb: 0.0,
        coder: false,
        kv4: false,
        draft: None,
        shard,
        // Picked on purpose: never suggested, and not part of "Download all".
        optional: true,
    }
}

fn file_path() -> Option<PathBuf> {
    DIR.get().map(|d| d.join(FILE))
}

fn read_saved() -> Vec<Saved> {
    file_path().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_saved(list: &[Saved]) -> Result<(), String> {
    let p = file_path().ok_or("New Horizon hasn't finished starting.")?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    crate::store::write_file(&p, text.as_bytes(), false).map_err(|e| format!("Couldn't save the model list: {e}"))
}

/// At start: the models added earlier come back into Models.
pub fn init(data_dir: &Path) {
    let _ = DIR.set(data_dir.to_path_buf());
    // Every part of a saved entry that becomes a file name or an address is checked again (the list is a
    // file on disk that could have been changed): an id or second part with ../ would reach outside models/.
    let hex = |t: &str, n: usize| t.len() == n && t.chars().all(|c| c.is_ascii_hexdigit());
    let ok_id = |id: &str| id.starts_with("hf-") && id.len() <= 120 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    for s in read_saved() {
        let part_ok = s.part2.as_ref().is_none_or(|p| ok_path(&p.path) && !p.path.contains(':') && hex(&p.sha256, 64));
        if ok_id(&s.id) && ok_repo(&s.repo) && ok_path(&s.path) && !s.path.contains(':') && hex(&s.revision, 40) && hex(&s.sha256, 64) && part_ok {
            models::add_custom(spec_of(&s));
        }
    }
}

/// Search results: repositories with GGUF files, most downloaded first.
fn search_items(v: &Value) -> Vec<Value> {
    v.as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter(|m| m["private"] != true && (m["gated"] == false || m["gated"].is_null()))
        .filter_map(|m| {
            let id = m["id"].as_str().filter(|r| ok_repo(r))?;
            let tags: Vec<&str> = m["tags"].as_array().map(|t| t.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
            let base = tags.iter().find_map(|t| t.strip_prefix("base_model:quantized:").or_else(|| t.strip_prefix("base_model:"))).unwrap_or("");
            Some(json!({
                "repo": id,
                "name": short_name(id),
                "params": params(&short_name(id)),
                "downloads": m["downloads"].as_u64().unwrap_or(0),
                "likes": m["likes"].as_u64().unwrap_or(0),
                "base": base,
                "chat": tags.contains(&"conversational"),
                "vision": tags.contains(&"image-text-to-text"),
            }))
        })
        .collect()
}

/// The GGUF files of one revision that can be added, with what each needs on this computer.
fn file_items(tree: &Value, ram_gb: u64) -> Vec<Value> {
    let files: Vec<&Value> = tree.as_array().map(|a| a.iter().collect()).unwrap_or_default();
    let lfs = |f: &Value| -> Option<(String, u64, String)> {
        let p = f["path"].as_str()?.to_string();
        let sha = f["lfs"]["oid"].as_str()?.to_string();
        Some((p, f["lfs"]["size"].as_u64().or(f["size"].as_u64())?, sha))
    };
    let mut out = vec![];
    for f in &files {
        let Some((path, size, sha)) = lfs(f) else { continue };
        if !ok_path(&path) || sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let lower = path.to_lowercase();
        // Vision projectors and draft heads aren't chat models on their own.
        if lower.contains("mmproj") || lower.contains("/mtp") || lower.starts_with("mtp") {
            continue;
        }
        let mut total = size;
        let mut part2 = Value::Null;
        if let Some((prefix, part, parts)) = split(&path) {
            if part != 1 {
                continue;
            }
            if parts != 2 {
                out.push(json!({ "path": path, "quant": quant(&path), "size": size, "ok": false,
                    "why": format!("Split into {parts} parts, which New Horizon can't download yet.") }));
                continue;
            }
            let want = format!("{prefix}-00002-of-00002.gguf");
            let Some((p2, s2, sha2)) = files.iter().filter_map(|f| lfs(f)).find(|(p, _, _)| *p == want) else { continue };
            total += s2;
            part2 = json!({ "path": p2, "size": s2, "sha256": sha2 });
        }
        let fits = ram_gb == 0 || min_ram(total) <= ram_gb;
        out.push(json!({
            "path": path, "quant": quant(&path), "size": total, "sha256": sha, "part2": part2,
            "uses_gb": uses_gb(total), "min_ram_gb": min_ram(total), "ok": true, "fits": fits,
        }));
    }
    out.sort_by_key(|f| f["size"].as_u64().unwrap_or(0));
    out
}

/// The repository's current revision (a full commit id), so what's added never changes under the person.
fn revision(repo: &str) -> Result<String, String> {
    let info = get(&format!("{API}/models/{repo}"))?;
    if info["gated"] != false && !info["gated"].is_null() {
        return Err("That model needs a Hugging Face sign-in to download, so it can't be added here.".into());
    }
    let sha = info["sha"].as_str().filter(|s| s.len() == 40 && s.chars().all(|c| c.is_ascii_hexdigit())).ok_or("Hugging Face didn't say which version this is.")?;
    Ok(sha.to_string())
}

fn tree(repo: &str, rev: &str) -> Result<Value, String> {
    get(&format!("{API}/models/{repo}/tree/{rev}?recursive=1"))
}

// ---------------- commands ----------------

#[tauri::command]
pub async fn hf_search(query: String) -> Result<Vec<Value>, String> {
    let q = query.trim().to_string();
    if q.is_empty() {
        return Ok(vec![]);
    }
    tauri::async_runtime::spawn_blocking(move || {
        // A pasted link or "owner/name": that repository first.
        let link = q.trim_start_matches("https://").trim_start_matches("huggingface.co/").trim_end_matches('/').to_string();
        let mut items = vec![];
        if ok_repo(&link) {
            if let Ok(info) = get(&format!("{API}/models/{link}")) {
                items.extend(search_items(&json!([info])));
            }
        }
        let v = get(&format!("{API}/models?search={}&filter=gguf&sort=downloads&direction=-1&limit=40", enc(&q)))?;
        for it in search_items(&v) {
            if !items.iter().any(|o| o["repo"] == it["repo"]) {
                items.push(it);
            }
        }
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn hf_files(repo: String) -> Result<Value, String> {
    if !ok_repo(&repo) {
        return Err("That isn't a Hugging Face model name (it looks like owner/name).".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let rev = revision(&repo)?;
        let mut files = file_items(&tree(&repo, &rev)?, models::ram_gb());
        for f in files.iter_mut() {
            if let Some(p) = f["path"].as_str().map(String::from) {
                f["id"] = json!(make_id(&repo, &p));
            }
        }
        Ok(json!({ "repo": repo, "revision": rev, "files": files, "ram_gb": models::ram_gb() }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Adds one file. Everything is read from Hugging Face again here (nothing from the page is trusted but
/// the names), at the revision the page saw.
#[tauri::command]
pub async fn hf_add<R: Runtime>(app: AppHandle<R>, repo: String, revision: String, path: String) -> Result<String, String> {
    if !ok_repo(&repo) || !ok_path(&path) || revision.len() != 40 || !revision.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("That model can't be added.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let files = file_items(&tree(&repo, &revision)?, 0);
        let f = files.iter().find(|f| f["path"] == path.as_str() && f["ok"] == true).ok_or("That file isn't in the model any more.")?;
        let id = make_id(&repo, &path);
        let part2 = f["part2"].is_object().then(|| Part {
            path: f["part2"]["path"].as_str().unwrap_or("").into(),
            size: f["part2"]["size"].as_u64().unwrap_or(0),
            sha256: f["part2"]["sha256"].as_str().unwrap_or("").into(),
        });
        let saved = Saved {
            id: id.clone(),
            repo,
            revision,
            path: path.clone(),
            size: f["size"].as_u64().unwrap_or(0) - part2.as_ref().map_or(0, |p| p.size),
            sha256: f["sha256"].as_str().unwrap_or("").into(),
            part2,
        };
        let mut list = read_saved();
        // The same file at a newer revision: a copy already downloaded stays as it is (its check is for the
        // revision it came from), rather than being taken as damaged and removed.
        if let Some(old) = list.iter().find(|s| s.id == id) {
            if old.sha256 != saved.sha256 && models::spec(&id).is_some_and(|m| models::installed(&app, m)) {
                return Ok(id);
            }
        }
        list.retain(|s| s.id != id);
        list.push(saved.clone());
        write_saved(&list)?;
        models::add_custom(spec_of(&saved));
        Ok(id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Takes an added model off the list (its file is removed first with `delete_model`, if downloaded).
#[tauri::command]
pub fn hf_forget<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    if !models::is_custom(&id) {
        return Err("Only models added from Hugging Face can be taken off the list.".into());
    }
    if let Some(m) = models::spec(&id) {
        if models::installed(&app, m) {
            return Err("Remove the downloaded model first.".into());
        }
        if let Ok(p) = models::model_path(&app, m) {
            models::remove_partial(&p, m.size);
        }
        models::remove_shard(&app, m);
    }
    let mut list = read_saved();
    list.retain(|s| s.id != id);
    write_saved(&list)?;
    models::remove_custom(&id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(short_name("unsloth/Qwen3.5-4B-GGUF"), "Qwen3.5-4B");
        assert_eq!(short_name("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF"), "Meta-Llama-3.1-8B-Instruct");
        assert_eq!(params("Qwen3.5-4B"), "4B");
        assert_eq!(params("Qwen4-35B-A3B"), "35B");
        assert_eq!(params("SmolLM2-360M-Instruct"), "360M");
        assert_eq!(params("Phi"), "");
        assert_eq!(quant("Qwen3.5-4B-Q4_K_M.gguf"), "Q4_K_M");
        assert_eq!(quant("UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00001-of-00002.gguf"), "UD-IQ1_M");
        assert_eq!(quant("model-bf16.gguf"), "BF16");
        assert_eq!(split("a/b-00001-of-00002.gguf"), Some(("a/b", 1, 2)));
        assert_eq!(split("b.gguf"), None);
        let id = make_id("unsloth/Qwen3.5-4B-GGUF", "Qwen3.5-4B-Q4_K_M.gguf");
        assert!(id.starts_with("hf-qwen3-5-4b-q4-k-m-") && id.len() < 50, "{id}");
        assert_ne!(id, make_id("other/Qwen3.5-4B-GGUF", "Qwen3.5-4B-Q4_K_M.gguf"));
        assert!(ok_repo("unsloth/Qwen3.5-4B-GGUF") && !ok_repo("a/../b") && !ok_repo("a/b/c") && !ok_repo("../x"));
        assert!(ok_path("UD-IQ1_M/x.gguf") && !ok_path("../x.gguf") && !ok_path("/x.gguf") && !ok_path("x.bin"));
        assert!(min_ram(2_740_937_888) >= 6 && min_ram(100) <= 5);
    }

    #[test]
    fn reads_hugging_face_answers() {
        // Shapes as Hugging Face answered in December 2026 (CI run 48993880803).
        let search = json!([
            { "id": "bartowski/Meta-Llama-3.1-8B-Instruct-GGUF", "gated": false, "private": false, "downloads": 460025, "likes": 443,
              "tags": ["gguf", "base_model:quantized:meta-llama/Llama-3.1-8B-Instruct", "conversational"] },
            { "id": "someone/Gated-GGUF", "gated": "manual", "private": false, "downloads": 5, "tags": [] },
            { "id": "bad/../repo", "gated": false, "downloads": 1, "tags": [] }
        ]);
        let items = search_items(&search);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["name"], "Meta-Llama-3.1-8B-Instruct");
        assert_eq!(items[0]["base"], "meta-llama/Llama-3.1-8B-Instruct");
        assert_eq!(items[0]["chat"], true);
        let sha = |c: char| c.to_string().repeat(64);
        let tree = json!([
            { "type": "file", "path": ".gitattributes", "size": 3060 },
            { "type": "file", "path": "Qwen3.5-4B-Q4_K_M.gguf", "size": 2740937888u64, "lfs": { "oid": sha('a'), "size": 2740937888u64 } },
            { "type": "file", "path": "mmproj-F16.gguf", "size": 600000000, "lfs": { "oid": sha('b'), "size": 600000000 } },
            { "type": "file", "path": "UD-IQ1_M/Big-UD-IQ1_M-00001-of-00002.gguf", "size": 10825818208u64, "lfs": { "oid": sha('c'), "size": 10825818208u64 } },
            { "type": "file", "path": "UD-IQ1_M/Big-UD-IQ1_M-00002-of-00002.gguf", "size": 11520258240u64, "lfs": { "oid": sha('d'), "size": 11520258240u64 } },
            { "type": "file", "path": "Q8/Huge-Q8_0-00001-of-00003.gguf", "size": 1, "lfs": { "oid": sha('e'), "size": 1 } },
            { "type": "file", "path": "weird.gguf", "size": 5, "lfs": { "oid": "nothex", "size": 5 } }
        ]);
        let files = file_items(&tree, 16);
        let paths: Vec<&str> = files.iter().map(|f| f["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["Q8/Huge-Q8_0-00001-of-00003.gguf", "Qwen3.5-4B-Q4_K_M.gguf", "UD-IQ1_M/Big-UD-IQ1_M-00001-of-00002.gguf"]);
        assert_eq!(files[0]["ok"], false);
        assert_eq!(files[1]["fits"], true);
        assert_eq!(files[2]["size"], 22346076448u64);
        assert_eq!(files[2]["fits"], false);
        assert_eq!(files[2]["part2"]["sha256"], sha('d'));
    }

    #[test]
    fn added_models_become_models() {
        let saved = Saved {
            id: make_id("unsloth/Qwen4-35B-A3B-GGUF", "UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00001-of-00002.gguf"),
            repo: "unsloth/Qwen4-35B-A3B-GGUF".into(),
            revision: "3260a77d6f04ad2a5b227b1915b6a1d148140fad".into(),
            path: "UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00001-of-00002.gguf".into(),
            size: 10_825_818_208,
            sha256: "0853d8fb30bf39283ae641ace1a882db3525618c7a3e08c0dd56c9d4655810fe".into(),
            part2: Some(Part { path: "UD-IQ1_M/Qwen4-35B-A3B-UD-IQ1_M-00002-of-00002.gguf".into(), size: 11_520_258_240, sha256: "d".repeat(64) }),
        };
        let m = models::add_custom(spec_of(&saved));
        assert_eq!(models::spec(&saved.id).unwrap().id, m.id);
        assert_eq!(m.name, "Qwen4-35B-A3B (UD-IQ1_M)");
        assert_eq!(m.params, "35B");
        assert!(m.url.unwrap().starts_with("https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-IQ1_M/"));
        // Part 2 sits beside part 1 under the name llama.cpp looks for.
        let s = m.shard.unwrap();
        assert_eq!(s.file.replace("00002-of", "00001-of"), m.file);
        assert!(m.tools && m.optional && m.engine == Engine::Gguf);
        assert!(models::listed(m, 8, false), "an added model is always listed");
        assert_eq!(models::total_size(m), 22_346_076_448);
        models::remove_custom(&saved.id);
        assert!(models::spec(&saved.id).is_none());
    }

    #[test]
    fn hugging_face_search_works() {
        if std::env::var_os("NH_NET_TEST").is_none() {
            return;
        }
        let rt = tauri::async_runtime::block_on(hf_search("qwen3.5 4b".into())).unwrap();
        assert!(!rt.is_empty());
        let repo = rt[0]["repo"].as_str().unwrap().to_string();
        let files = tauri::async_runtime::block_on(hf_files(repo.clone())).unwrap();
        println!("{repo}: {}", files["files"].as_array().unwrap().len());
        assert!(files["files"].as_array().unwrap().iter().any(|f| f["ok"] == true));
        let one = tauri::async_runtime::block_on(hf_search("https://huggingface.co/unsloth/Qwen3.5-4B-GGUF".into())).unwrap();
        assert_eq!(one[0]["repo"], "unsloth/Qwen3.5-4B-GGUF");
    }
}
