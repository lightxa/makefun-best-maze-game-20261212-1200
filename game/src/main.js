// The Cartographer's Lantern — an original offline maze game.
// Explore three dusk hedge gardens. Gather 3 sun seeds in each to unlock the
// golden gate, chart the map as you walk, dodge the patrol moths, and escape
// against the clock. Keyboard (arrows / WASD) or mouse (click a path tile and
// the cartographer walks the shortest route there). No network, no library.
'use strict';

const W = 1280, H = 720;
const MAZE_X = 26, MAZE_Y = 26, MAZE_W = 884, MAZE_H = 668;
const SIDE_X = 934, SIDE_W = 320;
const DIRS = [
  { dx: 0, dy: -1, wall: 1, opp: 4, name: 'north' },
  { dx: 1, dy: 0, wall: 2, opp: 8, name: 'east' },
  { dx: 0, dy: 1, wall: 4, opp: 1, name: 'south' },
  { dx: -1, dy: 0, wall: 8, opp: 2, name: 'west' },
];
const LEVELS = [
  { name: 'Garden I · The Sunken Court', cols: 15, rows: 11, moths: 2, par: 95, loops: 7 },
  { name: 'Garden II · The Moth Arcade', cols: 19, rows: 13, moths: 3, par: 140, loops: 10 },
  { name: 'Garden III · The Cartographer\'s Deep', cols: 23, rows: 15, moths: 4, par: 190, loops: 14 },
];

// ---------- deterministic random ----------
function makeRng(seed) {
  let a = seed >>> 0 || 1;
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------- maze generation (recursive backtracker + a few loops) ----------
function generateMaze(cols, rows, loops, rng) {
  const walls = new Uint8Array(cols * rows).fill(15);
  const seen = new Uint8Array(cols * rows);
  const stack = [[0, rows - 1]];
  seen[(rows - 1) * cols] = 1;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen[ny * cols + nx];
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rng() * options.length)];
    const nx = x + d.dx, ny = y + d.dy;
    walls[y * cols + x] &= ~d.wall;
    walls[ny * cols + nx] &= ~d.opp;
    seen[ny * cols + nx] = 1;
    stack.push([nx, ny]);
  }
  // Knock out a few extra hedges so the garden has loops, not one forced line.
  for (let i = 0; i < loops; i++) {
    const x = 1 + Math.floor(rng() * (cols - 2));
    const y = 1 + Math.floor(rng() * (rows - 2));
    const d = DIRS[Math.floor(rng() * 4)];
    const nx = x + d.dx, ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    walls[y * cols + x] &= ~d.wall;
    walls[ny * cols + nx] &= ~d.opp;
  }
  return walls;
}

function neighbours(state, x, y) {
  const out = [];
  const w = state.walls[y * state.cols + x];
  for (const d of DIRS) {
    if (w & d.wall) continue;
    const nx = x + d.dx, ny = y + d.dy;
    if (nx >= 0 && ny >= 0 && nx < state.cols && ny < state.rows) out.push([nx, ny]);
  }
  return out;
}

// Breadth-first distances / path. Returns {dist:Int32Array, prev:Int32Array}.
function bfs(state, sx, sy) {
  const dist = new Int32Array(state.cols * state.rows).fill(-1);
  const prev = new Int32Array(state.cols * state.rows).fill(-1);
  const queue = [[sx, sy]];
  dist[sy * state.cols + sx] = 0;
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    for (const [nx, ny] of neighbours(state, x, y)) {
      if (dist[ny * state.cols + nx] !== -1) continue;
      dist[ny * state.cols + nx] = dist[y * state.cols + x] + 1;
      prev[ny * state.cols + nx] = y * state.cols + x;
      queue.push([nx, ny]);
    }
  }
  return { dist, prev };
}
function pathTo(state, sx, sy, tx, ty) {
  const { dist, prev } = bfs(state, sx, sy);
  if (dist[ty * state.cols + tx] < 0) return [];
  const path = [];
  let cur = ty * state.cols + tx;
  while (cur !== -1 && cur !== sy * state.cols + sx) {
    path.push([cur % state.cols, Math.floor(cur / state.cols)]);
    cur = prev[cur];
  }
  return path.reverse();
}

// ---------- game state ----------
const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const baseSeed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 1e9);

const G = {
  screen: 'title', // title | play | paused | clear | done
  level: 0, seed: baseSeed, rng: makeRng(baseSeed),
  cols: 0, rows: 0, walls: null, cell: 40, ox: 0, oy: 0,
  player: { x: 0, y: 0, px: 0, py: 0, fx: 0, fy: 0, tx: 0, ty: 0, t: 1, face: 1 },
  exit: { x: 0, y: 0 }, seeds: [], moths: [],
  explored: null, visited: null, trail: [],
  steps: 0, elapsed: 0, hints: 0, bumps: 0, stings: 0,
  totalTime: 0, totalSteps: 0, totalScore: 0,
  queue: [], held: [], hintPath: [], hintUntil: 0,
  particles: [], message: '', messageUntil: 0, stunUntil: 0,
  now: 0, muted: false, lastScore: 0, lastStars: 0,
};

