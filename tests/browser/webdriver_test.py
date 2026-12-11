"""Browser test for "Use in browser" (WebKitGTK through WebKitWebDriver, under Xvfb).

  python3 tests/browser/fake_engine.py 18900 /tmp/nhtest &
  (cd src-tauri && NH_SERVE_PORT=18792 NH_ENGINE_PORT=18900 cargo test --lib serve_for_browser_test -- --ignored) &
  (run.sh does all of this)

Part 1 tests the page the app serves (pairing, chat, streaming, saved chats, the extension
hand-over). Part 2 loads the extension's side panel with a stand-in `chrome` object.
"""
import base64, json, os, sys, time, urllib.error, urllib.request
from pathlib import Path

OUT = Path(sys.argv[1])
APP = "http://127.0.0.1:18792"
HARNESS = "http://127.0.0.1:18950/harness.html"
WD = "http://127.0.0.1:4444"
CODE = (Path("/tmp") / "nh-pair-code").read_text().strip()


def call(method, path, body=None):
    req = urllib.request.Request(WD + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())["value"]


caps = {"capabilities": {"alwaysMatch": {"webkitgtk:browserOptions": {
    "binary": os.environ.get("NH_MINIBROWSER", "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser"), "args": ["--automation"]}}}}
sid = call("POST", "/session", caps)["sessionId"]
S = f"/session/{sid}"


def js(script, *args):
    return call("POST", S + "/execute/sync", {"script": script, "args": list(args)})


def go(url):
    call("POST", S + "/url", {"url": url})


