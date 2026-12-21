// The parts of long project files that go with a question (src/retrieve.js, 0.8).
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./load.mjs";

const filler = (n, word) => Array.from({ length: n }, (_, i) => `Paragraph ${i} talks about ${word} and nothing else of note.`).join("\n\n");

test("short files go whole", () => {
  const { NHRetrieve } = load(["retrieve.js"]);
  const got = NHRetrieve.pick([{ name: "a.txt", text: "Hello there" }], "hello", 10000);
  assert.equal(got.whole, true);
  assert.match(got.text, /File "a\.txt":\nHello there/);
});

test("long files send the parts that match the question, in order, within the room", () => {
  const { NHRetrieve } = load(["retrieve.js"]);
  const a = filler(200, "gardening") + "\n\nThe warranty for the blue pump lasts 36 months from purchase.\n\n" + filler(200, "gardening");
  const b = filler(300, "cooking");
  const got = NHRetrieve.pick([{ name: "manual.txt", text: a }, { name: "recipes.txt", text: b }], "How long is the pump warranty?", 4000);
  assert.equal(got.whole, false);
  assert.ok(got.text.length <= 4000, `too long: ${got.text.length}`);
  assert.match(got.text, /warranty for the blue pump lasts 36 months/);
  assert.match(got.text, /File "manual\.txt", part from character/);
});

test("words ignores small and common words", () => {
  const { NHRetrieve } = load(["retrieve.js"]);
  assert.deepEqual([...NHRetrieve.words("The pump, and the Pumpe! a 36")], ["pump", "pumpe", "36"]);
});