function loadLevel(index) {
  const cfg = LEVELS[index];
  G.level = index;
  G.rng = makeRng(baseSeed + index * 7919 + 13);
  G.cols = cfg.cols; G.rows = cfg.rows;
  G.walls = generateMaze(cfg.cols, cfg.rows, cfg.loops, G.rng);
  G.cell = Math.min(MAZE_W / cfg.cols, MAZE_H / cfg.rows);
  G.ox = MAZE_X + (MAZE_W - G.cell * cfg.cols) / 2;
  G.oy = MAZE_Y + (MAZE_H - G.cell * cfg.rows) / 2;
  const start = { x: 0, y: cfg.rows - 1 };
  const { dist } = bfs(G, start.x, start.y);
  // Exit: the farthest reachable cell from the start.
  let best = -1; G.exit = { x: cfg.cols - 1, y: 0 };
  for (let y = 0; y < cfg.rows; y++) for (let x = 0; x < cfg.cols; x++) {
    if (dist[y * cfg.cols + x] > best) { best = dist[y * cfg.cols + x]; G.exit = { x, y }; }
  }
  // Sun seeds: far cells, spread apart from each other and from the gate.
  const far = [];
  for (let y = 0; y < cfg.rows; y++) for (let x = 0; x < cfg.cols; x++) {
    const d = dist[y * cfg.cols + x];
    if (d > best * 0.38 && !(x === G.exit.x && y === G.exit.y)) far.push({ x, y, d });
  }
  far.sort((a, b) => b.d - a.d);
  G.seeds = [];
  for (const c of far) {
    if (G.seeds.length >= 3) break;
    if (G.seeds.every((s) => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) >= Math.floor(cfg.cols / 3))) {
      G.seeds.push({ x: c.x, y: c.y, got: false });
    }
  }
  while (G.seeds.length < 3 && far.length) {
    const c = far[Math.floor(G.rng() * far.length)];
    if (!G.seeds.some((s) => s.x === c.x && s.y === c.y)) G.seeds.push({ x: c.x, y: c.y, got: false });
  }
  // Patrol moths start on distant cells and wander the corridors.
  G.moths = [];
  for (let i = 0; i < cfg.moths; i++) {
    const c = far[Math.floor(G.rng() * Math.max(1, far.length))] || { x: cfg.cols - 1, y: cfg.rows - 1 };
    G.moths.push({ x: c.x, y: c.y, px: c.x, py: c.y, fx: c.x, fy: c.y, tx: c.x, ty: c.y, t: 1, wait: G.rng() * 0.6 });
  }
  G.player = { x: start.x, y: start.y, px: start.x, py: start.y, fx: start.x, fy: start.y, tx: start.x, ty: start.y, t: 1, face: 1 };
  G.explored = new Uint8Array(cfg.cols * cfg.rows);
  G.visited = new Uint8Array(cfg.cols * cfg.rows);
  G.trail = [[start.x, start.y]];
  G.steps = 0; G.elapsed = 0; G.hints = 0; G.bumps = 0; G.stings = 0;
  G.queue = []; G.held = []; G.hintPath = []; G.particles = [];
  G.message = ''; G.stunUntil = 0;
  reveal(start.x, start.y);
}

function reveal(x, y) {
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= G.cols || ny >= G.rows) continue;
    if (dx * dx + dy * dy <= 6) G.explored[ny * G.cols + nx] = 1;
  }
  G.visited[y * G.cols + x] = 1;
}
function exploredPct() {
  let n = 0;
  for (const v of G.explored) n += v;
  return Math.round((100 * n) / G.explored.length);
}
function seedsGot() { return G.seeds.filter((s) => s.got).length; }
function gateOpen() { return seedsGot() >= 3; }
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function say(text, seconds = 2.6) { G.message = text; G.messageUntil = G.now + seconds; }

function burst(cx, cy, colour, n = 22) {
  for (let i = 0; i < n; i++) {
    const a = G.rng() * Math.PI * 2, sp = 0.6 + G.rng() * 2.2;
    G.particles.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.7, life: 0.9, colour });
  }
}

function tryStep(dx, dy) {
  const p = G.player;
  if (p.t < 1 || G.now < G.stunUntil) return false;
  const nx = p.x + dx, ny = p.y + dy;
  const dir = DIRS.find((d) => d.dx === dx && d.dy === dy);
  if (!dir || (G.walls[p.y * G.cols + p.x] & dir.wall) || nx < 0 || ny < 0 || nx >= G.cols || ny >= G.rows) {
    if (dir) { G.bumps++; say('A hedge blocks the way ' + dir.name + '.'); tone(120, 0.07, 'triangle', 0.05); }
    return false;
  }
  if (nx === G.exit.x && ny === G.exit.y && !gateOpen()) {
    say('The golden gate is sealed. ' + (3 - seedsGot()) + ' sun seed' + (3 - seedsGot() === 1 ? '' : 's') + ' still missing.');
    tone(180, 0.12, 'sine', 0.06);
    return false;
  }
  p.fx = p.x; p.fy = p.y; p.tx = nx; p.ty = ny; p.t = 0;
  if (dx !== 0) p.face = dx;
  G.steps++;
  return true;
}

function arrive() {
  const p = G.player;
  p.x = p.tx; p.y = p.ty; p.px = p.x; p.py = p.y;
  reveal(p.x, p.y);
  G.trail.push([p.x, p.y]);
  if (G.trail.length > 400) G.trail.shift();
  const seed = G.seeds.find((s) => !s.got && s.x === p.x && s.y === p.y);
  if (seed) {
    seed.got = true;
    burst(p.x + 0.5, p.y + 0.5, '#ffd166', 30);
    tone(880, 0.16, 'sine', 0.09); tone(1320, 0.22, 'sine', 0.07, 0.09);
    say(gateOpen() ? 'Third sun seed! The golden gate swings open — follow the light out.' : 'Sun seed gathered (' + seedsGot() + ' of 3). The map grows brighter.');
  }
  if (p.x === G.exit.x && p.y === G.exit.y && gateOpen()) finishLevel();
}

function finishLevel() {
  const cfg = LEVELS[G.level];
  const timeBonus = Math.max(0, Math.round((cfg.par - G.elapsed) * 4));
  const mapBonus = exploredPct() * 2;
  G.lastScore = 500 + seedsGot() * 150 + timeBonus + mapBonus - G.hints * 40 - G.stings * 30;
  G.lastStars = G.elapsed <= cfg.par && G.hints === 0 ? 3 : G.elapsed <= cfg.par * 1.6 ? 2 : 1;
  G.totalTime += G.elapsed; G.totalSteps += G.steps; G.totalScore += G.lastScore;
  burst(G.exit.x + 0.5, G.exit.y + 0.5, '#ffe9a3', 46);
  [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.24, 'sine', 0.08, i * 0.11));
  G.screen = G.level >= LEVELS.length - 1 ? 'done' : 'clear';
  announce(G.screen === 'done' ? 'All three gardens charted. Total score ' + G.totalScore + '.' : 'Garden escaped in ' + fmtTime(G.elapsed) + '. Score ' + G.lastScore + '.');
}

