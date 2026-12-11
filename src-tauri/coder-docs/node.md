# Node.js

## Running scripts and modules
`node app.js`. ES modules (`import`/`export`) need `"type": "module"` in package.json or the `.mjs` extension; otherwise Node uses CommonJS (`require`/`module.exports`).
```js
// ES module
import fs from "node:fs/promises";
import { join } from "node:path";
export function add(a, b) { return a + b; }
// CommonJS
const fs = require("node:fs");
module.exports = { add };
```
In ES modules there is no `__dirname`: use `const dir = new URL(".", import.meta.url).pathname` or `import.meta.dirname` (Node 20.11+).

## Files (fs/promises) and paths
```js
import { readFile, writeFile, mkdir, readdir, stat, rm } from "node:fs/promises";
import path from "node:path";
const text = await readFile("data.txt", "utf8");
await mkdir("out", { recursive: true });
await writeFile(path.join("out", "result.json"), JSON.stringify(data, null, 2));
for (const name of await readdir(".")) console.log(name);
import { existsSync } from "node:fs";
```

## process: arguments, environment, exit codes
```js
const args = process.argv.slice(2);           // node cli.js a b -> ["a", "b"]
const port = Number(process.env.PORT ?? 3000);
process.exitCode = 1;                          // fail without cutting output short
process.on("SIGINT", () => { cleanup(); process.exit(0); });
console.error("goes to stderr");
```
`import { parseArgs } from "node:util"` parses `--flags` with no packages.

## HTTP server with no packages
```js
import http from "node:http";
const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/hello") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ hello: "world" }));
  }
  res.writeHead(404); res.end("Not found");
});
server.listen(3000, () => console.log("http://localhost:3000"));
// Reading a JSON body:
let body = ""; for await (const chunk of req) body += chunk; const data = JSON.parse(body || "{}");
```
Use start_server for servers so they keep running.

## fetch in Node
Node 18+ has `fetch` built in:
```js
const res = await fetch("https://api.example.com/items");
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const items = await res.json();
```

## Running other programs (child_process)
```js
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
const { stdout } = await promisify(execFile)("git", ["status", "--short"]);
const p = spawn("npm", ["run", "build"], { stdio: "inherit", shell: process.platform === "win32" });
p.on("close", (code) => console.log("exit", code));
```

## Reading input from the terminal
```js
import readline from "node:readline/promises";
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const name = await rl.question("Your name? ");
rl.close();
```
Scripts that wait for typing can't be checked automatically; give them arguments instead when possible.

## Events, streams and timers
```js
import { EventEmitter } from "node:events";
class Bus extends EventEmitter {}
const bus = new Bus(); bus.on("done", (x) => console.log(x)); bus.emit("done", 42);
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: createReadStream("big.log") })) { /* one line at a time */ }
import { setTimeout as sleep } from "node:timers/promises"; await sleep(500);
```

## Tests with node:test
```js
// test/math.test.js   run: node --test   (or npm test with "test": "node --test")
import { test } from "node:test";
import assert from "node:assert/strict";
import { add } from "../math.js";
test("adds", () => { assert.equal(add(1, 2), 3); });
test("throws", () => { assert.throws(() => add(), /number/); });
test("async", async () => { assert.deepEqual(await load(), [1, 2]); });
```

## package.json
```json
{
  "name": "my-tool",
  "version": "1.0.0",
  "type": "module",
  "main": "index.js",
  "bin": { "my-tool": "cli.js" },
  "scripts": { "start": "node index.js", "test": "node --test", "dev": "node --watch index.js" },
  "dependencies": {}
}
```
`npm run <name>` runs a script; `npm test` and `npm start` need no `run`. Only `npm install` packages when the user asks.

## Common Node errors
- `Cannot use import statement outside a module`: add `"type": "module"` to package.json or rename to .mjs.
- `require is not defined in ES module scope`: use `import`, or `import { createRequire } from "node:module"`.
- `ERR_MODULE_NOT_FOUND`: ES module imports need the file extension: `./util.js`.
- `Cannot find module 'x'`: the package isn't installed (npm install) or the path is wrong.
- `EADDRINUSE`: the port is taken; stop the old server or use another port.
- `ENOENT`: the file or folder doesn't exist (paths are relative to where node was started, not to the script).
- An unhandled promise rejection: add `await` and `try/catch`, or `.catch()`.
