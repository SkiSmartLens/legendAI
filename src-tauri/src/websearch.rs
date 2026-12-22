//! Web search (optional, off by default).
//!
//! When the person turns on "Let New Horizon search the web" in Settings, a question they choose
//! to search (or, with New Horizon Pro and Ultra, a question the model decides to search) goes to
//! DuckDuckGo's plain HTML page. This module reads the top results (title, link, snippet), can
//! read the text of the first few pages (https only, web pages only, size-capped, short timeouts),
//! and hands them to the chat, which asks the model to answer with numbered sources.
//!
//! The switch is kept here, in app data `websearch.json`, and every search checks it, so nothing
//! is ever searched while it is off, whatever the page or the model asks for.

use std::io::Read;
use std::net::IpAddr;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use url::Url;

/// DuckDuckGo's HTML endpoint is made for browsers without scripts; it answers plain browser requests.
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const OFFLINE: &str = "New Horizon couldn't reach the internet, so it couldn't search. Check your connection and try again.";
const MAX_RESULTS: usize = 5;
const MAX_PAGES: usize = 3;
const MAX_PAGE_CHARS: usize = 6000;
const PAGE_BYTES: u64 = 1_500_000;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Settings {
    pub enabled: bool,
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("websearch.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|p| crate::store::read_file(&p))
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, s: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    crate::store::write_file(&settings_path(app)?, text.as_bytes(), false).map_err(|e| format!("Couldn't save the setting: {e}"))
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Hit {
    pub title: String,
    pub url: String,
    pub snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

// ---------------- commands ----------------

#[tauri::command(async)] // runs off the window's thread, so the first screen doesn't wait (n-perf)
pub fn web_search_get(app: AppHandle) -> Settings {
    load(&app)
}

#[tauri::command]
pub fn web_search_set(app: AppHandle, enabled: bool) -> Result<Settings, String> {
    let s = Settings { enabled };
    save(&app, &s)?;
    Ok(s)
}

/// Searches DuckDuckGo for `query` and reads the text of the first `pages` results (0 to 3).
#[tauri::command]
pub async fn web_search(app: AppHandle, query: String, pages: Option<usize>, page_chars: Option<usize>) -> Result<Value, String> {
    if !load(&app).enabled {
        return Err("Web search is off. Turn it on in Settings first.".into());
    }
    let pages = pages.unwrap_or(2).min(MAX_PAGES);
    let chars = page_chars.unwrap_or(2500).clamp(300, MAX_PAGE_CHARS);
    tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let mut hits = search(&query)?;
        let urls: Vec<String> = hits.iter().take(pages).map(|h| h.url.clone()).collect();
        let texts: Vec<Option<String>> = std::thread::scope(|s| {
            let jobs: Vec<_> = urls.iter().map(|u| s.spawn(move || page_text(u, chars).ok())).collect();
            jobs.into_iter().map(|j| j.join().ok().flatten()).collect()
        });
        for (h, t) in hits.iter_mut().zip(texts) {
            h.text = t.filter(|t| t.len() > 80);
        }
        Ok(json!({ "query": query, "results": hits }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 0.8: the text of one web page whose link the person typed in a question (only while web search is on).
#[tauri::command]
pub async fn web_page(app: AppHandle, url: String, chars: Option<usize>) -> Result<String, String> {
    if !load(&app).enabled {
        return Err("Web search is off. Turn it on in Settings first.".into());
    }
    let chars = chars.unwrap_or(12000).clamp(300, 20000);
    tauri::async_runtime::spawn_blocking(move || page_text(&url, chars)).await.map_err(|e| e.to_string())?
}

/// 0.8 (cite.js): what a citation needs from a web page: its title, authors, site, date and address, read
/// from the page's own tags (citation_*, Open Graph, article:*, JSON-LD), not guessed by a model.
#[tauri::command]
pub async fn web_meta(app: AppHandle, url: String) -> Result<Value, String> {
    if !load(&app).enabled {
        return Err("Reading web pages is off. Turn on web search in Settings first.".into());
    }
    tauri::async_runtime::spawn_blocking(move || page_meta(&url)).await.map_err(|e| e.to_string())?
}

/// The page's HTML (up to PAGE_BYTES) and its final address, through the same checks as `page_text`.
fn page_html(url: &str) -> Result<(String, Url), String> {
    let agent = public_agent(Duration::from_secs(8), Duration::from_secs(10), 0);
    let mut current = safe_url(url)?;
    for _ in 0..4 {
        let resp = match agent.get(current.as_str()).set("User-Agent", UA).set("Accept", "text/html,application/xhtml+xml").call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, _)) => return Err(format!("the page answered with an error ({code})")),
            Err(ureq::Error::Transport(t)) if t.to_string().contains("not a public address") => return Err("not a public address".into()),
            Err(e) => return Err(net_error(e)),
        };
        if (300..400).contains(&resp.status()) {
            let loc = resp.header("Location").ok_or("redirect without an address")?;
            let next = current.join(loc).map_err(|e| e.to_string())?;
            current = safe_url(next.as_str())?;
            continue;
        }
        let ct = resp.content_type().to_ascii_lowercase();
        if ct != "text/html" && ct != "application/xhtml+xml" {
            return Err("not a web page".into());
        }
        return Ok((read_capped(resp, PAGE_BYTES)?, current));
    }
    Err("too many redirects".into())
}

pub fn page_meta(url: &str) -> Result<Value, String> {
    let (html, at) = page_html(url)?;
    Ok(meta_from_html(&html, &at))
}

/// The citation details in a page's HTML (tested on its own).
pub fn meta_from_html(html: &str, at: &Url) -> Value {
    let mut cut = html.len().min(400_000);
    while !html.is_char_boundary(cut) {
        cut -= 1;
    }
    let head = &html[..cut];
    let attr = |tag: &str, name: &str| -> Option<String> {
        let re = regex::Regex::new(&format!(r#"(?is)\b{name}\s*=\s*("([^"]*)"|'([^']*)')"#)).ok()?;
        re.captures(tag).and_then(|c| c.get(2).or_else(|| c.get(3))).map(|m| decode_entities(m.as_str()).trim().to_string())
    };
    // Every <meta …> tag: (its name or property, its content).
    let metas: Vec<(String, String)> = regex::Regex::new(r"(?is)<meta\b[^>]*>")
        .map(|re| {
            re.find_iter(head)
                .filter_map(|m| {
                    let t = m.as_str();
                    let key = attr(t, "name").or_else(|| attr(t, "property")).or_else(|| attr(t, "itemprop"))?.to_ascii_lowercase();
                    let val = attr(t, "content")?;
                    (!val.is_empty()).then_some((key, val))
                })
                .collect()
        })
        .unwrap_or_default();
    let first = |keys: &[&str]| keys.iter().find_map(|k| metas.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone()));
    let all = |key: &str| metas.iter().filter(|(n, _)| n == key).map(|(_, v)| v.clone()).collect::<Vec<_>>();
    // JSON-LD: an article's headline, authors, publisher and date.
    let mut ld_title = None;
    let mut ld_authors: Vec<String> = vec![];
    let mut ld_site = None;
    let mut ld_date = None;
    if let Ok(re) = regex::Regex::new(r#"(?is)<script[^>]*application/ld\+json[^>]*>(.*?)</script>"#) {
        for c in re.captures_iter(head) {
            let Ok(v) = serde_json::from_str::<Value>(c[1].trim()) else { continue };
            let items: Vec<Value> = match &v {
                Value::Array(a) => a.clone(),
                Value::Object(o) if o.contains_key("@graph") => o["@graph"].as_array().cloned().unwrap_or_default(),
                _ => vec![v.clone()],
            };
            for it in items {
                let kind = it["@type"].to_string().to_ascii_lowercase();
                if !(kind.contains("article") || kind.contains("posting") || kind.contains("webpage") || kind.contains("report")) {
                    continue;
                }
                if ld_title.is_none() {
                    ld_title = it["headline"].as_str().or_else(|| it["name"].as_str()).map(String::from);
                }
                if ld_authors.is_empty() {
                    let a = &it["author"];
                    let list: Vec<Value> = if a.is_array() { a.as_array().cloned().unwrap_or_default() } else { vec![a.clone()] };
                    for x in list {
                        if let Some(n) = x["name"].as_str().or_else(|| x.as_str()) {
                            ld_authors.push(n.to_string());
                        }
                    }
                }
                if ld_site.is_none() {
                    ld_site = it["publisher"]["name"].as_str().map(String::from);
                }
                if ld_date.is_none() {
                    ld_date = it["datePublished"].as_str().or_else(|| it["dateCreated"].as_str()).map(String::from);
                }
            }
        }
    }
    let title_tag = regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>").ok().and_then(|re| re.captures(head).map(|c| decode_entities(c[1].trim())));
    let title = first(&["citation_title", "dc.title"]).or(ld_title).or_else(|| first(&["og:title", "twitter:title"])).or(title_tag).unwrap_or_default();
    let mut authors = all("citation_author");
    if authors.is_empty() {
        authors = ld_authors;
    }
    if authors.is_empty() {
        authors = all("author").into_iter().chain(all("article:author")).chain(all("dc.creator")).collect();
    }
    // Profile links and handles aren't names.
    let mut seen = std::collections::HashSet::new();
    let authors: Vec<String> = authors
        .into_iter()
        // "Jane Doe and Sam Lee" is two people; "Department of Health and Human Services" is one group.
        .flat_map(|a| {
            let parts: Vec<&str> = a.split(" and ").collect();
            let people = parts.len() == 2 && parts.iter().all(|p| (2..=4).contains(&p.split_whitespace().count()) && p.split_whitespace().all(|w| w.chars().next().is_some_and(|c| c.is_uppercase())));
            if people && !a.contains(',') { parts.into_iter().map(str::to_string).collect::<Vec<_>>() } else { vec![a] }
        })
        .map(|a| a.trim().trim_start_matches("By ").trim_start_matches("by ").trim().to_string())
        .filter(|a| !a.is_empty() && !a.starts_with("http") && !a.starts_with('@') && a.len() <= 80)
        .filter(|a| seen.insert(a.to_lowercase()))
        .take(20)
        .collect();
    let host = at.host_str().unwrap_or("").trim_start_matches("www.").to_string();
    let site = first(&["og:site_name", "citation_journal_title", "application-name"]).or(ld_site).unwrap_or_else(|| host.clone());
    let date = first(&["citation_publication_date", "citation_date", "article:published_time", "dc.date", "date", "pubdate", "publish-date", "og:published_time"]).or(ld_date).unwrap_or_default();
    // "Title | Site" and "Title - Site": the site's name taken off the title.
    let mut title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    // The registrable part of the host ("wikipedia" from en.wikipedia.org), for a tail like "Wikipedia".
    let labels: Vec<&str> = host.split('.').collect();
    let main = if labels.len() >= 2 { labels[labels.len() - 2].to_lowercase() } else { String::new() };
    for sep in [" | ", " - ", " — ", " – ", " :: "] {
        if let Some(i) = title.rfind(sep) {
            let tail = title[i + sep.len()..].trim().to_lowercase();
            let squeezed: String = tail.chars().filter(|c| c.is_alphanumeric()).collect();
            if (!site.is_empty() && (tail == site.to_lowercase() || (tail.len() >= 4 && site.to_lowercase().contains(&tail)))) || (main.len() >= 4 && squeezed == main) {
                title = title[..i].trim().to_string();
                break;
            }
        }
    }
    json!({
        "title": title.chars().take(300).collect::<String>(),
        "authors": authors,
        "site": site.chars().take(120).collect::<String>(),
        "date": date.chars().take(40).collect::<String>(),
        "url": at.as_str(),
        // Only the DOI itself ("10.…"), without "doi:" or a doi.org address in front.
        "doi": first(&["citation_doi", "dc.identifier"]).and_then(|d| d.find("10.").map(|i| d[i..].trim().to_string())).unwrap_or_default(),
        "journal": first(&["citation_journal_title"]).unwrap_or_default(),
        "volume": first(&["citation_volume"]).unwrap_or_default(),
        "issue": first(&["citation_issue"]).unwrap_or_default(),
        "pages": match (first(&["citation_firstpage"]), first(&["citation_lastpage"])) {
            (Some(a), Some(b)) => format!("{a}-{b}"),
            (Some(a), None) => a,
            _ => String::new(),
        },
    })
}


/// Opens a source link in the person's own browser (never inside the app window).
#[tauri::command]
pub fn web_open(app: AppHandle, url: String) -> Result<(), String> {
    let u = Url::parse(&url).map_err(|_| "That link isn't a web address.".to_string())?;
    if !matches!(u.scheme(), "http" | "https") {
        return Err("Only web links can be opened.".into());
    }
    use tauri_plugin_shell::ShellExt;
    #[allow(deprecated)]
    app.shell().open(u.to_string(), None).map_err(|e| e.to_string())
}

// ---------------- searching ----------------

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(timeout).redirects(0).build()
}

fn net_error(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(code, _) => format!("DuckDuckGo answered with an error ({code}). Try again in a minute."),
        ureq::Error::Transport(_) => OFFLINE.into(),
    }
}

fn read_capped(resp: ureq::Response, cap: u64) -> Result<String, String> {
    let mut buf = Vec::new();
    resp.into_reader().take(cap).read_to_end(&mut buf).map_err(|_| OFFLINE.to_string())?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

pub fn search(query: &str) -> Result<Vec<Hit>, String> {
    let q: String = query.trim().chars().take(300).collect();
    if q.is_empty() {
        return Err("There's nothing to search for.".into());
    }
    let url = Url::parse_with_params("https://html.duckduckgo.com/html/", &[("q", q.as_str())]).map_err(|e| e.to_string())?;
    let resp = agent(Duration::from_secs(15))
        .get(url.as_str())
        .set("User-Agent", UA)
        .set("Accept", "text/html")
        .set("Accept-Language", "en-US,en;q=0.8")
        .call()
        .map_err(net_error)?;
    if resp.status() >= 300 {
        return Err("DuckDuckGo didn't answer the search. Try again in a minute.".into());
    }
    let body = read_capped(resp, 3_000_000)?;
    let hits = parse_results(&body, MAX_RESULTS);
    if hits.is_empty() && body.contains("anomaly") {
        return Err("DuckDuckGo wants to check that a person is searching. Try again in a few minutes.".into());
    }
    Ok(hits)
}

/// Reads the results from DuckDuckGo's HTML page, skipping ads.
pub fn parse_results(html: &str, max: usize) -> Vec<Hit> {
    const LINK: &str = "class=\"result__a\"";
    let mut hits: Vec<Hit> = Vec::new();
    let mut rest = html;
    while hits.len() < max {
        let Some(i) = rest.find(LINK) else { break };
        let tag_start = rest[..i].rfind("<a").unwrap_or(i);
        let Some(gt) = rest[i..].find('>') else { break };
        let tag_end = i + gt;
        let tag = &rest[tag_start..tag_end];
        let Some(close) = rest[tag_end..].find("</a>") else { break };
        let title = clean(&rest[tag_end + 1..tag_end + close]);
        let after = &rest[tag_end + close..];
        let next = after.find(LINK).unwrap_or(after.len());
        let block = &after[..next];
        rest = &after[next..];
        let snippet = block
            .find("result__snippet")
            .and_then(|k| {
                let start = k + block[k..].find('>')? + 1;
                let end = ["</a>", "</td>", "</div>"].iter().filter_map(|c| block[start..].find(c)).min()?;
                Some(clean(&block[start..start + end]))
            })
            .unwrap_or_default();
        let Some(url) = attr(tag, "href").and_then(|h| real_link(&h)) else { continue };
        if title.is_empty() || hits.iter().any(|h| h.url == url) {
            continue;
        }
        hits.push(Hit { title, url, snippet, text: None });
    }
    hits
}

/// The value of an attribute in a tag, with entities decoded.
fn attr(tag: &str, name: &str) -> Option<String> {
    let key = format!("{name}=\"");
    let s = tag.find(&key)? + key.len();
    let e = tag[s..].find('"')?;
    Some(decode_entities(&tag[s..s + e]))
}

/// DuckDuckGo wraps links as //duckduckgo.com/l/?uddg=<real link>. Ads go through y.js: skipped.
fn real_link(href: &str) -> Option<String> {
    let full = if href.starts_with("//") { format!("https:{href}") } else { href.to_string() };
    let u = Url::parse(&full).ok()?;
    let host = u.host_str().unwrap_or("");
    let target = if host.ends_with("duckduckgo.com") {
        if u.path().contains("y.js") {
            return None;
        }
        u.query_pairs().find(|(k, _)| k == "uddg").map(|(_, v)| v.into_owned())?
    } else {
        full
    };
    let t = Url::parse(&target).ok()?;
    if !matches!(t.scheme(), "http" | "https") || t.host_str().is_some_and(|h| h.ends_with("duckduckgo.com")) {
        return None;
    }
    Some(t.to_string())
}

// ---------------- reading pages ----------------

/// An address on the public internet: not this computer, the local network, link-local (cloud metadata),
/// shared carrier space, multicast or reserved ranges, also when written as IPv6 (mapped, NAT64, 6to4).
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_broadcast()
                || v.is_multicast()
                || v.is_documentation()
                || o[0] == 0
                || o[0] >= 240
                || (o[0] == 100 && (64..128).contains(&o[1]))
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19)))
        }
        IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(m));
            }
            let s = v.segments();
            // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address inside: it decides.
            if s[0] == 0x64 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
                return public_ip(IpAddr::V4(std::net::Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8)));
            }
            if s[0] == 0x2002 {
                return public_ip(IpAddr::V4(std::net::Ipv4Addr::new((s[1] >> 8) as u8, s[1] as u8, (s[2] >> 8) as u8, s[2] as u8)));
            }
            !(v.is_loopback()
                || v.is_unspecified()
                || v.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] == 0x2001 && s[1] == 0xdb8)
                || s[0..6] == [0, 0, 0, 0, 0, 0])
        }
    }
}

