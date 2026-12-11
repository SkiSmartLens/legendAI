#!/usr/bin/env python3
"""Build the AI engines and place them where Tauri expects its sidecars:

    src-tauri/binaries/bitnet-server-<rust-target-triple>[.exe]   (microsoft/BitNet)
    src-tauri/binaries/gguf-server-<rust-target-triple>[.exe]     (llama.cpp)
    src-tauri/binaries/gguf-server-{avx,x64}-<triple>[.exe]       (llama.cpp for older PC processors)
    src-tauri/binaries/sd-cli-<rust-target-triple>[.exe]          (stable-diffusion.cpp, pictures;
                                                                   only with --engine image)

Runs on Windows (Visual Studio 2022 with the ClangCL toolset), macOS (Xcode
command line tools) and Linux (clang, cmake). Needs Python 3.9+, git, cmake.

Usage:  python scripts/build_engine.py [--engine bitnet|standard|image|all] [--src PATH_TO_EXISTING_BITNET_CHECKOUT]
        ("all" = bitnet + standard, as before; the picture engine is its own step in CI)
"""
import argparse
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

BITNET_REPO = "https://github.com/microsoft/BitNet.git"
# Pinned to the March 2026 release: later commits (July 2026+) switched the llama.cpp
# submodule and give garbled answers with the published 2B4T GGUF file.
BITNET_COMMIT = "01eb415772c342d9f20dc42772f1583ae1e5b102"  # tested 2026-12-10

ROOT = Path(__file__).resolve().parent.parent
BIN_DIR = ROOT / "src-tauri" / "binaries"


def run(cmd, cwd=None):
    print("+", " ".join(str(c) for c in cmd), flush=True)
    subprocess.run([str(c) for c in cmd], cwd=cwd, check=True)


def rust_target_triple():
    out = subprocess.run(["rustc", "-vV"], capture_output=True, text=True, check=True).stdout
    for line in out.splitlines():
        if line.startswith("host:"):
            return line.split(":", 1)[1].strip()
    sys.exit("Could not read the Rust target triple from `rustc -vV`.")


def arch():
    m = platform.machine().lower()
    return "arm64" if m in ("arm64", "aarch64") else "x86_64"


def checkout(dest: Path):
    if not dest.exists():
        run(["git", "clone", "--recursive", BITNET_REPO, dest])
    run(["git", "fetch", "--quiet", "origin", BITNET_COMMIT], cwd=dest)
    run(["git", "checkout", "--force", BITNET_COMMIT], cwd=dest)
    run(["git", "submodule", "sync", "--recursive"], cwd=dest)
    run(["git", "submodule", "update", "--init", "--recursive", "--force"], cwd=dest)