function useHint() {
  if (G.screen !== 'play') return;
  const targets = gateOpen() ? [G.exit] : G.seeds.filter((s) => !s.got);
  let bestPath = null;
  for (const t of targets) {
    const path = pathTo(G, G.player.x, G.player.y, t.x, t.y);
    if (path.length && (!bestPath || path.length < bestPath.length)) bestPath = path;
  }
  if (!bestPath) return;
  G.hintPath = bestPath;
  G.hintUntil = G.now + 4;
  G.hints++; G.elapsed += 5;
  say('The lantern sketches a golden trail (+5s). Follow the dots.');
  tone(660, 0.14, 'sine', 0.06);
}

function update(dt) {
  G.now += dt;
  for (const pt of G.particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 2.4 * dt; pt.life -= dt; }
  G.particles = G.particles.filter((pt) => pt.life > 0);
  if (G.screen !== 'play') return;
  G.elapsed += dt;
  const p = G.player;
  if (p.t < 1) {
    p.t = Math.min(1, p.t + dt / 0.13);
    const e = p.t * p.t * (3 - 2 * p.t);
    p.px = p.fx + (p.tx - p.fx) * e;
    p.py = p.fy + (p.ty - p.fy) * e;
    if (p.t >= 1) arrive();
  } else if (G.queue.length) {
    const [nx, ny] = G.queue[0];
    if (tryStep(nx - p.x, ny - p.y)) G.queue.shift(); else G.queue = [];
  } else if (G.held.length) {
    const [dx, dy] = G.held[G.held.length - 1];
    tryStep(dx, dy);
  }
  // Moths drift one cell at a time; a sting costs time and brief stun.
  for (const m of G.moths) {
    if (m.t < 1) {
      m.t = Math.min(1, m.t + dt / 0.42);
      m.px = m.fx + (m.tx - m.fx) * m.t;
      m.py = m.fy + (m.ty - m.fy) * m.t;
      if (m.t >= 1) { m.x = m.tx; m.y = m.ty; m.wait = 0.25 + G.rng() * 0.5; }
    } else if ((m.wait -= dt) <= 0) {
      const opts = neighbours(G, m.x, m.y);
      if (opts.length) {
        const [nx, ny] = opts[Math.floor(G.rng() * opts.length)];
        m.fx = m.x; m.fy = m.y; m.tx = nx; m.ty = ny; m.t = 0;
      }
    }
    if (Math.abs(m.px - p.px) < 0.45 && Math.abs(m.py - p.py) < 0.45 && G.now >= G.stunUntil && G.screen === 'play') {
      G.stings++; G.elapsed += 3; G.stunUntil = G.now + 0.9; G.queue = [];
      burst(p.px + 0.5, p.py + 0.5, '#c39bff', 16);
      say('A patrol moth singes the lantern (+3s). Shake it off!');
      tone(240, 0.18, 'sawtooth', 0.045);
    }
  }
}

