#!/usr/bin/env node
// {{TITLE}}: a small command line tool with no dependencies.
// Run: node cli.js --help     Test: npm test

import { pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const opts = { names: [], shout: false, help: false };
  for (const a of argv) {
    if (a === "--shout" || a === "-s") opts.shout = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.names.push(a);
  }
  return opts;
}

export function greet(name, shout = false) {
  const text = `Hello, ${name}!`;
  return shout ? text.toUpperCase() : text;
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log("Usage: node cli.js [names...] [--shout]");
    return 0;
  }
  for (const name of opts.names.length ? opts.names : ["world"]) console.log(greet(name, opts.shout));
  return 0;
}

// Run main() only when started directly (not when a test imports this file).
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  process.exitCode = main();
}