def patch_sources(src: Path):
    """Small fix so the pinned BitNet release compiles with current clang
    (a missing `const` that newer compilers reject)."""
    f = src / "src" / "ggml-bitnet-mad.cpp"
    text = f.read_text(encoding="utf-8")
    fixed = text.replace("        int8_t * y_col = y + col * by;", "        const int8_t * y_col = y + col * by;")
    if fixed != text:
        f.write_text(fixed, encoding="utf-8")
        print("Patched ggml-bitnet-mad.cpp (const fix)")

    # Newer Microsoft C++ libraries no longer pull in <chrono> indirectly, so files that
    # use std::chrono must include it themselves.
    llama = src / "3rdparty" / "llama.cpp"
    for folder in ("common", "src", "examples", "tools"):
        for cpp in (llama / folder).rglob("*.cpp") if (llama / folder).exists() else []:
            code = cpp.read_text(encoding="utf-8", errors="surrogateescape")
            if "std::chrono" in code and "#include <chrono>" not in code:
                cpp.write_text("#include <chrono>\n" + code, encoding="utf-8", errors="surrogateescape")
                print(f"Patched {cpp.relative_to(src)} (#include <chrono>)")

    # The I2_S matrix multiply keeps a scratch buffer on the stack whose size grows with
    # the prompt length (rows per thread x tokens x 4 bytes). Longer prompts overflow the
    # stack and the engine crashes (8 MB on Linux, 1 MB on Windows, 512 KB for macOS
    # worker threads). Keep those buffers on the heap instead.
    ggml_c = llama / "ggml" / "src" / "ggml.c"
    code = ggml_c.read_text(encoding="utf-8")
    big = "                float tmp[(src0_end - src0_start)*(ne11 - ne11 % 4)];\n"
    big_end = ("                    memcpy((float *)((char *) dst->data + (col * nb1)) + src0_start, tmp + col * (src0_end - src0_start), (src0_end - src0_start) * sizeof(float));\n"
               "                }\n")
    small = "                float tmp[src0_end - src0_start];\n"
    small_end = "                memcpy((float *)((char *) dst->data + (iter * nb1)) + src0_start, tmp, (src0_end - src0_start) * sizeof(float));\n"
    if big in code:
        assert code.count(big) == 1 and code.count(big_end) == 1 and code.count(small) == 1 and code.count(small_end) == 1
        code = code.replace(big, "                float * tmp = (float *) malloc(sizeof(float) * (src0_end - src0_start) * (ne11 - ne11 % 4));\n"
                                 "                GGML_ASSERT(tmp != NULL);\n")
        code = code.replace(big_end, big_end + "                free(tmp);\n")
        code = code.replace(small, "                float * tmp = (float *) malloc(sizeof(float) * (src0_end - src0_start));\n"
                                   "                GGML_ASSERT(tmp != NULL);\n")
        code = code.replace(small_end, small_end + "                free(tmp);\n")
        ggml_c.write_text(code, encoding="utf-8")
        print("Patched ggml.c (I2_S scratch buffers on the heap: no crash on long prompts)")

    # Apple Silicon: the I2_S batch multiply works on 8 prompt tokens at a time, but its
    # 8-wide kernel needs a multiple of PARALLEL_SIZE (8). A leftover group of 4 tokens
    # falls back to a one-at-a-time kernel that treats them as weight rows: it reads past
    # the end of the weights and leaves part of the result unwritten. Depending on the
    # prompt length this gave garbage or crashed the engine (signal 11). With
    # PARALLEL_SIZE 4 every group (8 or 4 tokens) uses the right kernel.
    cfg = src / "include" / "gemm-config.h"
    text = cfg.read_text(encoding="utf-8")
    arm_old = ("#if defined(__ARM_FEATURE_DOTPROD)\n#if defined(ACT_PARALLEL)\n"
               "    #define ROW_BLOCK_SIZE 8\n    #define COL_BLOCK_SIZE 256\n    #define PARALLEL_SIZE 8\n")
    if arm_old in text:
        cfg.write_text(text.replace(arm_old, arm_old.replace("PARALLEL_SIZE 8", "PARALLEL_SIZE 4")), encoding="utf-8")
        print("Patched gemm-config.h (Apple Silicon: no crash on some prompt lengths)")


def codegen(src: Path):
    """Generate the kernel header bitnet.cpp compiles against (same settings
    the official setup_env.py uses for BitNet-b1.58-2B-4T)."""
    run([sys.executable, "-m", "pip", "install", "--quiet", "numpy"])
    if arch() == "arm64":
        run([sys.executable, "utils/codegen_tl1.py", "--model", "bitnet_b1_58-3B",
             "--BM", "160,320,320", "--BK", "64,128,64", "--bm", "32,64,32"], cwd=src)
    else:
        run([sys.executable, "utils/codegen_tl2.py", "--model", "bitnet_b1_58-3B",
             "--BM", "160,320,320", "--BK", "96,96,96", "--bm", "32,32,32"], cwd=src)