/// The proxy the app was told to use (HTTPS_PROXY and friends), whose own address may be on the local network.
fn proxy_host() -> Option<String> {
    ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .find(|v| !v.trim().is_empty())
        .and_then(|v| Url::parse(&v).or_else(|_| Url::parse(&format!("http://{v}"))).ok())
        .and_then(|u| u.host_str().map(|h| h.trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase()))
}

/// A client that only connects to public addresses: the name is looked up here and every address it gives
/// is checked before connecting, so a name that points at the local network (a rebinding domain,
/// nip.io-style names, a router's name) is refused too, on every redirect.
pub fn public_agent(connect: Duration, total: Duration, redirects: u32) -> ureq::Agent {
    let proxy = proxy_host();
    ureq::AgentBuilder::new()
        .timeout_connect(connect)
        .timeout(total)
        .redirects(redirects)
        .resolver(move |netloc: &str| -> std::io::Result<Vec<std::net::SocketAddr>> {
            use std::net::ToSocketAddrs;
            let addrs: Vec<std::net::SocketAddr> = netloc.to_socket_addrs()?.collect();
            let host = netloc.rsplit_once(':').map(|(h, _)| h).unwrap_or(netloc).trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
            if proxy.as_deref() == Some(host.as_str()) {
                return Ok(addrs); // the proxy chosen for this computer; the page's own address is its to reach
            }
            let ok: Vec<_> = addrs.into_iter().filter(|a| public_ip(a.ip())).collect();
            if ok.is_empty() {
                return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "not a public address"));
            }
            Ok(ok)
        })
        .build()
}

