//! Rearranges a downloaded BitNet (I2_S) model for Apple Silicon.
//!
//! The published I2_S files are packed for x86: blocks of 128 weights in 32 bytes, weight j in
//! byte j % 32 at bits (6 - 2 * (j / 32)). The pinned BitNet engine's ARM kernels read blocks of
//! 64 weights in 16 bytes (QK_I2_S = 64). Fed the x86 file, the Mac engine answers with random
//! words. This is the Rust twin of scripts/repack_i2s_arm.py (which CI runs on the bundled model);
//! the app runs it on models downloaded on a Mac (New Horizon Plus).
//!
//! token_embd.weight is left alone: dequantize_row_i2_s always reads the 128 layout.
//! A file must be repacked exactly once. A marker file `<model>.gguf.arm` records that it was.

use std::fs::{File, OpenOptions};
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::models::{Engine, ModelSpec};

const GGML_TYPE_I2_S: u32 = 36;

/// True when this computer's engine needs the ARM layout for this model.
pub fn needed(m: &ModelSpec) -> bool {
    cfg!(all(target_os = "macos", target_arch = "aarch64")) && m.engine == Engine::Bitnet && m.url.is_some()
}

pub fn marker(model: &Path) -> PathBuf {
    model.with_extension("gguf.arm")
}

/// Before starting the engine: repack a model that was downloaded by an older version (once).
/// The file is first checked against the published SHA-256, so a file is never repacked twice.
pub fn ensure(path: &Path, m: &ModelSpec) -> Result<(), String> {
    if !needed(m) || marker(path).exists() {
        return Ok(());
    }
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    if hex::encode(h.finalize()) != m.sha256 {
        // Most likely a repack that was cut off. The file can't be trusted any more.
        let _ = std::fs::remove_file(path);
        return Err(format!("{} needs to be downloaded again. Open Models to download it.", m.name));
    }
    repack_file(path)?;
    std::fs::write(marker(path), b"arm64 I2_S layout\n").map_err(|e| e.to_string())?;
    crate::verify::remember(path, m.sha256);
    Ok(())
}

/// x86 128-layout bytes -> ARM 64-layout bytes, in place (length must be a multiple of 32).
pub fn repack_block(data: &mut [u8]) {
    let mut vals = [0u8; 128];
    for chunk in data.chunks_exact_mut(32) {
        for (pos, &b) in chunk.iter().enumerate() {
            for g in 0..4 {
                vals[g * 32 + pos] = (b >> (6 - 2 * g)) & 3;
            }
        }
        // Weights k*64 + g*16 + pos go to byte k*16 + pos at bits (6 - 2g).
        chunk.fill(0);
        for (j, &v) in vals.iter().enumerate() {
            let (k, g, pos) = (j / 64, (j % 64) / 16, j % 16);
            chunk[k * 16 + pos] |= v << (6 - 2 * g);
        }
    }
}

struct Tensor {
    name: String,
    weights: u64,
    ttype: u32,
    offset: u64,
}

