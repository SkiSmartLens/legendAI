# New Horizon web demo (share it through Cloudflare Tunnel)

> **Easiest way:** open the New Horizon app and use **Share online** in the sidebar. It does all of
> this for you with buttons. This folder holds the visitor page the app uses, plus a stand-alone
> Python version for running the demo without the app.

Lets anyone on the internet try New Horizon on your website, while the AI runs on
**your** computer. Like your friend's setup, but with limits so strangers can't
overload your PC. The desktop app stays the private, unlimited product.

```
visitor's browser → Cloudflare → cloudflared (your PC) → web-demo/server.py → local engine
```

The engine itself is never exposed, only the demo page with its limits.

## 1. Start the engine

Either open the New Horizon app (it already runs an engine), or start one yourself:

```bash
# BitNet model (fast, light)
src-tauri/binaries/bitnet-server-<your-platform> -m src-tauri/resources/models/ggml-model-i2_s.gguf --port 8080 -c 4096
# or Gemma 4 12B (smarter, needs 16 GB RAM)
src-tauri/binaries/gguf-server-<your-platform> -m gemma-4-12B-it-qat-UD-Q4_K_XL.gguf --port 8080 -c 8192 --jinja
```

## 2. Start the demo page

```bash
python web-demo/server.py --engine-port 8080
```

Open http://127.0.0.1:8787 to check it works. Limits (change with flags): 20 questions per
visitor per hour (`--per-hour`), one answer at a time with up to 8 people waiting
(`--max-queue`), answers up to 400 tokens (`--max-tokens`).

## 3. Put it online with Cloudflare Tunnel

Install `cloudflared` from Cloudflare's downloads page
(https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).

**Quick test (temporary random address):**

```bash
cloudflared tunnel --url http://localhost:8787
```

It prints a `https://….trycloudflare.com` address anyone can open while it runs.

**Permanent address on your own domain** (your domain must be on Cloudflare):

```bash
cloudflared tunnel login
cloudflared tunnel create legend-demo
cloudflared tunnel route dns legend-demo demo.YOURDOMAIN.com
cloudflared tunnel run --url http://localhost:8787 legend-demo
```

Then link `https://demo.YOURDOMAIN.com` from the "Try it online" button on your website.

## Things to know

- Your computer must stay on and awake, with the engine, `server.py` and `cloudflared` running.
- Speed is shared: with the BitNet model on a normal laptop expect a few people at a time.
- Visitors' questions pass through your computer. The page tells them not to share private
  information, and `server.py` doesn't log what they type.
- You can add Cloudflare's free protections (Access, rate limiting rules, Turnstile) in your
  Cloudflare dashboard for extra safety.
