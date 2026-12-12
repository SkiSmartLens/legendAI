#!/usr/bin/env python3
"""Read a GGUF model's header (from a file or a web address, without downloading the whole
file) and print what the model picker needs: architecture, parameter count, the size the
weights would have at 16 bits (uncompressed), and optionally the chat template.

Usage:  python scripts/gguf_info.py <file or https URL> [--template] [--json]
(arch_meta: the architecture's layer and head counts, for memory estimates)
"""
import json
import struct
import sys
import urllib.request
from collections import Counter

# ggml type id -> (block size in weights, bytes per block), for the size breakdown.
TYPES = {
    0: ("F32", 1, 4), 1: ("F16", 1, 2), 2: ("Q4_0", 32, 18), 3: ("Q4_1", 32, 20),
    6: ("Q5_0", 32, 22), 7: ("Q5_1", 32, 24), 8: ("Q8_0", 32, 34), 9: ("Q8_1", 32, 36),
    10: ("Q2_K", 256, 84), 11: ("Q3_K", 256, 110), 12: ("Q4_K", 256, 144),
    13: ("Q5_K", 256, 176), 14: ("Q6_K", 256, 210), 15: ("Q8_K", 256, 292),
    16: ("IQ2_XXS", 256, 66), 17: ("IQ2_XS", 256, 74), 18: ("IQ3_XXS", 256, 98),
    19: ("IQ1_S", 256, 50), 20: ("IQ4_NL", 32, 18), 21: ("IQ3_S", 256, 110),
    22: ("IQ2_S", 256, 82), 23: ("IQ4_XS", 256, 136), 24: ("I8", 1, 1), 25: ("I16", 1, 2),
    26: ("I32", 1, 4), 27: ("I64", 1, 8), 28: ("F64", 1, 8), 29: ("IQ1_M", 256, 56),
    30: ("BF16", 1, 2), 34: ("TQ1_0", 256, 54), 35: ("TQ2_0", 256, 66),
    36: ("I2_S", 1, 0.25), 42: ("Q2_0", 64, 18),
}


class Reader:
    """Reads a local file, or a URL in 8 MB ranges, as one stream."""

    def __init__(self, src):
        self.src, self.pos, self.buf, self.buf_start = src, 0, b"", 0
        self.f = None if src.startswith("http") else open(src, "rb")

    def _fill(self, need):
        if self.f:
            self.f.seek(self.pos)
            self.buf, self.buf_start = self.f.read(max(need, 1 << 20)), self.pos
            return
        start, end = self.pos, self.pos + max(need, 8 << 20) - 1
        req = urllib.request.Request(self.src, headers={"Range": f"bytes={start}-{end}",
                                                        "User-Agent": "new-horizon-build"})
        with urllib.request.urlopen(req, timeout=120) as r:
            self.buf, self.buf_start = r.read(), start

    def read(self, n):
        off = self.pos - self.buf_start
        if off < 0 or off + n > len(self.buf):
            self._fill(n)
            off = 0
        out = self.buf[off:off + n]
        self.pos += n
        return out

    def u32(self): return struct.unpack("<I", self.read(4))[0]
    def u64(self): return struct.unpack("<Q", self.read(8))[0]
    def string(self): return self.read(self.u64()).decode("utf-8", "replace")

    def value(self, t):
        scalar = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?",
                  10: "<Q", 11: "<q", 12: "<d"}
        if t in scalar:
            fmt = scalar[t]
            return struct.unpack(fmt, self.read(struct.calcsize(fmt)))[0]
        if t == 8:
            return self.string()
        if t == 9:
            et, n = self.u32(), self.u64()
            if et == 8:  # long string arrays (the vocabulary): skip them, keep the count
                for _ in range(n):
                    self.read(self.u64())
                return f"<{n} strings>"
            if et in scalar:
                size = struct.calcsize(scalar[et])
                if n > 64:
                    self.read(n * size)
                    return f"<{n} values>"
                return [self.value(et) for _ in range(n)]
            return [self.value(et) for _ in range(n)]
        raise ValueError(f"unknown GGUF value type {t}")


def info(src):
    r = Reader(src)
    if r.read(4) != b"GGUF":
        raise SystemExit("not a GGUF file")
    version, n_tensors, n_kv = r.u32(), r.u64(), r.u64()
    meta = {}
    for _ in range(n_kv):
        key = r.string()
        meta[key] = r.value(r.u32())
    params, by_type, groups, kinds = 0, Counter(), Counter(), Counter()
    for _ in range(n_tensors):
        name = r.string()
        dims = [r.u64() for _ in range(r.u32())]
        t = r.u32()
        r.u64()  # offset
        n = 1
        for d in dims:
            n *= d
        params += n
        tname, block, per = TYPES.get(t, (f"type{t}", 1, 0))
        by_type[tname] += n
        # Bytes on disk per kind of tensor (layer number left out), e.g. the per-layer token table.
        kind = ".".join(p for p in name.split(".") if not p.isdigit())
        kinds[f"{kind} ({tname})"] += int(n / block * per)
        groups["embedding/output" if name.startswith(("token_embd", "output.")) else
               "mtp" if ".nextn." in name or name.startswith("mtp") else "blocks"] += n
    arch = meta.get("general.architecture", "?")
    return {
        "source": src,
        "gguf_version": version,
        "architecture": arch,
        "name": meta.get("general.name"),
        "size_label": meta.get("general.size_label"),
        "tensors": n_tensors,
        "params": params,
        "params_by_type": dict(by_type.most_common()),
        "params_by_group": dict(groups),
        "bytes_by_kind": dict(kinds.most_common(12)),
        "context_length": meta.get(f"{arch}.context_length"),
        "uncompressed_16bit_bytes": params * 2,
        "chat_template": meta.get("tokenizer.chat_template"),
        "hadamard": {k: v for k, v in meta.items() if k.startswith("prism.")},
        # The architecture's own numbers (layers, heads, ...), for working out memory use.
        "arch_meta": {k: v for k, v in meta.items() if k.startswith(f"{arch}.")},
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        raise SystemExit(__doc__)
    for src in args:
        d = info(src)
        tmpl = d.pop("chat_template")
        if "--json" in sys.argv:
            print(json.dumps(d))
        else:
            for k, v in d.items():
                print(f"{k}: {v}")
            print(f"=> {d['params'] / 1e9:.2f}B parameters, "
                  f"{d['uncompressed_16bit_bytes'] / 1e9:.1f} GB at 16 bits")
        if "--template" in sys.argv:
            print("---- chat template ----")
            print(tmpl)
            print("---- end ----")


if __name__ == "__main__":
    main()
