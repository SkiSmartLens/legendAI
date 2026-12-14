// Memory facts in the app's database, and picking the facts that fit a question (0.7.1).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { load } from "./load.mjs";

/** A stand-in for any page element: remembers what is set on it, and any method does nothing. */
function el() {
  const t = { style: {}, classList: { add() {}, remove() {}, toggle() {} } };
  return new Proxy(t, {
    get(o, k) { return k in o ? o[k] : typeof k === "string" ? () => el() : undefined; },
    set(o, k, v) { o[k] = v; return true; },
  });
}
function page(extra = {}) {
  const ls = new Map();
  const localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
  return {
    ctx: load(["memory.js"], {
      localStorage, document: { createElement: el }, $: () => el(), els: { messages: el() },
      setToast() {}, openSettings() {}, scrollDown() {}, nhLastQuestion: () => null, current: { items: [] }, ...extra,
    }),
    ls,
  };
}
const get = (ctx, expr) => vm.runInContext(expr, ctx);

test("all facts are sent when they fit, in the order they were saved", () => {
  const { ctx } = page();
  get(ctx, `memory = { on: true, facts: ["I teach chemistry", "My dog is Rex"] }`);
  assert.equal(ctx.nhMemoryNote(), "Things to remember about me: I teach chemistry. My dog is Rex.");
});

test("with more facts than fit, the ones sharing words with the question go first", () => {
  const filler = Array.from({ length: 60 }, (_, i) => `Filler fact number ${i} about nothing in particular`);
  const { ctx } = page({ current: { items: [{ role: "user", content: "What should I feed my dogs tonight?" }] } });
  get(ctx, `memory = { on: true, facts: ${JSON.stringify(["My dog Rex is allergic to chicken", ...filler])} }`);
  const note = ctx.nhMemoryNote();
  assert.ok(note.includes("My dog Rex is allergic to chicken"), note);
  assert.ok(note.length < 1000, "kept to the prompt budget");
  assert.ok(note.includes("Filler fact number 59"), "then the newest");
  assert.ok(!note.includes("Filler fact number 0 "), "the oldest unrelated ones are left out");
});

test("the database copy replaces localStorage, which is moved in once", async () => {
  const sets = [];
  const kv = { adopt: async (key, lsKey) => { assert.equal(key, "memory"); assert.equal(lsKey, "legend-ai-remember"); return { on: true, facts: ["Stored fact"] }; }, set: async (k, v) => sets.push([k, v]) };
  const { ctx } = page({ NHStore: { kv } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(JSON.parse(JSON.stringify(get(ctx, "memory"))), { on: true, facts: ["Stored fact"] });
  get(ctx, `memoryAdd("I like tea")`);
  assert.deepEqual(sets.at(-1)[0], "memory");
  assert.deepEqual([...sets.at(-1)[1].facts], ["Stored fact", "I like tea"]);
});

test("store.js adopt writes the localStorage copy in, then removes it", async () => {
  const db = new Map();
  const ls = new Map([["legend-ai-remember", JSON.stringify({ on: true, facts: ["Old fact"] })]]);
  const invoke = async (cmd, args) => {
    if (cmd === "store_kv_get") return db.has(args.key) ? db.get(args.key) : null;
    if (cmd === "store_kv_set") { db.set(args.key, args.value); return null; }
    return null;
  };
  const ctx = load(["store.js"], {
    __TAURI__: { core: { invoke } },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, v), removeItem: (k) => ls.delete(k), length: 0, key: () => null },
    document: { hidden: false, addEventListener() {} }, addEventListener() {}, performance: { now: () => 0 },
  });
  const got = await ctx.NHStore.kv.adopt("memory", "legend-ai-remember");
  assert.deepEqual([...got.facts], ["Old fact"]);
  assert.equal(JSON.parse(db.get("memory")).facts[0], "Old fact");
  assert.equal(ls.has("legend-ai-remember"), false);
  // Next start: the database's copy wins, and nothing is written again.
  db.set("memory", JSON.stringify({ on: false, facts: ["Newer"] }));
  ls.set("legend-ai-remember", JSON.stringify({ on: true, facts: ["Stale"] }));
  assert.deepEqual([...(await ctx.NHStore.kv.adopt("memory", "legend-ai-remember")).facts], ["Newer"]);
  assert.equal(JSON.parse(db.get("memory")).facts[0], "Newer");
});
