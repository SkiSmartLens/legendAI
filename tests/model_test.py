"""Ask a running llama.cpp engine (started the way the app starts it) a set of questions with
known answers, and report what it got right, its speed and the most memory it used.

Usage: python tests/model_test.py <port> <engine pid> <alias> [--think] [--tools] [--json out.json]
  --think  also ask two questions with thinking switched on (slow on a CPU)
  --tools  also check that it calls a tool when it should (the app's Tools and Workspace modes)
Exits non-zero if the engine dies, or if it gets fewer than 70% of the plain questions right.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

PORT, PID, ALIAS = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
THINK, TOOLS = "--think" in sys.argv, "--tools" in sys.argv
OUT = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
SYSTEM = ("You are New Horizon, a helpful assistant running fully offline on the user's computer. "
          "Answer clearly and concisely. If you are not sure, say so.")

peak = {"rss": 0}


def rss_bytes():
    try:
        out = subprocess.run(["ps", "-o", "rss=", "-p", str(PID)], capture_output=True, text=True).stdout
        return int(out.strip() or 0) * 1024
    except Exception:  # noqa: BLE001
        return 0


def watch_memory():
    while True:
        peak["rss"] = max(peak["rss"], rss_bytes())
        time.sleep(0.5)


def alive():
    try:
        os.kill(PID, 0)
        return True
    except OSError:
        return False


def chat(messages, think=False, max_tokens=600, tools=None):
    body = {"model": ALIAS, "messages": messages, "max_tokens": max_tokens, "stream": False,
            "chat_template_kwargs": {"enable_thinking": think}}
    if think:
        body.update(temperature=1.0, top_p=0.95, top_k=20, min_p=0)
    else:
        body.update(temperature=0.7, top_p=0.8, top_k=20, min_p=0)
    if tools:
        body["tools"] = tools
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat/completions",
                                 data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=3600) as r:
        d = json.load(r)
    msg = d["choices"][0]["message"]
    t = d.get("timings", {})
    return {
        "text": (msg.get("content") or "").strip(),
        "reasoning": (msg.get("reasoning_content") or "").strip(),
        "tool_calls": msg.get("tool_calls") or [],
        "finish": d["choices"][0].get("finish_reason"),
        "tokens": d.get("usage", {}).get("completion_tokens"),
        "prompt_tokens": d.get("usage", {}).get("prompt_tokens"),
        "tok_s": t.get("predicted_per_second"),
        "prompt_tok_s": t.get("prompt_per_second"),
        "seconds": round(time.time() - t0, 1),
    }


def has(*patterns):
    return lambda s: all(re.search(p, s, re.I | re.S) for p in patterns)


def run_code_check(text):
    """The answer should hold a working is_prime(n)."""
    m = re.search(r"```(?:python)?\n(.*?)```", text, re.S)
    code = m.group(1) if m else text
    test = (code + "\nassert [n for n in range(-3, 30) if is_prime(n)] == "
            "[2,3,5,7,11,13,17,19,23,29]\nassert is_prime(7919) and not is_prime(7917)\nprint('ok')\n")
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False) as f:
        f.write(test)
    try:
        r = subprocess.run([sys.executable, "-I", f.name], capture_output=True, text=True, timeout=20)
        return r.stdout.strip().endswith("ok")
    except Exception:  # noqa: BLE001
        return False
    finally:
        os.unlink(f.name)


# (label, question, check). Short answers so a slow CPU gets through them.
PLAIN = [
    ("knowledge", "What is the capital of Australia?", has(r"canberra")),
    ("arithmetic", "What is 17 multiplied by 23? Reply with just the number.", has(r"\b391\b")),
    ("trick question", "A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. "
                       "How much does the ball cost? Reply in one short sentence.",
     has(r"(\$?0?\.05\b|5 cents|five cents)")),
    ("letters", "How many times does the letter r appear in the word strawberry? Reply with just the number.",
     has(r"\b3\b|three")),
    ("family puzzle", "Sally has 3 brothers. Each of her brothers has 2 sisters. How many sisters does Sally "
                      "have? Reply with just the number.", has(r"\b1\b|\bone\b")),
    ("next prime", "What is the smallest prime number greater than 89? Reply with just the number.",
     has(r"\b97\b")),
    ("clock angle", "At 3:15 on an analog clock, what is the smaller angle between the hour hand and the "
                    "minute hand, in degrees? Reply with just the number.", has(r"\b7\.5\b")),
    ("anagram", "Rearrange the letters of LISTEN to make a word that means making no sound. "
                "Reply with just the word.", has(r"silent")),
    ("follow format", "List exactly three fruits, one per line, with nothing else.",
     lambda s: len([ln for ln in s.splitlines() if ln.strip()]) == 3),
    ("code", "Write a Python function is_prime(n) that returns True if n is a prime number and False "
             "otherwise (n can be any integer). Reply with only the code in one code block.", run_code_check),
]

THOUGHTFUL = [
    ("think: trains", "A train leaves at 3:40 PM and the trip takes 2 hours 35 minutes, but it is delayed "
                      "by 48 minutes. What time does it arrive? Give the time.", has(r"7\s*:\s*03")),
    ("think: logic", "Three boxes are labelled Apples, Oranges and Mixed, and every label is wrong. You may "
                     "take one fruit from one box. Which box should you take it from, and why? Answer in "
                     "two sentences.", has(r"mixed")),
]

WEATHER_TOOL = [{"type": "function", "function": {
    "name": "get_weather", "description": "Get the current weather for a city.",
    "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}}]


def main():
    threading.Thread(target=watch_memory, daemon=True).start()
    results, speeds, score, failed = [], [], 0, False

    def record(label, res, ok):
        nonlocal score
        res.update(label=label, ok=bool(ok))
        results.append(res)
        if res.get("tok_s"):
            speeds.append(res["tok_s"])
        print(f"[{'ok' if ok else 'WRONG'}] {label}: {res['text'][:160]!r} "
              f"({res['tokens']} tokens, {res['tok_s'] and round(res['tok_s'], 1)} tok/s, "
              f"{res['seconds']} s{', thought ' + str(len(res['reasoning'])) + ' chars' if res['reasoning'] else ''})",
              flush=True)

    for label, q, check in PLAIN:
        try:
            res = chat([{"role": "system", "content": SYSTEM}, {"role": "user", "content": q}])
        except Exception as e:  # noqa: BLE001
            res = {"text": f"<request failed: {e}>", "reasoning": "", "tokens": 0, "tok_s": None, "seconds": 0}
        ok = alive() and check(res["text"])
        score += bool(ok)
        record(label, res, ok)
        if not alive():
            print("ENGINE DIED", flush=True)
            failed = True
            break

    # Remembers earlier turns.
    if alive():
        msgs = [{"role": "system", "content": SYSTEM},
                {"role": "user", "content": "My name is Priyanka and I live in Lisbon. Just say hello."}]
        first = chat(msgs, max_tokens=80)
        msgs += [{"role": "assistant", "content": first["text"]},
                 {"role": "user", "content": "What is my name and which city do I live in?"}]
        res = chat(msgs, max_tokens=80)
        ok = has(r"priyanka", r"lisbon")(res["text"])
        score += bool(ok)
        record("remembers the chat", res, ok)

    plain_total = len(PLAIN) + 1
    if THINK and alive():
        for label, q, check in THOUGHTFUL:
            res = chat([{"role": "system", "content": SYSTEM}, {"role": "user", "content": q}],
                       think=True, max_tokens=6000)
            record(label, res, check(res["text"]) and res["finish"] != "length")

    if TOOLS and alive():
        res = chat([{"role": "system", "content": SYSTEM},
                    {"role": "user", "content": "What's the weather like in Paris right now?"}],
                   max_tokens=800, tools=WEATHER_TOOL)
        call = res["tool_calls"][0]["function"] if res["tool_calls"] else {}
        ok = call.get("name") == "get_weather" and "paris" in str(call.get("arguments", "")).lower()
        res["text"] = res["text"] or f"tool call: {call}"
        record("tool call", res, ok)
        if ok:
            msgs = [{"role": "system", "content": SYSTEM},
                    {"role": "user", "content": "What's the weather like in Paris right now?"},
                    {"role": "assistant", "content": "", "tool_calls": res["tool_calls"]},
                    {"role": "tool", "tool_call_id": res["tool_calls"][0].get("id", "call_0"),
                     "content": json.dumps({"city": "Paris", "temp_c": 14, "sky": "light rain"})}]
            res2 = chat(msgs, max_tokens=300, tools=WEATHER_TOOL)
            record("uses the tool result", res2, has(r"14", r"rain")(res2["text"]))

    summary = {
        "alias": ALIAS,
        "plain_score": f"{score}/{plain_total}",
        "median_tok_s": sorted(speeds)[len(speeds) // 2] if speeds else None,
        "peak_rss_gb": round(peak["rss"] / 1e9, 2),
        "engine_alive": alive(),
        "results": results,
    }
    print(f"\nSCORE {summary['plain_score']} plain questions right · median "
          f"{summary['median_tok_s'] and round(summary['median_tok_s'], 1)} tokens/s · peak memory "
          f"{summary['peak_rss_gb']} GB (RSS)", flush=True)
    if OUT:
        with open(OUT, "w") as f:
            json.dump(summary, f, indent=1)
    if failed or not alive() or score < 0.7 * plain_total:
        sys.exit(1)


if __name__ == "__main__":
    main()
