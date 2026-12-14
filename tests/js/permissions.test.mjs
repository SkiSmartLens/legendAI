// The page's list of plugin tools that need no Allow (plugins.js PL_SAFE) must be the app's own
// (permissions.rs SAFE), or the page would skip the card for a call the app then refuses (0.7.1).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("PL_SAFE in plugins.js matches SAFE in permissions.rs", () => {
  const js = readFileSync(path.join(ROOT, "src", "plugins.js"), "utf8").match(/const PL_SAFE = (\{[\s\S]*?\});/)[1];
  const page = Function(`return (${js});`)();
  const rs = readFileSync(path.join(ROOT, "src-tauri", "src", "permissions.rs"), "utf8").match(/pub const SAFE[^=]*= &\[([\s\S]*?)\n\];/)[1];
  const app = {};
  for (const m of rs.matchAll(/\("([a-z]+)", &\[([^\]]*)\]\)/g)) app[m[1]] = [...m[2].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
  assert.deepEqual(page, app);
});
