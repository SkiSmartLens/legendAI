// {{TITLE}}: a small canvas game. The parts to change are in CONFIG, makePlayer, spawnThing,
// update and draw. Everything is plain JavaScript with no libraries, so it runs offline.

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;

const CONFIG = {
  gravity: 1800,      // pixels per second per second
  jumpSpeed: 720,     // pixels per second
  moveSpeed: 280,     // pixels per second
  groundY: H - 60,    // top of the ground
  spawnEvery: 1.4,    // seconds between new things
  thingSpeed: 260,    // how fast things move left
  lives: 3,
};

const keys = {};
let state;

function makePlayer() {
  return { x: 120, y: CONFIG.groundY - 48, w: 48, h: 48, vx: 0, vy: 0, onGround: true, color: "#8b5a2b" };
}

function reset() {
  state = {
    player: makePlayer(),
    things: [],          // obstacles and coins
    score: 0,
    lives: CONFIG.lives,
    spawnTimer: 0,
    paused: false,
    over: false,
    time: 0,
  };
  updateHud();
}

function spawnThing() {
  const coin = Math.random() < 0.4;
  const size = coin ? 24 : 32 + Math.random() * 24;
  state.things.push({
    x: W + size,
    y: coin ? CONFIG.groundY - 120 - Math.random() * 60 : CONFIG.groundY - size,
    w: size,
    h: size,
    coin,
  });
}

function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function updatePlayer(p, dt) {
  const left = keys.ArrowLeft || keys.a;
  const right = keys.ArrowRight || keys.d;
  p.vx = (right ? 1 : 0) - (left ? 1 : 0);
  p.x = Math.max(0, Math.min(W - p.w, p.x + p.vx * CONFIG.moveSpeed * dt));
  if ((keys[" "] || keys.ArrowUp || keys.w) && p.onGround) {
    p.vy = -CONFIG.jumpSpeed;
    p.onGround = false;
  }
  p.vy += CONFIG.gravity * dt;
  p.y += p.vy * dt;
  if (p.y + p.h >= CONFIG.groundY) {
    p.y = CONFIG.groundY - p.h;
    p.vy = 0;
    p.onGround = true;
  }
}

function update(dt) {
  if (state.paused || state.over) return;
  state.time += dt;
  updatePlayer(state.player, dt);
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) {
    spawnThing();
    state.spawnTimer = CONFIG.spawnEvery;
  }
  for (const t of state.things) t.x -= CONFIG.thingSpeed * dt;
  for (const t of state.things) {
    if (t.hit || !overlaps(state.player, t)) continue;
    t.hit = true;
    if (t.coin) {
      state.score += 10;
    } else {
      state.lives -= 1;
      if (state.lives <= 0) state.over = true;
    }
    updateHud();
  }
  state.things = state.things.filter((t) => t.x + t.w > 0 && !t.hit);
}

function drawPlayer(p) {
  ctx.fillStyle = p.color;
  ctx.fillRect(p.x, p.y, p.w, p.h);
  ctx.fillStyle = "#000";
  ctx.fillRect(p.x + p.w - 14, p.y + 10, 6, 6); // eye
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#4caf50";
  ctx.fillRect(0, CONFIG.groundY, W, H - CONFIG.groundY);
  for (const t of state.things) {
    ctx.fillStyle = t.coin ? "#facc15" : "#7f1d1d";
    if (t.coin) {
      ctx.beginPath();
      ctx.arc(t.x + t.w / 2, t.y + t.h / 2, t.w / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(t.x, t.y, t.w, t.h);
    }
  }
  drawPlayer(state.player);
  if (state.paused || state.over) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 36px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(state.over ? "Game over! Press R" : "Paused", W / 2, H / 2);
  }
}

function updateHud() {
  document.getElementById("score").textContent = `Score: ${state.score}`;
  document.getElementById("lives").textContent = `Lives: ${state.lives}`;
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); // seconds, capped so a slow frame can't jump far
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}

window.addEventListener("keydown", (e) => {
  keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = true;
  if (e.key === "p" || e.key === "P") state.paused = !state.paused;
  if (e.key === "r" || e.key === "R") reset();
  if ([" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) e.preventDefault();
});
window.addEventListener("keyup", (e) => {
  keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = false;
});

reset();
requestAnimationFrame(loop);