/// Only https pages on public hosts are read.
fn safe_url(s: &str) -> Result<Url, String> {
    let u = Url::parse(s).map_err(|_| "not a web address".to_string())?;
    if u.scheme() != "https" {
        return Err("only https pages are read".into());
    }
    // "localhost." and "nas.local." are the same names with the root dot written out.
    let host = u.host_str().unwrap_or("").trim_matches(|c| c == '[' || c == ']').trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty()
        || !host.contains('.') && host.parse::<IpAddr>().is_err() // a single name ("nas", "router") is on the local network
        || host == "localhost"
        || [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa", ".corp", ".intranet"].iter().any(|s| host.ends_with(s))
    {
        return Err("not a public address".into());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if !public_ip(ip) {
            return Err("not a public address".into());
        }
    }
    Ok(u)
}

/// The readable text of a web page, at most `max_chars` characters.
pub fn page_text(url: &str, max_chars: usize) -> Result<String, String> {
    let agent = public_agent(Duration::from_secs(8), Duration::from_secs(8), 0);
    let mut current = safe_url(url)?;
    for _ in 0..4 {
        let resp = match agent.get(current.as_str()).set("User-Agent", UA).set("Accept", "text/html,application/xhtml+xml").call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, _)) => return Err(format!("the page answered with an error ({code})")),
            Err(ureq::Error::Transport(t)) if t.to_string().contains("not a public address") => return Err("not a public address".into()),
            Err(e) => return Err(net_error(e)),
        };
        if (300..400).contains(&resp.status()) {
            let loc = resp.header("Location").ok_or("redirect without an address")?;
            let next = current.join(loc).map_err(|e| e.to_string())?;
            current = safe_url(next.as_str())?;
            continue;
        }
        let ct = resp.content_type().to_ascii_lowercase();
        if ct != "text/html" && ct != "application/xhtml+xml" {
            return Err("not a web page".into());
        }
        let body = read_capped(resp, PAGE_BYTES)?;
        return Ok(html_to_text(&body, max_chars));
    }
    Err("too many redirects".into())
}