def build(src: Path) -> Path:
    system = platform.system()
    build_dir = src / "build"
    flags = [
        "-DCMAKE_BUILD_TYPE=Release",
        "-DLLAMA_BUILD_TOOLS=ON", "-DLLAMA_BUILD_EXAMPLES=ON",
        "-DLLAMA_BUILD_COMMON=ON", "-DLLAMA_BUILD_SERVER=ON",
        "-DLLAMA_BUILD_TESTS=OFF",
        "-DLLAMA_CURL=OFF",           # no libcurl dependency on users' machines
        "-DBUILD_SHARED_LIBS=OFF",    # one self-contained executable
        "-DGGML_NATIVE=OFF",          # don't tune for the build machine's CPU
    ]
    flags.append("-DBITNET_ARM_TL1=OFF" if arch() == "arm64" else "-DBITNET_X86_TL2=OFF")
    if system == "Windows":
        flags += ["-T", "ClangCL"]
    else:
        flags += ["-DCMAKE_C_COMPILER=clang", "-DCMAKE_CXX_COMPILER=clang++"]
    if system == "Darwin":
        # No Accelerate (BLAS) backend: it takes big prompts (32+ tokens, e.g. any question with
        # the app's system message) and dequantizes I2_S weights row by row, which reads past
        # the end of the weights and crashes the engine (signal 11 in dequantize_row_i2_s).
        flags += ["-DGGML_METAL=OFF", "-DGGML_BLAS=OFF", "-DCMAKE_OSX_DEPLOYMENT_TARGET=11.0"]

    # The BitNet kernels only compile their fast paths when the compiler is told
    # the CPU features up front (__AVX2__ / __ARM_FEATURE_DOTPROD). Without this the
    # model loads but answers with nonsense. Target: AVX2 PCs (~2013+), Apple Silicon.
    if arch() == "x86_64":
        cpu = "/arch:AVX2 -mfma -mf16c" if system == "Windows" else "-mavx2 -mfma -mf16c"
    elif system == "Darwin":
        cpu = "-mcpu=apple-m1"
    else:
        cpu = "-march=armv8.2-a+dotprod"
    if system == "Windows":
        # Setting CMAKE_*_FLAGS replaces MSVC's defaults, so keep them (/EHsc = C++ exceptions).
        c_flags, cxx_flags = f"/DWIN32 /D_WINDOWS {cpu}", f"/DWIN32 /D_WINDOWS /EHsc /GR {cpu}"
    else:
        c_flags = cxx_flags = cpu
    flags += [f"-DCMAKE_C_FLAGS={c_flags}", f"-DCMAKE_CXX_FLAGS={cxx_flags}"]
    flags.append("-DLLAMA_OPENSSL=OFF")       # the engine only serves localhost: no HTTPS needed

    run(["cmake", "-S", src, "-B", build_dir, *flags])
    jobs = str(os.cpu_count() or 2)
    run(["cmake", "--build", build_dir, "--config", "Release", "--target", "llama-server", "-j", jobs])

    exe = "llama-server.exe" if system == "Windows" else "llama-server"
    for candidate in (build_dir / "bin" / "Release" / exe, build_dir / "bin" / exe):
        if candidate.exists():
            return candidate
    sys.exit("Build finished but llama-server was not found.")


LLAMACPP_REPO = "https://github.com/ggml-org/llama.cpp.git"
LLAMACPP_TAG = "v1.1.1"  # tested 2026-12-10 with Gemma 4


