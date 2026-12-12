# Model settings (n-sampling, Dec 2026)

Each chat model's recommended settings, taken only from the publishers' own pages (Hugging Face model
cards and config files from the original publisher, and the engines' source). No model was run to pick
them: the owner asked for no model runs. Pages read on 2026-12-11.

Where the settings live in the code:
- `src-tauri/src/sampling.rs`: the table. The engine's defaults (`engine_args`, used for every request that
  sets nothing itself), the API filling in what a caller left out (`fill_request`, by thinking or not), shared
  links (`share_body`), and each model's context (`context_for`).
- `src/sampling.js`: the page's copy of the table (`NHSampling.request(model, think)`), used by main.js
  `effortOptions`, assist.js `nhAsk` and coder.js.
- `src/repeat.js`: the presence penalty and the loop guards (DRY, repeat penalty, the stream watch).
- `browser/extension/chat.js`: the side panel's own copy (it can't load the app's files).

## Sources

| Key | Page |
|---|---|
| BN | https://huggingface.co/microsoft/bitnet-b1.58-2B-4T (card) and its `generation_config.json` |
| BNG | https://huggingface.co/microsoft/bitnet-b1.58-2B-4T-gguf (card) |
| F3 | https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit-GGUF, https://huggingface.co/tiiuae/Falcon3-10B-Instruct-1.58bit (card, `config.json`, `generation_config.json`), https://huggingface.co/tiiuae/Falcon3-10B-Instruct |
| B2 | https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf (PrismML card) |
| Q35 | https://huggingface.co/Qwen/Qwen3.5-9B (card and `config.json`) |
| B25 | https://huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-GGUF (PrismML card) |
| Q38 | https://huggingface.co/Qwen/Qwen3.8-27B (card and `config.json`) |
| U38 | https://huggingface.co/unsloth/Qwen3.8-27B-GGUF (Unsloth card) |
| B2S | https://huggingface.co/prism-ml/Ternary-Bonsai-2-2B-gguf (PrismML card) |
| B4 | https://huggingface.co/prism-ml/Ternary-Bonsai-2-4B-gguf (PrismML card) |
| UQ4 | https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF (Unsloth card and guide), https://huggingface.co/Qwen/Qwen4-35B-A3B (`config.json`), llama.cpp v1.1.1 `models/templates/Qwen4-35B-A3B.jinja` |
| HQ4 | https://huggingface.co/synthetic0x/Qwen4-35B-A3B-Heretic-GGUF (publisher card at rev 92d5a6c6: sampling, quality table per size, V2 adapter usage and its own test results) |
| LC | llama.cpp tag v1.1.1 (our gguf-server): `common/arg.cpp`, `common/common.cpp`, `tools/server/server-schema.cpp` |
| BE | microsoft/BitNet 01eb415's llama.cpp (Eddie-Wang1120/llama.cpp 1f86f058, our bitnet-server): `common/arg.cpp`, `common/common.h`, `examples/server/server.cpp` |

## Sampling