const SKIP: &[&str] = &["script", "style", "noscript", "svg", "head", "nav", "footer", "form", "iframe", "template", "select", "button", "aside"];
const BLOCK: &[&str] = &[
    "p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "section", "article", "main", "header",
    "blockquote", "pre", "dd", "dt", "figcaption", "hr",
];

/// Turns HTML into plain text: drops scripts, menus and footers, keeps the main part when the page marks one.
pub fn html_to_text(html: &str, max_chars: usize) -> String {
    let lower = html.to_ascii_lowercase();
    let (mut from, mut to) = (0, html.len());
    for (open, close) in [("<article", "</article"), ("<main", "</main")] {
        if let Some(a) = lower.find(open) {
            if let Some(b) = lower[a..].rfind(close) {
                if b > 200 {
                    from = a;
                    to = a + b;
                    break;
                }
            }
        }
    }
    let mut out = String::new();
    let mut i = from;
    while i < to {
        if html.as_bytes()[i] == b'<' {
            let rest = &lower[i..to];
            if rest.starts_with("<!--") {
                i = rest.find("-->").map(|j| i + j + 3).unwrap_or(to);
                continue;
            }
            let closing = rest.starts_with("</");
            let name: String = rest[if closing { 2 } else { 1 }..].chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            if !closing && SKIP.contains(&name.as_str()) {
                let end = format!("</{name}");
                i = match rest.find(&end) {
                    Some(j) => rest[j..].find('>').map(|k| i + j + k + 1).unwrap_or(to),
                    None => to,
                };
                continue;
            }
            if BLOCK.contains(&name.as_str()) {
                out.push('\n');
            }
            i = rest.find('>').map(|j| i + j + 1).unwrap_or(to);
            continue;
        }
        let j = html[i..to].find('<').map(|j| i + j).unwrap_or(to);
        out.push_str(&html[i..j]);
        i = j;
    }
    let text = decode_entities(&out);
    let mut lines: Vec<String> = Vec::new();
    for line in text.lines() {
        let l = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !l.is_empty() {
            lines.push(l);
        }
    }
    let joined = lines.join("\n");
    if joined.chars().count() <= max_chars {
        return joined;
    }
    let mut cut: String = joined.chars().take(max_chars).collect();
    cut.push('…');
    cut
}

