"""Rearrange a BitNet I2_S model for Apple Silicon / ARM.

The published ggml-model-i2_s.gguf is packed for x86: each block of 128 weights is 32 bytes,
weight j sits in byte j % 32 at bits (6 - 2 * (j // 32)). The pinned BitNet engine's ARM
(NEON) kernels read blocks of 64 weights in 16 bytes instead (QK_I2_S = 64 in
src/ggml-bitnet-mad.cpp). Fed the x86 file, the Mac engine runs fine but answers with
random words. This rewrites every I2_S weight tensor in place into the ARM layout.

token_embd.weight is left alone: it is read by dequantize_row_i2_s, which always uses the
128 layout. Run it once, on a freshly downloaded file. Usage: python scripts/repack_i2s_arm.py path/to/model.gguf
"""
import struct
import sys
from pathlib import Path

import numpy as np

GGML_TYPE_I2_S = 36


def read_model_layout(path: Path):
    with path.open("rb") as f:
        def u32(): return struct.unpack("<I", f.read(4))[0]
        def u64(): return struct.unpack("<Q", f.read(8))[0]
        def string(): return f.read(u64()).decode("utf-8", "replace")
        sizes = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}

        def value(t):
            if t == 8:
                return string()
            if t == 9:
                et, n = u32(), u64()
                return [value(et) for _ in range(n)]
            raw = f.read(sizes[t])
            return struct.unpack("<" + {1: "B", 2: "H", 4: "I", 8: "Q"}[sizes[t]], raw)[0] if t != 6 else None

        if f.read(4) != b"GGUF":
            sys.exit("Not a GGUF file.")
        version, n_tensors, n_kv = u32(), u64(), u64()
        alignment = 32
        for _ in range(n_kv):
            key, t = string(), u32()
            v = value(t)
            if key == "general.alignment":
                alignment = v
        tensors = []
        for _ in range(n_tensors):
            name = string()
            dims = [u64() for _ in range(u32())]
            ttype, offset = u32(), u64()
            tensors.append((name, dims, ttype, offset))
        start = f.tell()
        start += (alignment - start % alignment) % alignment
    return start, tensors


def repack(block: np.ndarray) -> np.ndarray:
    """x86 128-layout bytes -> ARM 64-layout bytes (same weights, same order)."""
    b = block.reshape(-1, 32)                                   # one row per 128 weights
    vals = np.stack([(b >> (6 - 2 * g)) & 3 for g in range(4)], axis=1)  # (blocks, 4, 32): weight g*32+pos
    vals = vals.reshape(-1, 4, 16)                              # weights k*64 + g*16 + pos
    out = np.zeros((vals.shape[0], 16), dtype=np.uint8)
    for g in range(4):
        out |= (vals[:, g, :] << (6 - 2 * g)).astype(np.uint8)
    return out.reshape(-1)


def main():
    path = Path(sys.argv[1])
    start, tensors = read_model_layout(path)
    data = np.memmap(path, dtype=np.uint8, mode="r+")
    done = 0
    for name, dims, ttype, offset in tensors:
        if ttype != GGML_TYPE_I2_S or name == "token_embd.weight":
            continue
        n = int(np.prod(dims))
        assert n % 128 == 0, f"{name}: {n} weights is not a multiple of 128"
        a = start + offset
        data[a:a + n // 4] = repack(np.array(data[a:a + n // 4]))
        done += 1
    data.flush()
    del data
    print(f"Repacked {done} I2_S tensors for ARM: {path}")


if __name__ == "__main__":
    main()
