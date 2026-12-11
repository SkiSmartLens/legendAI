# JavaScript in the browser

## Selecting elements
```js
const el = document.getElementById("score");          // null if missing
const btn = document.querySelector(".card button");   // first match
const items = document.querySelectorAll("li");        // NodeList, use for...of or [...items]
const parent = btn.closest(".card");                   // nearest ancestor that matches
```
If these return null, the script probably ran before the element existed: put the script at the end of `<body>` or use `defer`.

## Events
```js
btn.addEventListener("click", (e) => { console.log(e.target); });
input.addEventListener("input", () => update(input.value));   // every keystroke
form.addEventListener("submit", (e) => { e.preventDefault(); save(); });
window.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
// One listener for many children (event delegation):
list.addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (li) select(li.dataset.id);
});
```
`e.stopPropagation()` stops bubbling. `{ once: true }` removes the listener after one call.

## Changing the page
```js
el.textContent = "Safe text";                 // text only, safe for user input
el.innerHTML = "<b>bold</b>";                 // parses HTML: never with user input
const li = document.createElement("li");
li.textContent = name; li.dataset.id = id;    // data-id="..."
list.append(li);                              // also prepend, before, after, replaceWith, remove()
el.classList.add("active"); el.classList.toggle("open", isOpen);
el.style.display = "none"; el.hidden = true;
el.setAttribute("aria-label", "Close");
```

## Form values
```js
const value = input.value;                     // always a string
const n = Number(input.value);                 // or parseInt(v, 10), parseFloat(v)
if (Number.isNaN(n)) showError("Not a number");
checkbox.checked; select.value; radios: form.elements.size.value
const data = Object.fromEntries(new FormData(form));
```

## fetch, JSON and async
```js
async function load() {
  try {
    const res = await fetch("/api/items");
    if (!res.ok) throw new Error(`Server said ${res.status}`);
    const items = await res.json();
    show(items);
  } catch (err) {
    showError(err.message);
  }
}
await fetch("/api/items", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
```
`await` only works inside `async` functions (or top level of modules). fetch to a file:// page fails: serve the folder (python -m http.server).

## localStorage
```js
localStorage.setItem("settings", JSON.stringify(settings));
const saved = JSON.parse(localStorage.getItem("settings") || "null") ?? defaults;
localStorage.removeItem("settings");
```
Stores strings only, per site, about 5 MB.

## Timers
```js
const id = setTimeout(() => hide(), 2000);    clearTimeout(id);
const tick = setInterval(update, 1000);       clearInterval(tick);
requestAnimationFrame(draw);                  // for animation, about 60 times a second
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
```

## Arrays
```js
nums.map((n) => n * 2); nums.filter((n) => n > 0); nums.reduce((a, b) => a + b, 0);
nums.find((n) => n > 3); nums.findIndex(...); nums.some(...); nums.every(...); nums.includes(3);
[...a, ...b]; arr.slice(1, 3) (copy); arr.splice(i, 1) (removes in place);
arr.sort((a, b) => a - b)   // numbers need the compare function
arr.toSorted(...) // copy; Array.from({ length: 5 }, (_, i) => i); arr.at(-1) last item
Object.entries(obj).forEach(([key, value]) => ...);
```

## Objects, destructuring, spread
```js
const { name, age = 0, ...rest } = person;
const [first, second] = list;
const copy = { ...state, score: state.score + 1 };
const merged = Object.assign({}, a, b);
obj?.deep?.value        // optional chaining
value ?? "default"      // only null/undefined fall back
structuredClone(obj)    // deep copy
```

## Classes
```js
class Enemy {
  #hp = 3;                        // private field
  constructor(x, y) { this.x = x; this.y = y; }
  hit() { this.#hp -= 1; return this.#hp <= 0; }
  static spawn() { return new Enemy(Math.random() * 400, 0); }
}
class Boss extends Enemy { constructor(x, y) { super(x, y); this.big = true; } }
```
Methods that are passed as callbacks lose `this`: use arrow functions or `.bind(this)`.

## Modules
```html
<script type="module" src="main.js"></script>
```
```js
export function add(a, b) { return a + b; }
export default class Game {}
import Game, { add } from "./game.js";     // the ./ and .js are needed in browsers
```
Modules don't load from file:// pages (CORS error): serve the folder with `python -m http.server`. Module scripts are deferred and strict.

## Common browser errors
- `Cannot read properties of null (reading 'addEventListener')`: the element wasn't found (wrong id, or script ran too early).
- `x is not a function`: misspelled name, or a value that isn't a function; check what it is with console.log(typeof x).
- `x is not defined`: missing declaration, or used outside its scope or module.
- `Unexpected token`: a syntax error just before that place (missing bracket, comma or quote).
- `Failed to fetch` / CORS: wrong address, server not running, or the page opened from file://.
- `Assignment to constant variable`: use `let` for values that change.