// ---------- sound (WebAudio, only after a user gesture) ----------
let audio = null;
function ensureAudio() {
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function tone(freq, dur, type = 'sine', gain = 0.06, delay = 0) {
  if (!audio || G.muted) return;
  const t0 = audio.currentTime + delay;
  const osc = audio.createOscillator(), g = audio.createGain();
  osc.type = type; osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}

// ---------- rendering ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
function announce(text) { if (statusEl) statusEl.textContent = text; }

function fitCanvas() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.width = W; canvas.height = H;
  canvas.style.width = Math.floor(W * scale) + 'px';
  canvas.style.height = Math.floor(H * scale) + 'px';
  canvas.style.left = Math.floor((window.innerWidth - W * scale) / 2) + 'px';
  canvas.style.top = Math.floor((window.innerHeight - H * scale) / 2) + 'px';
  canvas.style.position = 'fixed';
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function cellPx(x, y) { return [G.ox + x * G.cell, G.oy + y * G.cell]; }

function drawBackground() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#16233f'); grad.addColorStop(0.55, '#101b31'); grad.addColorStop(1, '#0b1220');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // Dusk stars and a low moon, fixed by hash so frames are stable.
  for (let i = 0; i < 90; i++) {
    const x = hash2(i, 3, 9) * W, y = hash2(i, 7, 9) * H;
    ctx.fillStyle = 'rgba(255,240,200,' + (0.12 + hash2(i, 11, 9) * 0.3) + ')';
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = '#f4e3b2';
  ctx.beginPath(); ctx.arc(1218, 52, 22, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#16233f';
  ctx.beginPath(); ctx.arc(1207, 45, 19, 0, Math.PI * 2); ctx.fill();
  // Garden frame.
  ctx.fillStyle = '#0a101d'; rr(MAZE_X - 10, MAZE_Y - 10, MAZE_W + 20, MAZE_H + 20, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.35)'; ctx.lineWidth = 2; ctx.stroke();
}

function drawMaze() {
  const c = G.cell;
  // Stone court tiles; unexplored ground sits in blue dusk shadow.
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    const [px, py] = cellPx(x, y);
    const seen = G.explored[y * G.cols + x];
    const checker = (x + y) % 2 === 0;
    ctx.fillStyle = seen ? (checker ? '#3d4a63' : '#35425c') : (checker ? '#232f47' : '#1f2a40');
    ctx.fillRect(px, py, c + 1, c + 1);
    if (seen && hash2(x, y, 4) > 0.72) { // tiny court flowers on charted ground
      ctx.fillStyle = hash2(x, y, 5) > 0.5 ? '#e8a2bf' : '#ffd166';
      ctx.beginPath(); ctx.arc(px + c * (0.25 + hash2(x, y, 6) * 0.5), py + c * (0.3 + hash2(x, y, 7) * 0.4), Math.max(1.6, c * 0.045), 0, Math.PI * 2); ctx.fill();
    }
  }
  // Walked trail: faint chalk dots the cartographer leaves behind.
  ctx.fillStyle = 'rgba(255,233,163,0.5)';
  for (const [x, y] of G.trail) {
    const [px, py] = cellPx(x, y);
    ctx.beginPath(); ctx.arc(px + c / 2, py + c / 2, Math.max(1.8, c * 0.055), 0, Math.PI * 2); ctx.fill();
  }
  // Golden hint trail.
  if (G.now < G.hintUntil && G.hintPath.length) {
    G.hintPath.forEach(([x, y], i) => {
      const [px, py] = cellPx(x, y);
      const pulse = 0.55 + 0.35 * Math.sin(G.now * 6 - i * 0.7);
      ctx.fillStyle = 'rgba(255,209,102,' + pulse + ')';
      ctx.beginPath(); ctx.arc(px + c / 2, py + c / 2, Math.max(4, c * 0.17), 0, Math.PI * 2); ctx.fill();
    });
  }
  drawGate();
  for (const s of G.seeds) if (!s.got) drawSeed(s.x, s.y);
  // Hedges: thick rounded strokes with leaf speckle, brighter where charted.
  ctx.lineCap = 'round';
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    const [px, py] = cellPx(x, y);
    const w = G.walls[y * G.cols + x];
    const seen = G.explored[y * G.cols + x];
    ctx.strokeStyle = seen ? '#1f6f4a' : '#173d33';
    ctx.lineWidth = Math.max(5, c * 0.24);
    ctx.beginPath();
    if (w & 1) { ctx.moveTo(px, py); ctx.lineTo(px + c, py); }
    if (w & 2) { ctx.moveTo(px + c, py); ctx.lineTo(px + c, py + c); }
    if (w & 4) { ctx.moveTo(px, py + c); ctx.lineTo(px + c, py + c); }
    if (w & 8) { ctx.moveTo(px, py); ctx.lineTo(px, py + c); }
    ctx.stroke();
    ctx.strokeStyle = seen ? 'rgba(94,199,141,0.75)' : 'rgba(52,110,88,0.5)';
    ctx.lineWidth = Math.max(2, c * 0.07);
    ctx.beginPath();
    if (w & 1) { ctx.moveTo(px + 2, py - 1); ctx.lineTo(px + c - 2, py - 1); }
    if (w & 2) { ctx.moveTo(px + c - 1, py + 2); ctx.lineTo(px + c - 1, py + c - 2); }
    if (w & 4) { ctx.moveTo(px + 2, py + c - 1); ctx.lineTo(px + c - 2, py + c - 1); }
    if (w & 8) { ctx.moveTo(px - 1, py + 2); ctx.lineTo(px - 1, py + c - 2); }
    ctx.stroke();
  }
  for (const m of G.moths) drawMoth(m);
  drawPlayer();
  // Lantern glow over everything nearby.
  const [lx, ly] = cellPx(G.player.px, G.player.py);
  const glow = ctx.createRadialGradient(lx + c / 2, ly + c / 2, c * 0.4, lx + c / 2, ly + c / 2, c * 3.4);
  glow.addColorStop(0, 'rgba(255,209,102,0.16)');
  glow.addColorStop(0.55, 'rgba(255,180,84,0.12)');
  glow.addColorStop(1, 'rgba(255,180,84,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(MAZE_X, MAZE_Y, MAZE_W, MAZE_H);
  for (const pt of G.particles) {
    const [px, py] = cellPx(pt.x, pt.y);
    ctx.globalAlpha = Math.max(0, pt.life);
    ctx.fillStyle = pt.colour;
    ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSeed(x, y) {
  const c = G.cell, [px, py] = cellPx(x, y);
  const cx = px + c / 2, cy = py + c / 2 + Math.sin(G.now * 3 + x) * c * 0.05;
  const r = c * 0.21;
  const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, c * 0.62);
  halo.addColorStop(0, 'rgba(255,209,102,0.75)'); halo.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, c * 0.62, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = Math.max(2, c * 0.05); ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + G.now * 0.7;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r * 1.25, cy + Math.sin(a) * r * 1.25);
    ctx.lineTo(cx + Math.cos(a) * r * 1.75, cy + Math.sin(a) * r * 1.75);
    ctx.stroke();
  }
  ctx.fillStyle = '#ffe9a3'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8930c'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2); ctx.fill();
}