| Model (id) | Mode | temperature | top_p | top_k | min_p | presence | repetition | Source |
|---|---|---|---|---|---|---|---|---|
| New Horizon (legend), BitNet b1.58 2B4T | (no thinking) | 0.6 | 0.9 | not given | not given | not given | not given | BN generation_config.json (`do_sample`, 0.6, 0.9) |
| New Horizon Plus (plus), Falcon3 10B 1.58-bit | (no thinking) | not given | not given | not given | not given | not given | not given | F3: generation_config.json holds only token ids; the cards give no sampling |
| New Horizon Mini (mini) and Lite (lite), Ternary Bonsai 2 2B and 4B (0.5.7) | thinking (default) | 1.0 | 0.95 | 20 | 0 | 1.0 | 1.0 | B2S, B4 (the same numbers as Pro) |
| | not thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | B2S, B4 |
| New Horizon Pro (pro), Ternary Bonsai 2 9B | thinking (default) | 1.0 | 0.95 | 20 | 0 | 1.0 | 1.0 | B2 |
| | not thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | B2 |
| New Horizon Ultra (ultra), Ternary Bonsai 2.5 27B | thinking (default) | 1.0 | 0.95 | 20 | 0 | 0 | 1.0 | B25, Q38 |
| | not thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | B25, Q38 |
| New Horizon Titan (titan), Qwen3.8-27B UD-Q4_K_M | thinking (default) | 1.0 | 0.95 | 20 | 0 | 0 | 1.0 | Q38, U38 |
| | not thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | Q38, U38 |
| New Horizon Coder (coder), Ternary Bonsai 2.5 27B | thinking | 1.0 | 0.95 | 20 | 0 | 0 | 1.0 | B25, Q38: no separate coding setting; B25's coding scores were measured with this one |
| | not thinking | 0.7 | 0.8 | 20 | 0 | **0 (app)** | 1.0 | B25/Q38 say presence 1.5; the app keeps 0 for code (see below) |
| New Horizon Qwen 4 3-bit and 4-bit (qwen4-iq3, qwen4-iq4), Qwen4-35B-A3B (0.6.1) | thinking (default) | 1.0 | 0.95 | 20 | 0 | 0 | 1.0 | UQ4 |
| | not thinking | 0.7 | 0.8 | 20 | 0 | 1.5 | 1.0 | UQ4 |
| New Horizon Qwen 4 2-bit (qwen4), UD-IQ2_XXS | thinking (default) | 1.0 | 0.95 | 20 | **0.01** | **1.5** | 1.0 | UQ4: for the 1- and 2-bit files, min_p 0.01 and presence 1.5 against loops |
| | not thinking | 0.7 | 0.8 | 20 | **0.01** | 1.5 | 1.0 | UQ4 |
| New Horizon Qwen 4 1-bit (qwen4-iq1), UD-IQ1_M (0.7.0) | both | as the 2-bit size | | | **0.01** | **1.5** | 1.0 | UQ4 (same advice for 1- and 2-bit files) |
| New Horizon Qwen 4 Uncensored (qwen4-heretic), Qwen4-35B-A3B-Heretic IQ2_M + V2 adapter (0.7.0) | thinking or not | 0.7 | 0.85 | 20 | 0.05 | 0 | 1.0 | HQ4: the publisher's card gives these for both modes and no penalties |
| Faster answers draft, Ternary Bonsai 2 2B | (draft only) | n/a | | | | | | B2S. A draft only proposes words; the answer uses the big model's sampling. B2S itself recommends plain decoding for the 2B and says nothing about using it as a draft. |
| Picture readers (mmproj for Mini, Lite, Pro, Ultra, Titan) | | n/a | | | | | | Projectors, not chat models: the answer uses the model's sampling. B2 recommends the Q8_0 projector over BF16 (BF16 "can crash llama-server when several image requests run at once"); the app uses Q8_0 for Pro/Ultra and runs `--parallel 1` |

Other card notes the app follows:
- Greedy decoding (temperature 0) with thinking on can get stuck (B2, B2S). The app never sends 0 when thinking.
- llama.cpp's own min_p default is 0.05, so pass 0 (B25). The app sends `min_p: 0` and starts the engine with `--min-p 0`.
- The presence penalty works over the last 64 tokens, llama.cpp's default window (B2). The app doesn't change `--repeat-last-n` on llama.cpp, so it stays 64.
- Presence penalty 0 to 2 reduces endless repetition, but higher values "may occasionally result in language mixing and a slight decrease in model performance" (Q38, Q35, U38). This is the publishers' only warning about a penalty; it is why Coder keeps presence 0 (code reuses the same names and brackets within 64 tokens all the time) and why JSON answers (Study) and copying (Canvas) send 0.
- Repetition penalty 1.0 (off) on every Qwen-family card. The llama.cpp models get no classic repeat penalty; the app's loop guard there is DRY (`--dry-multiplier 0.8 --dry-allowed-length 12`, not a card setting; kept as it was). The BitNet models keep repeat penalty 1.1 over 64 tokens (no card setting given, BitNet's engine has no DRY; kept).

## Thinking, chat template, stop tokens

| Model | Thinking | Template quirks | Stop | Source |
|---|---|---|---|---|
| legend | none | LLaMA 3 tokenizer, `apply_chat_template`; the card's example has a system message, but the app found its GGUF template in the BitNet engine ignores them (CLAUDE.md), so notes ride on the question | EOS 128001 and 128009 (`<|eot_id|>`); the app also stops at `User:` | BN, BNG |
| plus | none | Falcon3 chat template; system message in TII's example | EOS 11; the app stops at `<|user|>` (now also in the extension) | F3 |
| mini, lite, pro | on by default; `chat_template_kwargs.enable_thinking: false` per request; no `/think` `/nothink` soft switch | History should hold only final answers, not earlier thinking (Q35); the app sends only answers | template's own | B2, Q35 |
| ultra, coder | on by default; `reasoning_effort` xhigh (default) or medium; **`low` not supported** (acts close to xhigh) | Qwen3.8 keeps earlier thinking by default (`preserve_thinking`); the app sends only answers (saves context; left as is) | template's own | B25, Q38 |
| titan | as ultra, but `low` exists (low, medium, xhigh) | as ultra | template's own | Q38, U38 |
| qwen4-iq1, qwen4, qwen4-iq3, qwen4-iq4, qwen4-heretic | on by default; `reasoning_effort` off, low, high (default), xhigh; no medium. The template throws when `enable_thinking: false` comes with any depth but off (and `true` with off), so the app sends a depth only while thinking: High = low, Extra high = high, Max = xhigh | `preserve_thinking` on by default; the app sends only answers | template's own | UQ4 |