# x86-64 PCs also get two builds for older processors (src-tauri/src/cpu.rs picks one at runtime):
# "avx" for 2011-2013 processors with AVX but not AVX2, and "x64" for any 64-bit PC. Each sets every
# instruction option explicitly, because with GGML_NATIVE=OFF ggml turns AVX/AVX2/FMA/F16C/BMI2 on.
X86_LEVELS = {
    "full": {"AVX": "ON", "AVX2": "ON", "FMA": "ON", "F16C": "ON", "BMI2": "ON"},
    "avx": {"AVX": "ON", "AVX2": "OFF", "FMA": "OFF", "F16C": "OFF", "BMI2": "OFF"},
    "x64": {"AVX": "OFF", "AVX2": "OFF", "FMA": "OFF", "F16C": "OFF", "BMI2": "OFF", "SSE42": "OFF"},
}
X86_ALWAYS_OFF = ["AVX_VNNI", "AVX512", "AVX512_VBMI", "AVX512_VNNI", "AVX512_BF16", "AMX_TILE", "AMX_INT8", "AMX_BF16"]


def build_standard(src: Path, level: str = "full") -> Path:
    """Upstream llama.cpp server, used for regular GGUF models such as Gemma 4."""
    if not src.exists():
        run(["git", "clone", "--depth", "1", "--branch", LLAMACPP_TAG, LLAMACPP_REPO, src])
    system = platform.system()
    build_dir = src / ("build" if level == "full" else f"build-{level}")
    flags = [
        "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DLLAMA_CURL=OFF",
        "-DLLAMA_OPENSSL=OFF", "-DLLAMA_BUILD_TESTS=OFF", "-DLLAMA_BUILD_EXAMPLES=OFF",
        "-DLLAMA_BUILD_SERVER=ON", "-DGGML_NATIVE=OFF",
    ]
    if arch() == "x86_64":
        # "full": AVX2 baseline, same as the BitNet engine (~2013+ PCs). Older processors: see X86_LEVELS.
        flags += [f"-DGGML_{k}={v}" for k, v in X86_LEVELS[level].items()]
        flags += [f"-DGGML_{k}=OFF" for k in X86_ALWAYS_OFF]
    if system == "Darwin":
        # Apple Silicon GPU: much faster for 12B models.
        flags += ["-DGGML_METAL=ON", "-DGGML_METAL_EMBED_LIBRARY=ON", "-DCMAKE_OSX_DEPLOYMENT_TARGET=11.0"]
    run(["cmake", "-S", src, "-B", build_dir, *flags])
    run(["cmake", "--build", build_dir, "--config", "Release", "--target", "llama-server", "-j", str(os.cpu_count() or 2)])
    exe = "llama-server.exe" if system == "Windows" else "llama-server"
    for candidate in (build_dir / "bin" / "Release" / exe, build_dir / "bin" / exe):
        if candidate.exists():
            return candidate
    sys.exit("Build finished but the standard llama-server was not found.")


SDCPP_REPO = "https://github.com/leejet/stable-diffusion.cpp.git"
# Pinned release tag (2026-12-10). Needs Z-Image support (added 2025-12-01) and the --mmap /
# --max-ram weight residency used by imagegen.rs. Only the ggml submodule is fetched.
SDCPP_TAG = "master-1218-1f84309"
SDCPP_COMMIT = "1f843098c1f25f432846aa7e4fc11011b53ff51c"


