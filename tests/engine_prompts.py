"""Ask a running BitNet engine a series of questions the way the app does, with
prompts of many different lengths (some prompt lengths crashed the Mac engine).

Usage: python tests/engine_prompts.py <port> <engine pid>
Exits non-zero if the engine dies, gives an empty answer, or answers the capital question
wrongly most of the time (a model in the wrong weight layout answers with random words)."""
import json
import os
import sys
import urllib.request

PORT, PID = int(sys.argv[1]), int(sys.argv[2])
SYSTEM = ("You are New Horizon, a helpful assistant running fully offline on the user's computer. "
          "Answer clearly and concisely. If you are not sure, say so.")


def alive():
    try:
        os.kill(PID, 0)
        return True
    except OSError:
        return False


def ask(messages, max_tokens=24):
    body = json.dumps({"model": "legend", "messages": messages, "stream": True,
                       "temperature": 0.6, "max_tokens": max_tokens,
                       "stop": ["User:", "<|eot_id|>"]}).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat/completions", data=body,
                                 headers={"Content-Type": "application/json",
                                          "Origin": "tauri://localhost"})
    text, tokens = "", None
    with urllib.request.urlopen(req, timeout=300) as r:
        for line in r:
            line = line.decode().strip()
            if not line.startswith("data:") or line == "data: [DONE]":
                continue
            d = json.loads(line[5:])
            delta = d["choices"][0].get("delta", {})
            text += delta.get("content") or ""
            if d.get("usage"):
                tokens = d["usage"].get("prompt_tokens")
    return text, tokens


failed = False
paris = 0
fillers = ["Please", "tell", "me", "the", "answer", "to", "this", "short", "question", "now",
           "if", "you", "can", "thank", "you", "kindly"]
for k in range(17):
    q = "What is the capital of France? " + " ".join(fillers[:k])
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": q.strip()}]
    try:
        text, tokens = ask(msgs)
    except Exception as e:  # noqa: BLE001
        text, tokens = f"<request failed: {e}>", None
    ok = alive() and text.strip() and not text.startswith("<request failed")
    paris += "paris" in text.lower()
    print(f"[{'ok' if ok else 'FAIL'}] {k:2d} extra words, prompt tokens {tokens}: {text.strip()[:80]!r}",
          flush=True)
    if not ok:
        failed = True
        if not alive():
            print("ENGINE DIED", flush=True)
            break

# A longer chat, like a few turns of conversation
if alive():
    msgs = [{"role": "system", "content": SYSTEM}]
    for q in ["Hi! Who are you?", "Name three fruits.", "Which of those is red?",
              "Write two sentences about the ocean."]:
        msgs.append({"role": "user", "content": q})
        try:
            text, tokens = ask(msgs, 60)
        except Exception as e:  # noqa: BLE001
            text, tokens = f"<request failed: {e}>", None
        ok = alive() and text.strip() and not text.startswith("<request failed")
        print(f"[{'ok' if ok else 'FAIL'}] chat turn, prompt tokens {tokens}: {text.strip()[:80]!r}", flush=True)
        if not ok:
            failed = True
            break
        msgs.append({"role": "assistant", "content": text})

print(f"Paris in {paris} of 17 capital answers", flush=True)
if paris < 12:
    print("FAIL: the model is not answering sensibly", flush=True)
    failed = True
sys.exit(1 if failed else 0)