## Context and answer length

| Model | Model's own window | Cards' examples | App before | App now | RAM tier (picker) | Source |
|---|---|---|---|---|---|---|
| legend | 4,096 | | 4,096 | 4,096 | 4 GB+, about 1.5 GB | BN ("Maximum sequence length of 4096 tokens") |
| plus | 32,768 (`max_position_embeddings`) | | 4,096 | 4,096 (kept) | 8 GB+, about 4.7 GB | F3 config.json |
| mini | 262,144 | `-c 32768` | (new) | 16,384; **32,768 on 12 GB+** | 4 GB+, about 1.4 GB (estimate) | B2S |
| lite | 262,144 | `-c 32768` | (new) | 16,384; **32,768 on 12 GB+** | 4 GB+, about 2.3 GB (estimate) | B4 |
| pro | 262,144 | `-c 32768` | 16,384 | 16,384; **32,768 on 16 GB+** | 8 GB+, about 3.6 GB | B2, Q35 |
| ultra, coder | 262,144 | `-c 32768`, `-n 16384` | 16,384 | 16,384; **32,768 on 24 GB+** | 16 GB+, about 8.7 GB | B25, Q38 |
| titan | 262,144 | none | 32,768 | 32,768 | 32 GB+, about 18.5 GB | Q38, U38 |
| qwen4 / qwen4-iq3 / qwen4-iq4 | 1,048,576 (`max_position_embeddings`) | | new in 0.6.1 | 8,192 / 16,384 / 32,768 | 20 (was 16) / 24 / 32 GB+, about 13.0 / 18.4 / 21.9 GB | UQ4 config.json; shorter on smaller computers, where the model barely fits |
| qwen4-iq1, qwen4-heretic | as qwen4 | | new in 0.7.0 | 8,192 | 16 GB+, about 11.9 / 13.6 GB | UQ4, HQ4 |

Why the context depends on memory: the picker's memory number (`uses_gb`) was worked out for the catalog
context, so a computer at a model's minimum gets exactly that. With 8 GB more than the minimum there is room
for the 32K the PrismML cards use. The cost is small because only every 4th layer of these models keeps a
conversation memory (Q35 config: 8 of 32 layers; Q38 config: 16 of 64; 4 KV heads of 256 each):
- Pro, 8-bit: 8 x 4 x 256 x 2 = 16,384 numbers a token x 34/32 bytes = 17.4 KB a token; 16K more tokens = 0.29 GB.
- Ultra/Coder, 4-bit: 32,768 numbers x 18/32 bytes = 18.4 KB a token; 16K more = 0.30 GB (1.1 GB if the engine
  had to fall back to 16-bit memory, still well inside 24 GB).

Plus stays at 4,096: Falcon3 keeps 160 KB a token at 16 bits (40 layers x 4 KV heads x 256 x 2 x 2 bytes), so 8K
would add 0.67 GB and pass 60% of an 8 GB computer, and the BitNet engine's long prompts crashed before.

Answer length (max_tokens): Pro's card asks for at least 8,192 output tokens with thinking on; the app's
High is 8,192, Extra high 10,240, Max 12,288 (kept). B25's examples use `-n 16384`; Q38 suggests up to 131,072
for the final answer, which a local CPU can't use; kept. `fitMaxTokens` always keeps the answer room within
what the context has left.

Long chats: the chat drops its oldest turns down to two thirds of the room when it gets too long
(`fitContext`, with a toast once per chat); Coder shortens old tool results (`coderCompact`); the extension
builds the newest messages that fit `info.context`; shared links now keep only the latest messages that fit
(`share_body`), where before six 2,000-character messages could overflow a 4K model.

## Not confirmed from a primary source (left as is)

- Plus (Falcon3 10B 1.58-bit): no published sampling. The effort temperatures (Low 0.4, others 0.6) and the
  engine defaults (llama.cpp's 0.8 / top_k 40 / top_p 0.95 / min_p 0.05 for requests that set nothing) stay.
- New Horizon (BitNet): top_k and min_p are not in its generation_config.json (the engine's 40 and 0.05 stay).
  The repeat penalty 1.1 is the app's loop guard, not a card setting.
- The feature temperatures for short non-thinking jobs (Study and note-taking 0.3, Canvas 0.2 for code /
  0.6 for text, Coder's summary 0.3): the cards give 0.7 for non-thinking chat but nothing for structured or
  copying jobs. They keep their own temperature and now get the card's top_p/top_k/min_p.
- Coder's presence penalty when not thinking: cards say 1.5 (general), the app keeps 0 for code (see above).
- DRY settings: not on any card; kept (loop protection).
- Bonsai 2.5's `-n 16384` example and Qwen3.8's very long output limits: the app's Max stays 12,288.
- The 2B draft's own context and memory on top of Ultra's (Faster answers is optional; not counted in the
  picker's number before or now).