def wait(cond, what, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = js("return (" + cond + ")")
        except urllib.error.HTTPError:  # the page is still loading
            v = None
        if v:
            return v
        time.sleep(0.2)
    shot(what.replace(" ", "_"))
    raise AssertionError("timed out: " + what)


def shot(name):
    OUT.joinpath(name + ".png").write_bytes(base64.b64decode(call("GET", S + "/screenshot")))


def last_request():
    return json.loads(OUT.joinpath("last_request.json").read_text())


def type_and_send(text):
    js("const q=document.querySelector('textarea'); q.value=arguments[0]; q.dispatchEvent(new Event('input'));"
       "q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));", text)


ok = []
try:
    # ---------------- Part 1: the page the app serves ----------------
    call("POST", S + "/window/rect", {"width": 1100, "height": 800})
    go(f"{APP}/#pair={CODE}")
    wait("document.querySelector('.status') && document.querySelector('.status').textContent === 'New Horizon'", "connected")
    assert js("return location.hash") == "", "pairing code left in the address"
    assert js("return document.querySelector('.banner').hidden") is True
    ok.append("paired with a one-time code, code removed from the address")
    shot("1-empty")

    js("[...document.querySelectorAll('.starter')].find(b=>b.textContent.startsWith('Explain something')).click()")
    assert js("return document.querySelector('textarea').value") == "Explain "
    type_and_send("Explain photosynthesis")
    wait("[...document.querySelectorAll('.msg.ai .bubble')].some(b=>b.textContent.includes('Page included: no')) && !document.querySelector('.live')", "answer")
    assert js("return !!document.querySelector('.msg.ai .bubble pre code') && !!document.querySelector('.msg.ai .bubble strong')")
    r = last_request()
    assert r["messages"][0]["role"] == "system" and r["stop"] == ["User:", "<|eot_id|>"] and r["max_tokens"] == 1500 and r["stream"] is True
    assert r["model"] == "legend-ai"
    ok.append("chat answered with streaming, Markdown and code block; request shaped for the small model")
    shot("2-answer")

    chats = js("return JSON.parse(localStorage.getItem('nh-chats'))")
    assert len(chats) == 1 and len(chats[0]["items"]) == 2 and chats[0]["title"] == "Explain photosynthesis"
    go(f"{APP}/")
    wait("document.querySelectorAll('.msg').length === 2", "chat kept after reload")
    ok.append("chat saved in the browser and shown again after reload (no new code needed)")

    js("document.querySelector('.b-chats').click()")
    assert js("return document.querySelectorAll('.chat-list li .open').length") == 1
    js("document.querySelector('.s-chats .b-close').click()")
    js("document.querySelector('.b-new').click()")
    assert js("return !!document.querySelector('.empty')")
    js("const s=document.querySelector('.effort'); s.value='low'; s.dispatchEvent(new Event('change'))")
    type_and_send("Name three colors")
    wait("!!document.querySelector('.msg.ai') && !document.querySelector('.live')", "short answer")
    r = last_request()
    assert r["max_tokens"] == 512 and "Answer briefly" in r["messages"][-1]["content"]
    ok.append("new chat, chat list, and Short answers setting reach the engine")

    # Try again replaces the last answer.
    js("[...document.querySelectorAll('.actions button')].find(b=>b.textContent==='Try again').click()")
    wait("document.querySelectorAll('.msg.ai').length === 1 && !document.querySelector('.live')", "try again")
    ok.append("Try again")

    # The extension hand-over button (pretend the extension's script is there).
    js("window.__got=null; window.addEventListener('message', e => { if (e.data && e.data.type==='nh-connect-extension') window.__got=e.data; });"
       "document.documentElement.dataset.nhExtension='ready'; window.dispatchEvent(new CustomEvent('nh-extension-ready'));")
    wait("!document.querySelector('.pill-btn').hidden", "connect button shown")
    js("document.querySelector('.pill-btn').click()")
    got = wait("window.__got", "hand-over message")
    assert got["base"] == f"{APP}/v1" and got["key"].startswith("lgd-")
    ok.append("'Connect the extension' hands the address and key to the extension's script")

    # A used code doesn't work again, and the page says so.
    js("localStorage.clear()")
    go("about:blank")
    go(f"{APP}/#pair={CODE}")
    wait("!document.querySelector('.banner').hidden && document.querySelector('.banner').textContent.includes('expired')", "expired banner")
    ok.append("a used pairing link shows 'This link has expired'")
    shot("3-expired")

    # ---------------- Part 2: the extension's side panel (stand-in chrome API) ----------------
    key = got["key"]
    go(HARNESS + "#" + key)
    wait("document.querySelector('.status') && document.querySelector('.status').textContent === 'New Horizon'", "panel connected")
    assert js("return document.querySelector('.chip.toggle').textContent").strip() == "+ Use this page"
    js("[...document.querySelectorAll('.starter')].find(b=>b.textContent.startsWith('Summarize this page')).click()")
    # First read fails (no access yet): the panel offers "Allow reading this site".
    wait("[...document.querySelectorAll('.actions button')].some(b=>b.textContent==='Allow reading this site')", "allow button")
    js("[...document.querySelectorAll('.actions button')].find(b=>b.textContent==='Allow reading this site').click()")
    wait("[...document.querySelectorAll('.msg.ai .bubble')].some(b=>b.textContent.includes('Page included: yes')) && !document.querySelector('.live')", "page answer")
    r = last_request()
    assert "Here is the web page \"Volcanoes - Example\"" in r["messages"][-1]["content"]
    assert js("return window.__permissionAsked") == ["https://example.org/*"]
    ok.append("side panel: Summarize this page asks for access once, then sends the page text (cross-origin API call with key)")
    shot("4-panel")

    # Right-click "Ask New Horizon about …" (selection job from the background script).
    js("chrome.storage.session.set({'nh-job': {kind:'selection', text:'Lava is molten rock.', title:'Volcanoes - Example', url:'https://example.org/v', at: Date.now()}})")
    wait("[...document.querySelectorAll('.chip.on')].some(c=>c.textContent.includes('Lava is molten rock'))", "selection chip")
    type_and_send("What does this mean?")
    wait("document.querySelectorAll('.msg.ai').length === 2 && !document.querySelector('.live')", "selection answer")
    r = last_request()
    last = r["messages"][-1]["content"]
    assert "text the user selected" in last and "Lava is molten rock." in last and last.endswith("What does this mean?")
    ok.append("selected text from the right-click menu rides with the next question")

    # A long page is read part by part (notes on each part), then answered from the notes.
    js("window.__pageText = 'word '.repeat(20000); window.__progress = [];"
       "new MutationObserver(() => { const w = document.querySelector('.live .waiting'); if (w) window.__progress.push(w.textContent); })"
       ".observe(document.querySelector('.nh-log'), {subtree: true, childList: true, characterData: true});"
       "document.querySelector('.b-new').click()")
    js("document.querySelector('.chip.toggle:not(.act)').click()")
    type_and_send("Summarize")
    wait("!!document.querySelector('.msg.ai') && !document.querySelector('.live')", "long page answer", 60)
    r = last_request()
    total = sum(len(m["content"]) for m in r["messages"])
    assert total < 9000 and "notes from the web page" in r["messages"][-1]["content"], total
    progress = js("return window.__progress")
    assert any(p.startswith("Reading page part 2 of ") for p in progress), progress
    ok.append(f"a 100,000-character page is read in parts ({progress[-2] if len(progress) > 1 else progress}) and answered in {total} characters")
    shot("5-panel-long")

    # Acting on the page: the model asks for a click, the person approves, then it answers.
    js("window.__ran = []; document.querySelector('.b-new').click()")
    js("document.querySelector('.chip.act').click()")
    type_and_send("Open the page about lava")
    wait("!!document.querySelector('.approve .a-allow')", "approval card")
    assert "More about lava" in js("return document.querySelector('.approve').textContent")
    assert js("return window.__ran") == [], "nothing runs before Allow"
    shot("6-approve")
    js("document.querySelector('.approve .a-allow').click()")
    wait("!document.querySelector('.live') && [...document.querySelectorAll('.msg.ai .bubble')].some(b=>b.textContent.includes('Done. I opened'))", "acted")
    assert js("return window.__ran") == [["nhClick", 1]]
    assert "1 step on the page" in js("return document.querySelector('.steps-log summary').textContent")
    ok.append("side panel acts on the page: approval card, click ran only after Allow, then the answer")

    # grabPage on a real page: prefers the article, skips scripts.
    go("http://127.0.0.1:18950/article.html")
    src = Path(__file__).resolve().parents[2].joinpath("browser/extension/sidepanel.js").read_text()
    fn = src[src.index("function grabPage()"):src.index("async function readPage()")]
    page = js(fn + "; return grabPage();")
    assert page["title"] == "Article fixture" and "The article body" in page["text"] and "Menu link" not in page["text"]
    ok.append("page reader picks the article text")
finally:
    call("DELETE", S)
    print("\n".join("PASS " + o for o in ok))
