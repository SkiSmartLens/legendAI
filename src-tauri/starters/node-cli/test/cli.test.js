import { test } from "node:test";
import assert from "node:assert/strict";
import { greet, parseArgs } from "../cli.js";

test("greets", () => {
  assert.equal(greet("Ada"), "Hello, Ada!");
  assert.equal(greet("Ada", true), "HELLO, ADA!");
});

test("reads arguments", () => {
  assert.deepEqual(parseArgs(["Ada", "--shout"]), { names: ["Ada"], shout: true, help: false });
});