function drawGate() {
  const c = G.cell, [px, py] = cellPx(G.exit.x, G.exit.y);
  const open = gateOpen();
  const cx = px + c / 2, base = py + c * 0.92, top = py + c * 0.08;
  if (open) {
    const beam = ctx.createRadialGradient(cx, py + c / 2, 2, cx, py + c / 2, c * 1.5);
    beam.addColorStop(0, 'rgba(140,255,205,0.65)'); beam.addColorStop(1, 'rgba(140,255,205,0)');
    ctx.fillStyle = beam; ctx.beginPath(); ctx.arc(cx, py + c / 2, c * 1.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = open ? '#8ff0c8' : '#5b6b8c';
  rr(px + c * 0.18, top + c * 0.12, c * 0.64, base - top - c * 0.12, c * 0.3); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = Math.max(3, c * 0.09);
  ctx.beginPath();
  ctx.moveTo(px + c * 0.14, base); ctx.lineTo(px + c * 0.14, py + c * 0.4);
  ctx.quadraticCurveTo(cx, top - c * 0.08, px + c * 0.86, py + c * 0.4);
  ctx.lineTo(px + c * 0.86, base); ctx.stroke();
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.arc(cx, top + c * 0.02, Math.max(3, c * 0.09), 0, Math.PI * 2); ctx.fill();
  if (!open) { // three seed sockets on the sealed door
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < seedsGot() ? '#ffd166' : '#2a3852';
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx + (i - 1) * c * 0.22, py + c * 0.55, Math.max(3, c * 0.085), 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }
  } else {
    ctx.fillStyle = '#0d3b2e';
    ctx.font = '700 ' + Math.round(c * 0.25) + 'px Georgia, serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('EXIT', cx, py + c * 0.55);
  }
}

function drawPlayer() {
  const c = G.cell * 1.28, [px, py] = cellPx(G.player.px, G.player.py);
  const cx = px + c / 2, cy = py + c / 2;
  const bob = G.player.t < 1 ? Math.sin(G.now * 18) * c * 0.03 : Math.sin(G.now * 2.4) * c * 0.015;
  const stunned = G.now < G.stunUntil;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + c * 0.34, c * 0.26, c * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  // Cloak
  ctx.fillStyle = stunned ? '#7a5aa0' : '#35a7c9';
  ctx.beginPath();
  ctx.moveTo(cx, cy - c * 0.38 + bob);
  ctx.quadraticCurveTo(cx + c * 0.34, cy - c * 0.1 + bob, cx + c * 0.27, cy + c * 0.34);
  ctx.lineTo(cx - c * 0.27, cy + c * 0.34);
  ctx.quadraticCurveTo(cx - c * 0.34, cy - c * 0.1 + bob, cx, cy - c * 0.38 + bob);
  ctx.fill();
  // Hood and face
  ctx.fillStyle = '#f2c79b';
  ctx.beginPath(); ctx.arc(cx, cy - c * 0.16 + bob, c * 0.185, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1d5c73';
  ctx.beginPath(); ctx.arc(cx, cy - c * 0.21 + bob, c * 0.21, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  ctx.fillRect(cx - c * 0.21, cy - c * 0.24 + bob, c * 0.42, c * 0.07);
  ctx.fillStyle = '#22304a';
  ctx.beginPath(); ctx.arc(cx + G.player.face * c * 0.06 - c * 0.055, cy - c * 0.14 + bob, Math.max(1.6, c * 0.032), 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + G.player.face * c * 0.06 + c * 0.055, cy - c * 0.14 + bob, Math.max(1.6, c * 0.032), 0, Math.PI * 2); ctx.fill();
  // Scarf
  ctx.fillStyle = '#e4572e';
  rr(cx - c * 0.17, cy - c * 0.02 + bob, c * 0.34, c * 0.1, c * 0.05); ctx.fill();
  // Lantern in hand
  const lx = cx + G.player.face * c * 0.34, ly = cy + c * 0.1 + bob;
  const halo = ctx.createRadialGradient(lx, ly, 1, lx, ly, c * 0.55);
  halo.addColorStop(0, 'rgba(255,220,140,0.9)'); halo.addColorStop(1, 'rgba(255,220,140,0)');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(lx, ly, c * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3a2c14'; ctx.lineWidth = Math.max(1.6, c * 0.04);
  rr(lx - c * 0.085, ly - c * 0.12, c * 0.17, c * 0.24, c * 0.04); ctx.stroke();
  ctx.fillStyle = '#ffd166'; rr(lx - c * 0.06, ly - c * 0.09, c * 0.12, c * 0.18, c * 0.03); ctx.fill();
}

function drawMoth(m) {
  const c = G.cell * 1.25, [px, py] = cellPx(m.px, m.py);
  const cx = px + c / 2, cy = py + c / 2 + Math.sin(G.now * 5 + m.x) * c * 0.05;
  const flap = 0.55 + 0.45 * Math.sin(G.now * 16 + m.y * 2);
  ctx.fillStyle = 'rgba(195,155,255,0.88)';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + side * c * 0.2, cy - c * 0.05, c * 0.21, c * 0.12 * flap + c * 0.03, side * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + side * c * 0.16, cy + c * 0.13, c * 0.15, c * 0.09 * flap + c * 0.02, side * -0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#4a3577';
  ctx.beginPath(); ctx.ellipse(cx, cy, c * 0.09, c * 0.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffe9a3';
  ctx.beginPath(); ctx.arc(cx - c * 0.04, cy - c * 0.15, Math.max(1.4, c * 0.03), 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + c * 0.04, cy - c * 0.15, Math.max(1.4, c * 0.03), 0, Math.PI * 2); ctx.fill();
}

// ---------- sidebar HUD + filling map ----------
const buttons = [];
function drawButton(x, y, w, h, label, action, primary = false) {
  buttons.push({ x, y, w, h, action });
  ctx.fillStyle = primary ? '#e8930c' : '#22345a';
  rr(x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = primary ? '#ffd166' : 'rgba(255,209,102,0.45)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = primary ? '#231703' : '#f4e9cf';
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
}

function drawSidebar() {
  buttons.length = 0;
  ctx.fillStyle = 'rgba(13,22,40,0.92)';
  rr(SIDE_X, MAZE_Y - 10, SIDE_W, MAZE_H + 20, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  const x = SIDE_X + 22, w = SIDE_W - 44;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd166';
  ctx.font = '700 25px Georgia, serif';
  ctx.fillText("The Cartographer's", x, 58);
  ctx.fillText('Lantern', x, 88);
  ctx.fillStyle = '#a9bcd9'; ctx.font = '600 14.5px system-ui, sans-serif';
  ctx.fillText(LEVELS[G.level].name, x, 114);
  // Objective, always readable.
  ctx.fillStyle = '#f4e9cf'; ctx.font = '600 15.5px system-ui, sans-serif';
  const objective = gateOpen() ? 'Gate open — reach the EXIT light!' : 'Gather 3 sun seeds to open the gate.';
  ctx.fillText(objective, x, 142);
  // Seed pips
  for (let i = 0; i < 3; i++) {
    const cx = x + 16 + i * 42, cy = 170;
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
    ctx.fillStyle = i < seedsGot() ? '#ffd166' : 'rgba(255,209,102,0.12)';
    ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = i < seedsGot() ? '#7a4a00' : '#ffd166';
    ctx.font = '700 14px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('✦', cx, cy + 5); ctx.textAlign = 'left';
  }
  ctx.fillStyle = '#a9bcd9'; ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText(seedsGot() + ' / 3 sun seeds', x + 142, 176);
  // Timed and counted run.
  const stats = [
    ['TIME', fmtTime(G.elapsed), 'par ' + fmtTime(LEVELS[G.level].par)],
    ['STEPS', String(G.steps), G.hints + ' hints · ' + G.stings + ' stings'],
    ['MAP CHARTED', exploredPct() + '%', 'fills as you explore'],
  ];
  stats.forEach(([label, value, sub], i) => {
    const y = 204 + i * 62;
    ctx.fillStyle = 'rgba(255,255,255,0.05)'; rr(x, y, w, 52, 10); ctx.fill();
    ctx.fillStyle = '#8fa6c9'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText(label, x + 14, y + 20);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 27px system-ui, sans-serif';
    ctx.fillText(value, x + 14, y + 46);
    ctx.fillStyle = '#a9bcd9'; ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(sub, x + w - 12, y + 42); ctx.textAlign = 'left';
  });
  // Progress bar for the map.
  ctx.fillStyle = 'rgba(255,255,255,0.1)'; rr(x, 396, w, 10, 5); ctx.fill();
  ctx.fillStyle = '#5ec78d'; rr(x, 396, Math.max(10, (w * exploredPct()) / 100), 10, 5); ctx.fill();
  drawMinimap(x, 420, w, 168);
  // Message line
  if (G.message && G.now < G.messageUntil) {
    ctx.fillStyle = 'rgba(255,209,102,0.14)'; rr(x, 598, w, 40, 10); ctx.fill();
    ctx.fillStyle = '#ffe9a3'; ctx.font = '600 13.5px system-ui, sans-serif';
    wrapText(G.message, x + 12, 614, w - 24, 16, 2);
  }
  if (G.screen === 'play') {
    drawButton(x, 646, 86, 38, '❚❚ Pause', 'pause');
    drawButton(x + 96, 646, 86, 38, '✦ Hint +5s', 'hint');
    drawButton(x + 192, 646, 84, 38, '↺ Restart', 'restart');
  } else if (G.screen === 'title') {
    drawButton(x, 646, w, 38, '▶  Start exploring', 'start', true);
  } else if (G.screen === 'paused') {
    drawButton(x, 646, w, 38, '▶  Resume', 'resume', true);
  } else if (G.screen === 'clear') {
    drawButton(x, 646, w, 38, '▶  Next garden', 'next', true);
  } else if (G.screen === 'done') {
    drawButton(x, 646, w, 38, '↺  Play again', 'again', true);
  }
}

function wrapText(text, x, y, maxW, lineH, maxLines) {
  const words = text.split(' ');
  let line = '', lines = 0;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxW && line) {
      ctx.fillText(line.trim(), x, y + lines * lineH);
      lines++; line = '';
      if (lines >= maxLines) return;
    }
    line += word + ' ';
  }
  if (line && lines < maxLines) ctx.fillText(line.trim(), x, y + lines * lineH);
}

function drawMinimap(x, y, w, h) {
  ctx.fillStyle = '#0a1220'; rr(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.4)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = '#8fa6c9'; ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText('CHARTED MAP — fills as you walk', x + 12, y + 20);
  const mw = w - 24, mh = h - 38;
  const cs = Math.min(mw / G.cols, mh / G.rows);
  const ox = x + (w - cs * G.cols) / 2, oy = y + 28 + (mh - cs * G.rows) / 2;
  for (let cy = 0; cy < G.rows; cy++) for (let cx = 0; cx < G.cols; cx++) {
    if (!G.explored[cy * G.cols + cx]) continue;
    ctx.fillStyle = G.visited[cy * G.cols + cx] ? '#8a6d2f' : '#33507a';
    ctx.fillRect(ox + cx * cs, oy + cy * cs, cs - 0.6, cs - 0.6);
  }
  ctx.strokeStyle = 'rgba(94,199,141,0.9)'; ctx.lineWidth = 1.2;
  for (let cy = 0; cy < G.rows; cy++) for (let cx = 0; cx < G.cols; cx++) {
    if (!G.explored[cy * G.cols + cx]) continue;
    const wl = G.walls[cy * G.cols + cx], px = ox + cx * cs, py = oy + cy * cs;
    ctx.beginPath();
    if (wl & 1) { ctx.moveTo(px, py); ctx.lineTo(px + cs, py); }
    if (wl & 2) { ctx.moveTo(px + cs, py); ctx.lineTo(px + cs, py + cs); }
    if (wl & 4) { ctx.moveTo(px, py + cs); ctx.lineTo(px + cs, py + cs); }
    if (wl & 8) { ctx.moveTo(px, py); ctx.lineTo(px, py + cs); }
    ctx.stroke();
  }
  for (const s of G.seeds) {
    if (s.got || !G.explored[s.y * G.cols + s.x]) continue;
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.arc(ox + (s.x + 0.5) * cs, oy + (s.y + 0.5) * cs, 3.4, 0, Math.PI * 2); ctx.fill();
  }
  // The gate is always charted: the way out is worth finding, and marked.
  ctx.fillStyle = gateOpen() ? '#8ff0c8' : '#ffd166';
  ctx.strokeStyle = '#231703'; ctx.lineWidth = 1.4;
  const ex = ox + (G.exit.x + 0.5) * cs, ey = oy + (G.exit.y + 0.5) * cs;
  ctx.beginPath();
  ctx.moveTo(ex, ey - 6); ctx.lineTo(ex + 5.5, ey + 4.5); ctx.lineTo(ex - 5.5, ey + 4.5);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#e4572e'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ox + (G.player.px + 0.5) * cs, oy + (G.player.py + 0.5) * cs, 4.6, 0, Math.PI * 2);
  ctx.fill(); ctx.stroke();
}

// ---------- overlay screens ----------
function panel(w, h) {
  const x = MAZE_X + (MAZE_W - w) / 2, y = MAZE_Y + (MAZE_H - h) / 2;
  ctx.fillStyle = 'rgba(8,14,26,0.88)'; rr(x, y, w, h, 22); ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.65)'; ctx.lineWidth = 2.4; ctx.stroke();
  return [x, y];
}
function centreText(text, y, font, colour) {
  ctx.font = font; ctx.fillStyle = colour; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, MAZE_X + MAZE_W / 2, y);
  ctx.textAlign = 'left';
}

function drawOverlay() {
  if (G.screen === 'play') return;
  if (G.screen === 'title') {
    const [, y] = panel(640, 408);
    centreText('✦  THE CARTOGRAPHER\'S LANTERN  ✦', y + 64, '700 34px Georgia, serif', '#ffd166');
    centreText('Three sunken gardens. One lantern. A map only you can draw.', y + 98, '600 17px system-ui, sans-serif', '#dbe7fa');
    const lines = [
      ['✦', 'Gather 3 glowing sun seeds in each hedge maze'],
      ['⚿', 'They unlock the golden gate — the marked way out'],
      ['▦', 'Your charted map fills in as you explore'],
      ['◷', 'Every run is timed and counted: time, steps, map %'],
      ['🦋', 'Patrol moths singe the lantern: +3 seconds a sting'],
    ];
    lines.forEach(([icon, text], i) => {
      ctx.font = '600 17.5px system-ui, sans-serif'; ctx.fillStyle = '#f4e9cf';
      ctx.fillText(icon + '   ' + text, MAZE_X + MAZE_W / 2 - 252, y + 146 + i * 34);
    });
    centreText('Move:  Arrow keys / WASD   ·   or click any path to walk there', y + 332, '700 16.5px system-ui, sans-serif', '#8ff0c8');
    centreText('H hint (+5s)   ·   P pause   ·   R restart   ·   M mute', y + 360, '600 15px system-ui, sans-serif', '#a9bcd9');
    centreText('Press Enter or click Start exploring', y + 390, '700 16px system-ui, sans-serif', '#ffd166');
  } else if (G.screen === 'paused') {
    const [, y] = panel(460, 220);
    centreText('❚❚  PAUSED', y + 78, '700 36px Georgia, serif', '#ffd166');
    centreText('The lantern waits. ' + fmtTime(G.elapsed) + ' · ' + G.steps + ' steps · map ' + exploredPct() + '%', y + 122, '600 17px system-ui, sans-serif', '#dbe7fa');
    centreText('Press P or click Resume to keep exploring', y + 168, '600 16px system-ui, sans-serif', '#a9bcd9');
  } else if (G.screen === 'clear' || G.screen === 'done') {
    const done = G.screen === 'done';
    const [, y] = panel(600, 400);
    centreText(done ? '☀  THE GARDENS ARE CHARTED  ☀' : '☀  GARDEN ESCAPED  ☀', y + 66, '700 32px Georgia, serif', '#ffd166');
    centreText('★'.repeat(G.lastStars) + '☆'.repeat(3 - G.lastStars), y + 112, '700 40px system-ui, sans-serif', '#ffd166');
    const rows = done
      ? [['Total time', fmtTime(G.totalTime)], ['Total steps', String(G.totalSteps)], ['Final garden', fmtTime(G.elapsed) + ' · ' + G.steps + ' steps'], ['TOTAL SCORE', String(G.totalScore)]]
      : [['Time', fmtTime(G.elapsed) + '  (par ' + fmtTime(LEVELS[G.level].par) + ')'], ['Steps', String(G.steps)], ['Map charted', exploredPct() + '%'], ['Hints / stings', G.hints + ' / ' + G.stings], ['SCORE', String(G.lastScore)]];
    rows.forEach(([k, v], i) => {
      const ry = y + 158 + i * 38;
      ctx.font = '700 16px system-ui, sans-serif'; ctx.fillStyle = '#8fa6c9';
      ctx.fillText(k, MAZE_X + MAZE_W / 2 - 190, ry);
      ctx.font = '800 21px system-ui, sans-serif'; ctx.fillStyle = '#ffffff'; ctx.textAlign = 'right';
      ctx.fillText(v, MAZE_X + MAZE_W / 2 + 190, ry); ctx.textAlign = 'left';
    });
    centreText(done ? 'Every hedge mapped, every gate opened. Press Enter to play again.' : 'The next garden is larger, and its moths are quicker. Press Enter.', y + 372, '600 15.5px system-ui, sans-serif', '#a9bcd9');
  }
}

function draw() {
  drawBackground();
  drawMaze();
  drawSidebar();
  drawOverlay();
}

// ---------- input: keyboard + mouse ----------
function startRun() {
  G.totalTime = 0; G.totalSteps = 0; G.totalScore = 0;
  loadLevel(0);
  G.screen = 'play';
  say('Find the 3 sun seeds. Click a path, or walk with WASD.');
  announce('Garden one. Gather three sun seeds to open the golden gate.');
}
function act(action) {
  ensureAudio();
  if (action === 'start' || action === 'again') startRun();
  else if (action === 'pause' && G.screen === 'play') { G.screen = 'paused'; announce('Paused.'); }
  else if (action === 'resume' && G.screen === 'paused') { G.screen = 'play'; announce('Exploring.'); }
  else if (action === 'hint') useHint();
  else if (action === 'restart' && (G.screen === 'play' || G.screen === 'paused')) {
    loadLevel(G.level); G.screen = 'play'; say('Garden reset. The map is blank again.');
  } else if (action === 'next' && G.screen === 'clear') {
    loadLevel(G.level + 1); G.screen = 'play';
    say(LEVELS[G.level].name + ' — bigger hedges, more moths.');
    announce(LEVELS[G.level].name + '. Gather three sun seeds.');
  }
  tone(520, 0.08, 'sine', 0.05);
}

const KEY_DIRS = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
window.addEventListener('keydown', (ev) => {
  ensureAudio();
  if (KEY_DIRS[ev.code]) {
    ev.preventDefault();
    if (G.screen === 'play' && !ev.repeat) {
      G.queue = [];
      G.held = G.held.filter(([x, y]) => !(x === KEY_DIRS[ev.code][0] && y === KEY_DIRS[ev.code][1]));
      G.held.push(KEY_DIRS[ev.code]);
    }
    return;
  }
  if (ev.code === 'Enter' || ev.code === 'Space') {
    ev.preventDefault();
    if (G.screen === 'title' || G.screen === 'done') act('start');
    else if (G.screen === 'clear') act('next');
    else if (G.screen === 'paused') act('resume');
  } else if (ev.code === 'KeyP' || ev.code === 'Escape') {
    if (G.screen === 'play') act('pause'); else if (G.screen === 'paused') act('resume');
  } else if (ev.code === 'KeyH') useHint();
  else if (ev.code === 'KeyR') act('restart');
  else if (ev.code === 'KeyM') { G.muted = !G.muted; say(G.muted ? 'Sound off.' : 'Sound on.'); }
});
window.addEventListener('keyup', (ev) => {
  if (KEY_DIRS[ev.code]) {
    G.held = G.held.filter(([x, y]) => !(x === KEY_DIRS[ev.code][0] && y === KEY_DIRS[ev.code][1]));
  }
});

canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  const rect = canvas.getBoundingClientRect();
  const mx = ((ev.clientX - rect.left) / rect.width) * W;
  const my = ((ev.clientY - rect.top) / rect.height) * H;
  for (const b of buttons) {
    if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) { act(b.action); return; }
  }
  if (G.screen !== 'play') return;
  const cx = Math.floor((mx - G.ox) / G.cell), cy = Math.floor((my - G.oy) / G.cell);
  if (cx < 0 || cy < 0 || cx >= G.cols || cy >= G.rows) return;
  if (cx === G.exit.x && cy === G.exit.y && !gateOpen()) {
    say('The golden gate is sealed. ' + (3 - seedsGot()) + ' sun seed' + (3 - seedsGot() === 1 ? '' : 's') + ' still missing.');
    return;
  }
  const path = pathTo(G, G.player.x, G.player.y, cx, cy);
  if (path.length) {
    G.queue = path; G.held = [];
    say('Walking the charted route: ' + path.length + ' steps.');
  }
});

