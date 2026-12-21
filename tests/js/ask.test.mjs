// The one way out to a model (src/ask.js, 0.7.1 Stage 0).
import test from "node:test";
import assert from "node:assert/strict";
import { load, streamed } from "./load.mjs";

const line = (o) => `data: ${JSON.stringify(o)}\n`;

test("post sends one chat-completions request with the engine's headers", async () => {
  const seen = [];
  const ctx = load(["ask.js"], {
    baseUrl: "http://127.0.0.1:9", engine: { model: "pro" }, models: [],
    engineHeaders: () => ({ "Content-Type": "application/json", "X-Test": "1" }),
    engineFetch: async (url, init) => { seen.push({ url, init }); return new Response("{}"); },
  });
  await ctx.NHAsk.post({ messages: [{ role: "user", content: "hi" }], stream: true });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "http://127.0.0.1:9/v1/chat/completions");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers["X-Test"], "1");
  assert.deepEqual(JSON.parse(seen[0].init.body).messages[0].content, "hi");
});

test("read gives every data line once, even when lines are split across pieces", async () => {
  const ctx = load(["ask.js"]);
  const a = line({ choices: [{ delta: { content: "Hel" } }] });
  const b = line({ choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] });
  const res = streamed([a.slice(0, 10), a.slice(10) + b.slice(0, 5), b.slice(5), "data: [DONE]\n"]);
  let text = "", finish = null;
  const got = await ctx.NHAsk.read(res, (j) => { text += j.choices[0].delta.content || ""; finish = j.choices[0].finish_reason || finish; });
  assert.equal(text, "Hello");
  assert.equal(finish, "stop");
  assert.equal(got.sse, true);
  assert.equal(got.stopped, false);
});

test("read stops when asked (repeat protection)", async () => {
  const ctx = load(["ask.js"]);
  const pieces = Array.from({ length: 50 }, (_, i) => line({ choices: [{ delta: { content: "x" + i } }] }));
  let n = 0;
  const got = await ctx.NHAsk.read(streamed(pieces), () => n++, () => n >= 3);
  assert.equal(got.stopped, true);
  assert.equal(n, 3);
});

test("read hands back plain JSON from an engine that didn't stream", async () => {
  const ctx = load(["ask.js"]);
  const json = JSON.stringify({ choices: [{ message: { content: "ok" } }] });
  const got = await ctx.NHAsk.read(streamed([json.slice(0, 7), json.slice(7)]), () => assert.fail("no data lines"));
  assert.equal(got.sse, false);
  assert.equal(JSON.parse(got.raw).choices[0].message.content, "ok");
});

test("traits come from the running engine, then the model list, else plain defaults", () => {
  const ctx = load(["ask.js"], {
    engine: { model: "titan", traits: { qwen: true, depth: "titan", stop: [] } },
    models: [{ id: "legend", traits: { qwen: false, depth: null, stop: ["User:"] } }],
  });
  assert.equal(ctx.nhTraits().depth, "titan");
  assert.deepEqual([...ctx.nhTraits("legend").stop], ["User:"]);
  assert.equal(ctx.nhTraits("hf-unknown").qwen, false);
});

test("sampling follows the app's traits instead of a list of ids", () => {
  const ctx = load(["ask.js", "sampling.js"], {
    engine: { model: "new-qwen", traits: { qwen: true, depth: null, stop: [] } }, models: [],
  });
  assert.equal(ctx.NHSampling.thinksByDefault("new-qwen"), true);
  assert.equal(ctx.NHSampling.request("new-qwen", true).temperature, 1.0);
  assert.deepEqual({ ...ctx.NHSampling.request("hf-other", false) }, {});
});

test("the offline fallback cuts a cloud-sized request down for the model on this computer", () => {
  const ctx = load(["ask.js"], { baseUrl: "http://127.0.0.1:9", engine: {}, models: [] });
  const big = "x".repeat(40000);
  const body = {
    nh_effort: "high", max_tokens: 4000, tools: [{ type: "function", function: { name: "t" } }],
    messages: [
      { role: "system", content: "rules " + big },
      { role: "user", content: "old " + big },
      { role: "assistant", content: "old answer" },
      { role: "user", content: "newest question" },
    ],
  };
  const b = ctx.NHAsk.fitLocal(body, { model: "mini", context: 4096, tools: false });
  assert.equal(b.tools, undefined);
  assert.equal(b.nh_effort, undefined);
  assert.ok(b.max_tokens <= 1365);
  assert.equal(b.messages[0].role, "system");
  assert.ok(b.messages[0].content.length < 6000);
  assert.equal(b.messages.at(-1).content, "newest question");
  assert.ok(!b.messages.some((m) => String(m.content).startsWith("old x")), "the long old turn is left out");
  assert.equal(body.messages.length, 4, "the cloud request is unchanged");
  const none = ctx.NHAsk.fitLocal({ messages: [{ role: "user", content: big + big }] }, { context: 2048 });
  assert.equal(none, null);
});
