//! 0.8: which graphics card this computer has, for the Models page ("On this computer"). New Horizon's own
//! engines run on the processor; a computer with a dedicated card can run bigger models faster through Ollama
//! or LM Studio, which the app finds and adds as providers on this computer. Read once and kept.

use serde::Serialize;
use std::sync::OnceLock;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Gpu {
    /// What the card is called, as the system names it ("NVIDIA GeForce RTX 3060"), or a vendor's name.
    pub name: String,
    /// nvidia, amd, intel, apple or other.
    pub kind: String,
    /// A card with its own memory (NVIDIA, AMD Radeon RX…): bigger models run faster there.
    pub dedicated: bool,
}

/// The vendor from a name: "NVIDIA GeForce", "AMD Radeon", "Intel(R) UHD", "Apple M2".
pub fn kind_of(name: &str) -> &'static str {
    let n = name.to_ascii_lowercase();
    if n.contains("nvidia") || n.contains("geforce") || n.contains("quadro") || n.contains("rtx") { "nvidia" }
    else if n.contains("amd") || n.contains("radeon") || n.contains("ati ") { "amd" }
    else if n.contains("intel") { "intel" }
    else if n.starts_with("apple") { "apple" }
    else { "other" }
}

/// Picks the card that matters most from the names the system lists: a dedicated one first.
pub fn pick(names: &[String]) -> Option<Gpu> {
    let clean: Vec<&String> = names.iter().filter(|n| {
        let l = n.to_ascii_lowercase();
        !n.trim().is_empty() && !l.contains("basic display") && !l.contains("remote display") && !l.contains("virtual") && !l.contains("parsec") && !l.contains("mirage")
    }).collect();
    let dedicated = |n: &str| match kind_of(n) {
        "nvidia" => true,
        // AMD's integrated graphics are called "AMD Radeon(TM) Graphics" or "Radeon Vega"; cards have a model number.
        // "AMD Radeon(TM) RX Vega 8 Graphics" is a Ryzen chip's own graphics, not a card.
        "amd" => { let l = n.to_ascii_lowercase(); !l.contains("vega") && (l.contains(" rx ") || l.contains("rx ") || l.contains(" pro w") || l.contains("radeon vii")) }
        _ => false,
    };
    let best = clean.iter().find(|n| dedicated(n)).or_else(|| clean.first())?;
    let name: String = best.trim().chars().take(80).collect();
    Some(Gpu { kind: kind_of(&name).into(), dedicated: dedicated(&name), name })
}

fn names() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }"])
            .creation_flags(0x0800_0000)
            .output();
        if let Ok(o) = out { return String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect(); }
        Vec::new()
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("sysctl").args(["-n", "machdep.cpu.brand_string"]).output();
        let brand = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        if brand.starts_with("Apple") { return vec![brand]; }
        Vec::new() // an Intel Mac: its graphics don't help these engines
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // NVIDIA's driver names the card; otherwise the PCI vendor of each display card.
        let mut out = Vec::new();
        if let Ok(dir) = std::fs::read_dir("/proc/driver/nvidia/gpus") {
            for e in dir.flatten() {
                if let Ok(t) = std::fs::read_to_string(e.path().join("information")) {
                    if let Some(l) = t.lines().find(|l| l.starts_with("Model:")) { out.push(l.trim_start_matches("Model:").trim().to_string()); }
                }
            }
        }
        if out.is_empty() {
            if let Ok(dir) = std::fs::read_dir("/sys/class/drm") {
                for e in dir.flatten() {
                    let n = e.file_name().to_string_lossy().to_string();
                    if !n.starts_with("card") || n.contains('-') { continue; }
                    let v = std::fs::read_to_string(e.path().join("device/vendor")).unwrap_or_default();
                    let name = match v.trim() { "0x10de" => "NVIDIA graphics card", "0x1002" => "AMD Radeon graphics", "0x8086" => "Intel graphics", _ => continue };
                    // An AMD card with its own memory says how much (4 GB or more: chips that share memory report less).
                    let vram = std::fs::read_to_string(e.path().join("device/mem_info_vram_total")).ok().and_then(|s| s.trim().parse::<u64>().ok()).unwrap_or(0);
                    out.push(if v.trim() == "0x1002" && vram >= 4 << 30 { format!("AMD Radeon RX graphics card ({} GB)", vram >> 30) } else { name.to_string() });
                }
            }
        }
        out
    }
}

static FOUND: OnceLock<Option<Gpu>> = OnceLock::new();

#[tauri::command]
pub async fn gpu_info() -> Option<Gpu> {
    if let Some(g) = FOUND.get() { return g.clone(); }
    let g = tauri::async_runtime::spawn_blocking(|| pick(&names())).await.ok().flatten();
    let _ = FOUND.set(g.clone());
    g
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picks_the_dedicated_card() {
        let g = pick(&["Intel(R) UHD Graphics 630".into(), "NVIDIA GeForce RTX 3060".into()]).unwrap();
        assert_eq!((g.kind.as_str(), g.dedicated, g.name.as_str()), ("nvidia", true, "NVIDIA GeForce RTX 3060"));
        let a = pick(&["AMD Radeon(TM) Graphics".into()]).unwrap();
        assert_eq!((a.kind.as_str(), a.dedicated), ("amd", false));
        assert!(pick(&["AMD Radeon RX 6700 XT".into()]).unwrap().dedicated);
        assert!(!pick(&["AMD Radeon(TM) RX Vega 8 Graphics".into()]).unwrap().dedicated);
        assert_eq!(pick(&["Apple M2".into()]).unwrap().kind, "apple");
        assert!(pick(&["Microsoft Basic Display Adapter".into()]).is_none());
        assert!(pick(&[]).is_none());
    }
}