// ---------- deterministic screenshot scenes (?shot=start|play|gate|end) ----------
// Each scene plays the real rules: an autopilot walks real BFS routes, gathers
// real seeds and opens the real gate, so every frame is a true render.
function walkPath(path, maxSteps = Infinity) {
  let taken = 0;
  for (const [nx, ny] of path) {
    if (taken >= maxSteps || G.screen !== 'play') break;
    if (!tryStep(nx - G.player.x, ny - G.player.y)) break;
    G.player.t = 1; arrive(); taken++;
    G.elapsed += 1.35; // a human pace, so the clock in the frame is honest
  }
  return taken;
}
function stageShot(name) {
  G.totalTime = 0; G.totalSteps = 0; G.totalScore = 0;
  loadLevel(0);
  G.now = 12.5;
  if (name === 'start') { G.screen = 'title'; return; }
  G.screen = 'play';
  // Walk to the nearest seed, then partway to the next: a run in motion.
  const order = [...G.seeds].sort((a, b) =>
    pathTo(G, G.player.x, G.player.y, a.x, a.y).length - pathTo(G, G.player.x, G.player.y, b.x, b.y).length);
  walkPath(pathTo(G, G.player.x, G.player.y, order[0].x, order[0].y));
  if (name === 'play') {
    walkPath(pathTo(G, G.player.x, G.player.y, order[1].x, order[1].y), 7);
    useHint(); G.elapsed -= 5; G.hints--; // show the trail without faking its cost in the frame
    G.message = 'Sun seed gathered (1 of 3). The charted map fills as you walk.';
    G.messageUntil = G.now + 99;
    return;
  }
  // gate / end: gather every seed for real, then head for the opened gate.
  for (const s of order.slice(1)) walkPath(pathTo(G, G.player.x, G.player.y, s.x, s.y));
  const toGate = pathTo(G, G.player.x, G.player.y, G.exit.x, G.exit.y);
  if (name === 'gate') {
    walkPath(toGate, Math.max(0, toGate.length - 4));
    useHint(); G.elapsed -= 5; G.hints--;
    G.message = 'Third sun seed! The golden gate swings open — follow the light out.';
    G.messageUntil = G.now + 99;
    return;
  }
  walkPath(toGate); // steps through the gate: finishLevel shows the clear panel
}

// ---------- boot + loop ----------
loadLevel(0);
const shot = params.get('shot');
if (shot) {
  stageShot(shot);
  let painted = 0;
  const paint = () => {
    draw();
    if (++painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  };
  requestAnimationFrame(paint);
} else {
  G.screen = 'title';
  announce("The Cartographer's Lantern. Press Enter or click Start exploring.");
  let last = performance.now();
  const frame = (nowMs) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (nowMs - last) / 1000);
    last = nowMs;
    update(dt);
    draw();
  };
  requestAnimationFrame(frame);
}
