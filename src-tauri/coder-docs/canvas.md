# Canvas and games

## Canvas setup
```html
<canvas id="game" width="800" height="450"></canvas>
```
```js
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
```
`width`/`height` attributes set the drawing size; CSS size only stretches it. Coordinates start at the top left; y grows downward.

## Game loop with delta time
```js
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);  // seconds since the last frame, capped
  last = now;
  update(dt);   // move things: position += speed * dt
  draw();       // clear and paint everything
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
```
Multiply every speed by `dt` so the game runs at the same pace on fast and slow screens.

## Drawing shapes and text
```js
ctx.clearRect(0, 0, canvas.width, canvas.height);
ctx.fillStyle = "#4caf50"; ctx.fillRect(x, y, w, h);
ctx.strokeStyle = "black"; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
ctx.font = "bold 24px system-ui"; ctx.textAlign = "center"; ctx.fillText("Score: 3", x, y);
ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.fillRect(-w / 2, -h / 2, w, h); ctx.restore();
ctx.globalAlpha = 0.5;  // see-through
```

## Images and sprite sheets
```js
const img = new Image();
img.src = "horse.png";
img.onload = () => start();               // draw only after it loaded
ctx.drawImage(img, x, y, w, h);
// One frame of a sprite sheet (frames side by side, each fw x fh):
ctx.drawImage(sheet, frame * fw, 0, fw, fh, x, y, fw, fh);
// Flip horizontally:
ctx.save(); ctx.scale(-1, 1); ctx.drawImage(img, -x - w, y, w, h); ctx.restore();
```
Without image files, draw characters from rectangles and circles, or use emoji with `fillText("🐎", x, y)`.

## Keyboard input
```js
const keys = {};
window.addEventListener("keydown", (e) => { keys[e.key] = true; if (e.key === " ") e.preventDefault(); });
window.addEventListener("keyup", (e) => { keys[e.key] = false; });
// in update(dt):
if (keys.ArrowLeft || keys.a) player.x -= player.speed * dt;
if (keys.ArrowRight || keys.d) player.x += player.speed * dt;
```
Key names: "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " " (space), "Enter", "Escape", "a". Check held keys in update; use keydown only for one-time actions (pause, jump start).

## Mouse and touch input
```js
canvas.addEventListener("pointerdown", (e) => {
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * (canvas.width / r.width);   // canvas coordinates even when scaled
  const y = (e.clientY - r.top) * (canvas.height / r.height);
  shootAt(x, y);
});
```
Pointer events cover mouse, pen and touch. Add `touch-action: none` in CSS on the canvas to stop scrolling.

## Collision detection
```js
// Rectangles (x, y = top left):
const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
// Circles:
const touch = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r;
// Point in rectangle:
const inside = (px, py, r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
```
Remove objects with `list = list.filter((o) => !o.dead)` after the loop, not while looping.

## Gravity, jumping and platforms
```js
const GRAVITY = 1800, JUMP = 700;
player.vy += GRAVITY * dt;
player.y += player.vy * dt;
if (player.y + player.h >= groundY) { player.y = groundY - player.h; player.vy = 0; player.onGround = true; }
if (jumpPressed && player.onGround) { player.vy = -JUMP; player.onGround = false; }
// Landing on a platform: only when falling and the feet were above it last frame.
if (player.vy > 0 && prevBottom <= p.y && hit(player, p)) { player.y = p.y - player.h; player.vy = 0; player.onGround = true; }
```

## Game states: start, pause, game over
```js
let mode = "start";   // "start" | "play" | "paused" | "over"
function update(dt) { if (mode !== "play") return; ... }
function draw() { drawWorld(); if (mode !== "play") drawOverlay(mode); }
window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && mode !== "play") { if (mode !== "paused") reset(); mode = "play"; }
  if (e.key === "p") mode = mode === "play" ? "paused" : mode === "paused" ? "play" : mode;
});
```
Keep all changing values in one `state` object made by `reset()` so restarting is easy. Save a high score with localStorage.

## Spawning and randomness
```js
const rand = (min, max) => min + Math.random() * (max - min);
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const pick = (list) => list[Math.floor(Math.random() * list.length)];
spawnTimer -= dt;
if (spawnTimer <= 0) { enemies.push(makeEnemy()); spawnTimer = rand(0.8, 1.6); }
```
Make the game harder over time by lowering the spawn time or raising speeds with elapsed time.

## Sound
```js
const jumpSound = new Audio("jump.wav"); jumpSound.cloneNode().play();  // after a user action
// A beep with no files:
const ac = new AudioContext();
function beep(freq = 440, time = 0.1) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = freq; g.gain.value = 0.1;
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + time);
}
```
Browsers only play sound after the player clicks or presses a key.

## Sharp canvas on high-DPI screens
```js
const dpr = window.devicePixelRatio || 1;
canvas.width = 800 * dpr; canvas.height = 450 * dpr;
canvas.style.width = "800px"; canvas.style.height = "450px";
ctx.scale(dpr, dpr);   // keep drawing in 800 x 450 units
```
For pixel art use `ctx.imageSmoothingEnabled = false` and CSS `image-rendering: pixelated`.

## Tile maps and cameras
```js
const map = ["#########", "#..P....#", "#....#..#", "#########"];  // one string per row
const TILE = 32;
map.forEach((row, ty) => [...row].forEach((c, tx) => { if (c === "#") ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE); }));
const solid = (x, y) => map[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] === "#";
// Camera following the player:
const camX = Math.max(0, player.x - canvas.width / 2);
ctx.save(); ctx.translate(-camX, 0); drawWorld(); ctx.restore(); drawHud();
```