def build_image(src: Path) -> Path:
    """stable-diffusion.cpp's command-line tool (sd-cli), used for making pictures with
    New Horizon Imagine. CPU on Windows/Linux (AVX2 baseline), Metal on Apple Silicon."""
    if not src.exists():
        run(["git", "clone", "--depth", "1", "--branch", SDCPP_TAG, SDCPP_REPO, src])
    head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=src, capture_output=True, text=True, check=True).stdout.strip()
    if head != SDCPP_COMMIT:
        sys.exit(f"stable-diffusion.cpp checkout is at {head}, expected {SDCPP_COMMIT} ({SDCPP_TAG}).")
    # Only ggml is needed: the web UI, WebP/WebM and CUDA (cutlass) submodules stay out.
    run(["git", "submodule", "update", "--init", "--depth", "1", "ggml"], cwd=src)
    system = platform.system()
    build_dir = src / "build"
    flags = [
        "-DCMAKE_BUILD_TYPE=Release", "-DSD_BUILD_SHARED_LIBS=OFF", "-DBUILD_SHARED_LIBS=OFF",
        "-DSD_BUILD_EXAMPLES=ON",            # sd-cli lives in examples/
        "-DSD_SERVER_BUILD_FRONTEND=OFF",    # no web UI (needs pnpm); we only build sd-cli
        "-DSD_OPENSSL=OFF",                  # no model downloads from the tool itself
        "-DSD_WEBP=OFF", "-DSD_WEBM=OFF",    # PNG output is all the app needs
        "-DGGML_NATIVE=OFF",                 # don't tune for the build machine's CPU
    ]
    if arch() == "x86_64":
        # AVX2 baseline, same as the other engines (~2013+ PCs).
        flags += ["-DGGML_AVX=ON", "-DGGML_AVX2=ON", "-DGGML_FMA=ON", "-DGGML_F16C=ON", "-DGGML_BMI2=ON"]
    if system == "Darwin":
        # Apple Silicon GPU: many times faster than the CPU for pictures.
        flags += ["-DSD_METAL=ON", "-DGGML_METAL_EMBED_LIBRARY=ON", "-DCMAKE_OSX_DEPLOYMENT_TARGET=11.0"]
    run(["cmake", "-S", src, "-B", build_dir, *flags])
    run(["cmake", "--build", build_dir, "--config", "Release", "--target", "sd-cli", "-j", str(os.cpu_count() or 2)])
    exe = "sd-cli.exe" if system == "Windows" else "sd-cli"
    for candidate in (build_dir / "bin" / "Release" / exe, build_dir / "bin" / exe):
        if candidate.exists():
            return candidate
    sys.exit("Build finished but sd-cli was not found.")


def install(built: Path, name: str):
    BIN_DIR.mkdir(parents=True, exist_ok=True)
    suffix = ".exe" if platform.system() == "Windows" else ""
    target = BIN_DIR / f"{name}-{rust_target_triple()}{suffix}"
    shutil.copy2(built, target)
    print(f"Engine ready: {target}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=["bitnet", "standard", "image", "all"], default="all")
    parser.add_argument("--src", type=Path, default=ROOT / ".engine" / "BitNet",
                        help="where to clone microsoft/BitNet (or an existing checkout)")
    parser.add_argument("--llamacpp-src", type=Path, default=ROOT / ".engine" / "llama.cpp")
    parser.add_argument("--sdcpp-src", type=Path, default=ROOT / ".engine" / "stable-diffusion.cpp")
    parser.add_argument("--skip-checkout", action="store_true")
    args = parser.parse_args()

    if args.engine in ("bitnet", "all"):
        src = args.src.resolve()
        if not args.skip_checkout:
            src.parent.mkdir(parents=True, exist_ok=True)
            checkout(src)
        patch_sources(src)
        codegen(src)
        install(build(src), "bitnet-server")
        shutil.copy2(src / "LICENSE", BIN_DIR / "BITNET-LICENSE.txt")

    if args.engine in ("standard", "all"):
        src = args.llamacpp_src.resolve()
        src.parent.mkdir(parents=True, exist_ok=True)
        install(build_standard(src), "gguf-server")
        if arch() == "x86_64" and platform.system() in ("Windows", "Linux"):
            install(build_standard(src, "avx"), "gguf-server-avx")
            install(build_standard(src, "x64"), "gguf-server-x64")
        shutil.copy2(src / "LICENSE", BIN_DIR / "LLAMACPP-LICENSE.txt")

    if args.engine == "image":
        src = args.sdcpp_src.resolve()
        src.parent.mkdir(parents=True, exist_ok=True)
        install(build_image(src), "sd-cli")
        shutil.copy2(src / "LICENSE", BIN_DIR / "SDCPP-LICENSE.txt")


if __name__ == "__main__":
    main()