fn read_layout(path: &Path) -> Result<(u64, Vec<Tensor>), String> {
    let mut r = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    fn u32_(r: &mut impl Read) -> std::io::Result<u32> {
        let mut b = [0u8; 4];
        r.read_exact(&mut b)?;
        Ok(u32::from_le_bytes(b))
    }
    fn u64_(r: &mut impl Read) -> std::io::Result<u64> {
        let mut b = [0u8; 8];
        r.read_exact(&mut b)?;
        Ok(u64::from_le_bytes(b))
    }
    fn string(r: &mut impl Read) -> std::io::Result<String> {
        let n = u64_(r)? as usize;
        let mut b = vec![0u8; n];
        r.read_exact(&mut b)?;
        Ok(String::from_utf8_lossy(&b).into_owned())
    }
    /// Reads one metadata value; returns it as a number when it is an integer.
    fn value(r: &mut impl Read, t: u32) -> std::io::Result<Option<u64>> {
        let size = match t {
            0 | 1 | 7 => 1,
            2 | 3 => 2,
            4 | 5 | 6 => 4,
            10 | 11 | 12 => 8,
            8 => {
                string(r)?;
                return Ok(None);
            }
            9 => {
                let (et, n) = (u32_(r)?, u64_(r)?);
                for _ in 0..n {
                    value(r, et)?;
                }
                return Ok(None);
            }
            _ => return Err(std::io::Error::other(format!("unknown GGUF value type {t}"))),
        };
        let mut b = [0u8; 8];
        r.read_exact(&mut b[..size])?;
        Ok(if t == 6 || t == 12 { None } else { Some(u64::from_le_bytes(b)) })
    }
    let io = |e: std::io::Error| e.to_string();
    let mut magic = [0u8; 4];
    r.read_exact(&mut magic).map_err(io)?;
    if &magic != b"GGUF" {
        return Err("Not a GGUF file.".into());
    }
    let _version = u32_(&mut r).map_err(io)?;
    let (n_tensors, n_kv) = (u64_(&mut r).map_err(io)?, u64_(&mut r).map_err(io)?);
    let mut alignment = 32u64;
    for _ in 0..n_kv {
        let key = string(&mut r).map_err(io)?;
        let t = u32_(&mut r).map_err(io)?;
        let v = value(&mut r, t).map_err(io)?;
        if key == "general.alignment" {
            alignment = v.unwrap_or(32).max(1);
        }
    }
    let mut tensors = Vec::new();
    for _ in 0..n_tensors {
        let name = string(&mut r).map_err(io)?;
        let n_dims = u32_(&mut r).map_err(io)?;
        let mut weights = 1u64;
        for _ in 0..n_dims {
            weights *= u64_(&mut r).map_err(io)?;
        }
        let ttype = u32_(&mut r).map_err(io)?;
        let offset = u64_(&mut r).map_err(io)?;
        tensors.push(Tensor { name, weights, ttype, offset });
    }
    let pos = r.stream_position().map_err(io)?;
    Ok((pos + (alignment - pos % alignment) % alignment, tensors))
}

/// Rewrites every I2_S weight tensor (except token_embd) in place. Returns how many.
pub fn repack_file(path: &Path) -> Result<usize, String> {
    let (start, tensors) = read_layout(path)?;
    let mut f = OpenOptions::new().read(true).write(true).open(path).map_err(|e| e.to_string())?;
    let mut done = 0;
    let mut buf = Vec::new();
    for t in tensors.iter().filter(|t| t.ttype == GGML_TYPE_I2_S && t.name != "token_embd.weight") {
        if t.weights % 128 != 0 {
            return Err(format!("{}: {} weights is not a multiple of 128", t.name, t.weights));
        }
        buf.resize((t.weights / 4) as usize, 0);
        f.seek(SeekFrom::Start(start + t.offset)).map_err(|e| e.to_string())?;
        f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        repack_block(&mut buf);
        f.seek(SeekFrom::Start(start + t.offset)).map_err(|e| e.to_string())?;
        f.write_all(&buf).map_err(|e| e.to_string())?;
        done += 1;
    }
    f.sync_all().map_err(|e| e.to_string())?;
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Same rule as scripts/repack_i2s_arm.py, written the slow obvious way.
    #[test]
    fn block_matches_reference() {
        let mut x86 = [0u8; 64];
        let mut seed = 12345u32;
        for b in x86.iter_mut() {
            seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
            *b = (seed >> 16) as u8;
        }
        let weight_x86 = |d: &[u8], j: usize| (d[(j / 128) * 32 + (j % 128) % 32] >> (6 - 2 * ((j % 128) / 32))) & 3;
        let weight_arm = |d: &[u8], j: usize| (d[(j / 64) * 16 + (j % 64) % 16] >> (6 - 2 * ((j % 64) / 16))) & 3;
        let mut arm = x86;
        repack_block(&mut arm);
        for j in 0..256 {
            assert_eq!(weight_x86(&x86, j), weight_arm(&arm, j), "weight {j}");
        }
    }

    /// Repacks a real model and prints its SHA-256 (compare with the Python script's output).
    /// Runs only when LEGEND_ARMPACK_FILE names a copy of a model file.
    #[test]
    fn repack_real_file() {
        let Ok(p) = std::env::var("LEGEND_ARMPACK_FILE") else { return };
        let n = repack_file(Path::new(&p)).unwrap();
        println!("repacked {n} tensors");
    }
}
