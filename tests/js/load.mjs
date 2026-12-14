// Loads the app's page scripts (src/*.js) into a plain Node context for tests (0.7.1).
// Each script runs as a classic script in one shared global, as in the app window; `globals` are
// set first (the main.js values a script reads), and `window` is the global itself.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src");

export function load(files, globals = {}) {
  const ctx = { console, TextEncoder, TextDecoder, ReadableStream, Response, DOMException, setTimeout, clearTimeout, queueMicrotask, structuredClone, ...globals };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(readFileSync(path.join(SRC, f), "utf8"), ctx, { filename: f });
  return ctx;
}

/** A fetch Response whose body arrives in the given pieces (strings). */
export function streamed(pieces, status = 200) {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream({
    pull(c) { if (i < pieces.length) c.enqueue(enc.encode(pieces[i++])); else c.close(); },
  });
  return new Response(body, { status, headers: { "Content-Type": "text/event-stream" } });
}
