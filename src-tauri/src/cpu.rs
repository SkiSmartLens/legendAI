//! Which engine build this computer's processor can run (0.6).
//!
//! The engines used to be built for AVX2 processors only (most PCs from 2013 on). On an older or
//! low-end processor (many Pentium, Celeron and Atom chips, and Core chips from before 2013) the
//! engine stopped at once with Windows code -1073741795 (0xC000001D, STATUS_ILLEGAL_INSTRUCTION) or
//! signal 4 (SIGILL) on Linux, and the app wrongly blamed memory.
//!
//! On Windows and Linux PCs the installer now carries three builds of the llama.cpp engine
//! (scripts/build_engine.py), like Ollama does:
//! - `gguf-server`: AVX2 + FMA + F16C + BMI2 (fastest; what everyone got before)
//! - `gguf-server-avx`: AVX only (2011-2013 processors)
//! - `gguf-server-x64`: no extensions beyond x86-64 (any 64-bit PC)
//! The app picks the best one this processor supports, and steps down one level if a build still
//! stops over an instruction (`step_down`). Macs (Apple Silicon) have one build.
//!
//! The BitNet engine (New Horizon and Plus) and the picture engine need AVX2 on PCs: their fast
//! kernels are chosen when they are built, and without AVX2 the BitNet model answers with nonsense.
//! On a PC without AVX2 the starter model is New Horizon Mini instead (`starter`).

use std::sync::atomic::{AtomicU8, Ordering};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    /// No extensions beyond x86-64.
    Basic = 0,
    /// AVX, without AVX2.
    Avx = 1,
    /// AVX2, FMA, F16C and BMI2 (or not an x86 PC: Apple Silicon and others have one build).
    Full = 2,
}

/// What the processor reports (the operating system's support for AVX included).
pub fn detected() -> Level {
    #[cfg(target_arch = "x86_64")]
    {
        let full = std::arch::is_x86_feature_detected!("avx2")
            && std::arch::is_x86_feature_detected!("fma")
            && std::arch::is_x86_feature_detected!("f16c")
            && std::arch::is_x86_feature_detected!("bmi2");
        if full {
            Level::Full
        } else if std::arch::is_x86_feature_detected!("avx") {
            Level::Avx
        } else {
            Level::Basic
        }
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        Level::Full
    }
}

/// A lower level after a build stopped over an instruction this session (255 = none).
static CAP: AtomicU8 = AtomicU8::new(255);

/// The level the engine runs at: what the processor reports, or lower after a step down.
pub fn level() -> Level {
    let d = detected();
    match CAP.load(Ordering::Relaxed) {
        0 => Level::Basic.min(d),
        1 => Level::Avx.min(d),
        _ => d,
    }
}

/// Only PCs (Windows and Linux on x86-64) carry the extra builds.
pub const HAS_VARIANTS: bool = cfg!(all(target_arch = "x86_64", any(windows, target_os = "linux")));

/// The llama.cpp engine build to start.
pub fn gguf_sidecar() -> &'static str {
    if !HAS_VARIANTS {
        return "gguf-server";
    }
    sidecar_for(level())
}

fn sidecar_for(l: Level) -> &'static str {
    match l {
        Level::Full => "gguf-server",
        Level::Avx => "gguf-server-avx",
        Level::Basic => "gguf-server-x64",
    }
}

/// After the llama.cpp engine stopped over an instruction: use the next lower build. False when
/// there is none left (already the basic build, or a computer with one build).
pub fn step_down() -> bool {
    if !HAS_VARIANTS {
        return false;
    }
    let next = match level() {
        Level::Full => Level::Avx,
        Level::Avx => Level::Basic,
        Level::Basic => return false,
    };
    CAP.store(next as u8, Ordering::Relaxed);
    true
}

/// The BitNet models (New Horizon, Plus) and the picture engine need AVX2 here.
pub fn avx2() -> bool {
    detected() == Level::Full
}

/// Below this much memory (GB, as the app rounds it) New Horizon starts with Mini, the lightest model.
pub const LOW_RAM_GB: u64 = 6;

/// The model a new install downloads first: New Horizon, or Mini on a processor without AVX2 or a
/// computer with little memory.
pub fn starter() -> &'static str {
    starter_for(avx2(), crate::models::ram_gb())
}

pub fn starter_for(avx2: bool, ram_gb: u64) -> &'static str {
    let low_ram = ram_gb > 0 && ram_gb < LOW_RAM_GB;
    if avx2 && !low_ram { "legend" } else { "mini" }
}

/// Shown for New Horizon and Plus on a processor without AVX2.
pub const BITNET_NEEDS_AVX2: &str = "needs a processor with AVX2 (most PCs from 2013 on), which this computer doesn't have";

/// The engine stopped because the processor doesn't have an instruction the build uses.
/// Windows: exit code 0xC000001D (STATUS_ILLEGAL_INSTRUCTION; -1073741795 as a signed code).
/// Linux and Mac: signal 4 (SIGILL).
pub fn illegal_instruction(code: Option<i32>, signal: Option<i32>) -> bool {
    signal == Some(4) || code.map(|c| c as u32 == 0xC000_001D).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn illegal_instruction_codes() {
        assert!(illegal_instruction(Some(-1073741795), None));
        assert!(illegal_instruction(None, Some(4)));
        assert!(!illegal_instruction(Some(1), None));
        assert!(!illegal_instruction(Some(-1073741819), None)); // 0xC0000005, an access violation
        assert!(!illegal_instruction(None, Some(9)));
    }

    #[test]
    fn builds_by_level() {
        assert_eq!(sidecar_for(Level::Full), "gguf-server");
        assert_eq!(sidecar_for(Level::Avx), "gguf-server-avx");
        assert_eq!(sidecar_for(Level::Basic), "gguf-server-x64");
        assert!(Level::Basic < Level::Avx && Level::Avx < Level::Full);
    }

    #[test]
    fn starter_follows_avx2() {
        assert!(crate::models::spec(starter()).is_some());
        assert_eq!(starter_for(true, 16), "legend");
        assert_eq!(starter_for(true, 0), "legend"); // memory unknown
        assert_eq!(starter_for(false, 16), "mini");
        assert_eq!(starter_for(true, 4), "mini");
        assert_eq!(starter_for(true, 3), "mini");
        assert_eq!(starter_for(true, 6), "legend");
    }
}