/// Strip tags, decode entities and collapse spaces (titles and snippets).
fn clean(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    decode_entities(&out).split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest[1..].find(|c: char| !(c.is_ascii_alphanumeric() || c == '#')).map(|j| j + 1);
        let decoded = end.filter(|&e| rest[e..].starts_with(';') && e > 1).and_then(|e| {
            let name = &rest[1..e];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                "mdash" => Some('—'),
                "ndash" => Some('–'),
                "hellip" => Some('…'),
                "rsquo" => Some('’'),
                "lsquo" => Some('‘'),
                "rdquo" => Some('”'),
                "ldquo" => Some('“'),
                _ if name.starts_with("#x") || name.starts_with("#X") => u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32),
                _ if name.starts_with('#') => name[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            ch.map(|c| (c, e + 1))
        });
        match decoded {
            Some((c, len)) => {
                out.push(c);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<html><body>
<div class="result results_links results_links_deep result--ad ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=shop.example&amp;ad_provider=x">Buy now</a></h2>
  <a class="result__snippet" href="https://duckduckgo.com/y.js?x=1">An ad</a>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FPhotosynthesis&amp;rut=abc">Photosynthesis - <b>Wikipedia</b></a></h2>
  <a class="result__url" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FPhotosynthesis">en.wikipedia.org</a>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x"><b>Photosynthesis</b> is how plants turn light &amp; water into sugar &#x27;food&#39;.</a>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.example.org%2Fplants%3Fa%3D1%26b%3D2&amp;rut=def">Plants and light</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=y">Second result.</a>
</div>
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FPhotosynthesis&amp;rut=zzz">Duplicate</a></h2>
</div>
</body></html>"#;

    #[test]
    fn reads_results_and_skips_ads() {
        let hits = parse_results(PAGE, 5);
        assert_eq!(hits.len(), 2, "{hits:?}");
        assert_eq!(hits[0].title, "Photosynthesis - Wikipedia");
        assert_eq!(hits[0].url, "https://en.wikipedia.org/wiki/Photosynthesis");
        assert_eq!(hits[0].snippet, "Photosynthesis is how plants turn light & water into sugar 'food'.");
        assert_eq!(hits[1].url, "https://www.example.org/plants?a=1&b=2");
        assert_eq!(hits[1].snippet, "Second result.");
        assert_eq!(parse_results(PAGE, 1).len(), 1);
        assert!(parse_results("<html>no results</html>", 5).is_empty());
    }

    #[test]
    fn citation_details_come_from_the_page() {
        let html = r#"<html><head><title>Why leaves change color | Science Weekly</title>
<meta property="og:site_name" content="Science Weekly">
<meta name="author" content="Jane Q. Doe">
<meta property="article:published_time" content="2024-10-03T08:00:00Z">
<meta property="og:title" content="Why leaves change color">
<script type="application/ld+json">{"@type":"NewsArticle","headline":"Why Leaves Change Color","author":[{"@type":"Person","name":"Jane Q. Doe"},{"name":"Sam Lee"}],"publisher":{"name":"Science Weekly"},"datePublished":"2024-10-03"}</script>
</head><body>x</body></html>"#;
        let m = meta_from_html(html, &Url::parse("https://www.scienceweekly.example/leaves").unwrap());
        assert_eq!(m["title"], "Why Leaves Change Color");
        assert_eq!(m["authors"], json!(["Jane Q. Doe", "Sam Lee"]));
        assert_eq!(m["site"], "Science Weekly");
        assert_eq!(m["date"], "2024-10-03T08:00:00Z");
        let bare = meta_from_html("<title>Notes &amp; things - Example</title>", &Url::parse("https://example.org/a").unwrap());
        assert_eq!(bare["title"], "Notes & things");
        assert_eq!(bare["site"], "example.org");
        // A tail that only shares letters with the host stays part of the title.
        let w = meta_from_html("<title>Solar power - Renewable energy</title>", &Url::parse("https://en.wikipedia.org/wiki/Solar").unwrap());
        assert_eq!(w["title"], "Solar power - Renewable energy");
        let w2 = meta_from_html("<title>Solar power - Wikipedia</title>", &Url::parse("https://en.wikipedia.org/wiki/Solar").unwrap());
        assert_eq!(w2["title"], "Solar power");
        let g = meta_from_html(r#"<meta name="author" content="Department of Health and Human Services"><meta name="citation_doi" content="doi:10.1000/xyz">"#, &Url::parse("https://hhs.gov/").unwrap());
        assert_eq!(g["authors"], json!(["Department of Health and Human Services"]));
        assert_eq!(g["doi"], "10.1000/xyz");
        // Cut near the end of a long page in the middle of a letter: no panic.
        let long = format!("<title>T</title>{}é", "a".repeat(399_999));
        assert_eq!(meta_from_html(&long, &Url::parse("https://example.org/").unwrap())["title"], "T");
    }

    #[test]
    fn page_text_keeps_the_words() {
        let html = r#"<html><head><title>T</title><script>var x = "<p>no</p>";</script></head><body>
<nav><a href="/">Home</a> <a href="/a">About</a></nav>
<article><h1>Leaves</h1><p>Leaves are <b>green</b> because of chlorophyll.</p><!-- hidden --><style>p{}</style>
<ul><li>One</li><li>Two &amp; three</li></ul>
<p>This paragraph is long enough to make the article count as the main part of the page, so the menu is left out.</p>
<p>More words to pass the two hundred byte mark easily, with a little extra text here.</p></article>
<footer>Copyright</footer></body></html>"#;
        let t = html_to_text(html, 5000);
        assert!(t.starts_with("Leaves\nLeaves are green because of chlorophyll."), "{t}");
        assert!(t.contains("One\nTwo & three"), "{t}");
        assert!(!t.contains("Home") && !t.contains("Copyright") && !t.contains("var x") && !t.contains("hidden"), "{t}");
        let short = html_to_text(html, 20);
        assert_eq!(short.chars().count(), 21);
        assert!(short.ends_with('…'));
    }

    #[test]
    fn only_public_https_pages() {
        assert!(safe_url("https://example.com/page").is_ok());
        assert!(safe_url("http://example.com/").is_err());
        assert!(safe_url("file:///etc/passwd").is_err());
        assert!(safe_url("https://localhost:8788/").is_err());
        assert!(safe_url("https://127.0.0.1/").is_err());
        assert!(safe_url("https://192.168.1.5/").is_err());
        assert!(safe_url("https://10.0.0.1/").is_err());
        assert!(safe_url("https://localhost./").is_err());
        assert!(safe_url("https://nas.local./").is_err());
        assert!(safe_url("https://router/").is_err());
        assert!(safe_url("https://printer.home.arpa/").is_err());
        assert!(safe_url("https://[::ffff:127.0.0.1]/").is_err());
        assert!(safe_url("https://[::ffff:192.168.1.1]/").is_err());
        assert!(safe_url("https://[64:ff9b::a00:1]/").is_err());
        assert!(safe_url("https://[2002:c0a8:101::1]/").is_err());
        assert!(safe_url("https://169.254.169.254/").is_err());
        assert!(public_ip("8.8.8.8".parse().unwrap()) && public_ip("2606:4700::1111".parse().unwrap()));
        // A name that points at this computer is refused when it is looked up, not only by its name.
        let a = public_agent(Duration::from_secs(2), Duration::from_secs(2), 0);
        let e = a.get("https://localtest.me.invalid/").call();
        assert!(e.is_err());
        assert!(safe_url("https://[::1]/").is_err());
        assert!(safe_url("https://printer.local/").is_err());
    }

    #[test]
    fn entities() {
        assert_eq!(decode_entities("a &amp; b &lt;c&gt; &#39;d&#x27; &nbsp;e &unknown; & f"), "a & b <c> 'd'  e &unknown; & f");
        assert_eq!(real_link("//duckduckgo.com/l/?uddg=javascript%3Aalert(1)"), None);
        assert_eq!(real_link("https://example.com/x"), Some("https://example.com/x".into()));
    }
}
