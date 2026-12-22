// Check my math steps (src/mathcheck.js, 0.8): each line against the one before, without a model.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./load.mjs";

const M = load(["mathcheck.js"]).NHMath;
const statuses = (t) => M.check(t).map((r) => r.status).join(" ");

test("expressions are read the way they're written on paper", () => {
  const at = (src, s = {}) => M.parse(src).f(s);
  assert.equal(at("2(x + 3)", { x: 1 }), 8);
  assert.equal(at("2x^2", { x: 3 }), 18);
  assert.equal(at("-x^2", { x: 3 }), -9);
  assert.equal(at("(x + 1)(x - 1)", { x: 3 }), 8);
  assert.equal(at("|x - 5|", { x: 2 }), 3);
  assert.equal(at("√9 + 2²"), 7);
  assert.equal(at("log_2(8) + log(100) + ln(e)"), 6);
  assert.ok(Math.abs(at("sin^2 x + cos^2 x", { x: 0.7 }) - 1) < 1e-12);
  assert.equal(at("3!"), 6);
  assert.deepEqual([...M.parse("2xy + z").vars], ["x", "y", "z"]);
  assert.throws(() => M.parse("2x +"));
});

test("right steps pass, and the first wrong one is found", () => {
  assert.equal(statuses("2(x + 3) = 10\n2x + 6 = 10\n2x = 4\nx = 2"), "start ok ok ok");
  assert.equal(statuses("2(x + 3) = 10\n2x + 3 = 10\nx = 3.5"), "start wrong ok");
  assert.equal(statuses("x^2 - 5x + 6 = 0\n(x - 2)(x - 3) = 0\nx = 2 or x = 3"), "start ok ok");
  assert.equal(statuses("(x+1)^2\n= x^2 + 2x + 1\n= x^2 + 1"), "start ok wrong");
  assert.equal(statuses("2^x = 8\nx ln 2 = ln 8\nx = 3"), "start ok ok");
  assert.equal(statuses("|x - 1| = 3\nx - 1 = 3 or x - 1 = -3\nx = 4 or x = -2"), "start ok ok");
  assert.equal(statuses("x^2 = 16\nx = ±4"), "start ok");
  assert.equal(statuses("(x - 2)^2 = 0\nx = 2"), "start ok");
  assert.equal(statuses("y = 2x + 3\n2x = y - 3"), "start ok");
});

test("a lost or an added solution is named", () => {
  const lost = M.check("x^2 = 4x\nx = 4")[1];
  assert.equal(lost.status, "wrong");
  assert.match(lost.note, /lost.*x = 0/);
  const added = M.check("sqrt(x + 3) = x - 3\nx + 3 = (x - 3)^2")[1];
  assert.equal(added.status, "wrong");
  assert.match(added.note, /added.*x = 1/);
  // combining logs widens where the equation has a value
  assert.match(M.check("log_2(x) + log_2(x - 2) = 3\nlog_2(x(x - 2)) = 3")[1].note, /x = -2/);
});

test("notes in words are left out, and what can't be read says so", () => {
  assert.equal(statuses("Step 1: 3x - 4 = 11 (add 4 to both sides)\nStep 2: 3x = 15\nso x = 5"), "start ok ok");
  assert.equal(statuses("x = 5 is the answer\nx + 1 = 6"), "start ok");
  assert.equal(statuses("Subtract 4 from both sides\n3x = 15\nx = 5"), "start ok");
  assert.equal(statuses("2x + 3 < 7\nx < 2"), "unread unread");
  // one answer of many (sin x = 1/2) isn't called wrong
  assert.equal(M.check("sin(x) = 0.5\nx = pi/6")[1].status, "unknown");
});

test("what students write: sin 2x, sin^-1, 1,000, rounded answers, big answers, a leading minus", () => {
  assert.equal(statuses("sin 2x\n= 2 sin x cos x"), "start ok");
  assert.equal(statuses("sin^-1(0.5)\n= pi/6"), "start ok");
  assert.equal(statuses("x/10 = 100\nx = 1,000"), "start ok");
  assert.equal(statuses("3x = 1\nx = 0.33"), "start ok");
  assert.equal(statuses("x^2 = 2\nx = ±1.41"), "start ok");
  assert.equal(statuses("3x = 1\nx = 0.4"), "start wrong");
  assert.equal(statuses("x^2 = 4900\nx = ±70"), "start ok");
  assert.equal(statuses("- x = 3\nx = -3"), "start ok");
  assert.equal(statuses("x^2 - 6x + 4 = 0\nx = (6 ± sqrt(20))/2"), "start ok");
  assert.equal(statuses("xyz = 6"), "unread");
  // cancelling (x - 2) brings in x = 2, where the first line has no value
  assert.match(M.check("(x^2 - 4)/(x - 2) = 4\nx + 2 = 4")[1].note, /added.*x = 2/);
});

test("the note for a chat question: math work only, not code or a list of separate problems", () => {
  assert.match(M.noteFor("Is this right?\n2(x + 3) = 10\n2x + 3 = 10"), /first line that doesn't follow is "2x \+ 3 = 10"/);
  assert.equal(M.noteFor("why does this loop never end?\nx = 0\nwhile x < 10:\n    x = x + 1"), "");
  assert.equal(M.noteFor("Solve these:\n1. 2x + 3 = 7\n2. x^2 - 4 = 0"), "");
  assert.match(M.noteFor("Where did I go wrong?\n1. 2(x + 3) = 10\n2. 2x + 3 = 10"), /doesn't follow/);
  assert.match(M.noteFor("- x^2 - 4 = 0\n- x = 2 or x = -2"), /each one it could check follows/);
  assert.equal(M.noteFor("What's the capital of France?"), "");
});
