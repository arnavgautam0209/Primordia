// Multiplayer client. Runs in the browser only — DOM is intentional here.
// Receives compact snapshots, interpolates positions, draws on canvas.
// Import Socket.IO from server path; fall back to CDN if unavailable.
let io;
try {
  ({ io } = await import('/socket.io/socket.io.esm.min.js'));
} catch {
  ({ io } = await import('https://cdn.socket.io/4.7.5/socket.io.esm.min.js'));
}
const socket = io();

// ── Screen helpers ────────────────────────────────────────────────────────────
const screens = {
  connect: document.getElementById('screen-connect'),
  lobby:   document.getElementById('screen-lobby'),
  game:    document.getElementById('screen-game'),
  end:     document.getElementById('screen-end'),
};
function show(name) {
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
}

// ── State ─────────────────────────────────────────────────────────────────────
let myName = '', myPlayerId = -1, roomCode = '', isHost = false;
const playerRegistry = new Map(); // id → { name, hue }

// Snapshot interpolation (prevMap built on each incoming snapshot)
let currSnap = null;
let prevTime = 0, currTime = 0;

// ── Connect screen ────────────────────────────────────────────────────────────
document.getElementById('btn-create').addEventListener('click', () => {
  const name = document.getElementById('player-name').value.trim() || 'Explorer';
  myName = name;
  socket.emit('create_room', { name }, res => {
    if (res.error) return showErr('connect-error', res.error);
    roomCode = res.code; myPlayerId = res.playerId; isHost = true;
    document.getElementById('room-code-display').textContent = roomCode;
    document.getElementById('btn-start').style.display = 'inline-block';
    show('lobby');
  });
});

document.getElementById('btn-join').addEventListener('click', () => {
  const name = document.getElementById('player-name').value.trim() || 'Explorer';
  const code = document.getElementById('join-code').value.trim().toUpperCase();
  myName = name;
  socket.emit('join_room', { code, name }, res => {
    if (res.error) return showErr('connect-error', res.error);
    roomCode = code; myPlayerId = res.playerId;
    document.getElementById('room-code-display').textContent = roomCode;
    if (res.spectator) { showErr('connect-error', 'Joined as spectator'); }
    show('lobby');
  });
});

// ── Budget sliders ────────────────────────────────────────────────────────────
const BUDGET_TRAITS = ['speed', 'size', 'sense', 'aggression'];
const TRAIT_TOOLTIPS = {
  speed:      'Speed: covers more ground each tick; costs energy²×size³',
  size:       'Size: eat smaller creatures; costs energy cubed; makes you prey to bigger ones',
  sense:      'Sense: detect food/predators farther away; small flat energy tax',
  aggression: 'Aggression: chance to chase and eat prey each tick',
};
const budget = { speed: 3, size: 2, sense: 3, aggression: 2 };
const sliderEls = {};
const valEls    = {};

function buildBudgetSliders() {
  const container = document.getElementById('budget-sliders');
  container.innerHTML = '';
  for (const trait of BUDGET_TRAITS) {
    const row = document.createElement('div');
    row.className = 'budget-row';
    const lbl = document.createElement('label');
    lbl.textContent = trait[0].toUpperCase() + trait.slice(1);
    lbl.title = TRAIT_TOOLTIPS[trait];
    const tip = document.createElement('span');
    tip.style.cssText = 'display:block;font-size:10px;color:#a3aa98;margin-top:1px;text-transform:none;letter-spacing:0';
    tip.textContent = TRAIT_TOOLTIPS[trait];
    const slider = document.createElement('input');
    slider.type = 'range'; slider.min = 0; slider.max = 5; slider.step = 1;
    slider.value = budget[trait];
    const val = document.createElement('span');
    val.className = 'budget-val';
    val.textContent = budget[trait];
    slider.addEventListener('input', () => {
      const old = budget[trait];
      const nw = parseInt(slider.value);
      const remaining = 10 - Object.values(budget).reduce((a,b)=>a+b,0) + old;
      const clamped = Math.min(nw, remaining);
      budget[trait] = clamped;
      slider.value = clamped;
      val.textContent = clamped;
      document.getElementById('budget-remaining').textContent = 10 - Object.values(budget).reduce((a,b)=>a+b,0);
    });
    sliderEls[trait] = slider; valEls[trait] = val;
    row.appendChild(lbl); row.appendChild(tip); row.appendChild(slider); row.appendChild(val);
    container.appendChild(row);
  }
}
buildBudgetSliders();

// Randomize button
const btnRand = document.getElementById('btn-randomize');
btnRand && btnRand.addEventListener('click', () => {
  // Random integers summing to 10, each 0–5
  let rem = 10;
  const keys = [...BUDGET_TRAITS];
  for (let i = 0; i < keys.length; i++) {
    const max = Math.min(5, rem - (keys.length - i - 1));
    const min = Math.max(0, rem - (keys.length - i - 1) * 5);
    budget[keys[i]] = min + Math.floor(Math.random() * (max - min + 1));
    rem -= budget[keys[i]];
  }
  // Rebuild sliders to reflect new values
  buildBudgetSliders();
});

document.getElementById('btn-ready').addEventListener('click', () => {
  socket.emit('submit_budget', { budget: { ...budget } }, res => {
    if (res.error) return showErr('lobby-error', res.error);
    document.getElementById('btn-ready').textContent = 'Waiting…';
  });
});

document.getElementById('btn-start').addEventListener('click', () => {
  socket.emit('start_match', {}, res => {
    if (res?.error) showErr('lobby-error', res.error);
  });
});

// ── Socket events ─────────────────────────────────────────────────────────────
socket.on('lobby', state => {
  for (const p of state.players) playerRegistry.set(p.id, { name: p.name, hue: p.hue });
  renderPlayerList(state);
  if (state.hostId === socket.id) {
    document.getElementById('btn-start').style.display = 'inline-block';
  }
});

socket.on('match_start', () => {
  show('game');
  initCanvas();
  requestAnimationFrame(renderLoop);
});

// Map from id → prev org, rebuilt once when a new snapshot arrives
let prevMap = new Map();
let _snapCount = 0;

socket.on('snap', (buf) => {
  let ab;
  if (buf instanceof ArrayBuffer) {
    ab = buf;
  } else if (buf?.buffer instanceof ArrayBuffer) {
    // Node Buffer or typed array delivered by Socket.IO
    ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  } else {
    console.error('[snap] unexpected type:', buf?.constructor?.name, buf);
    return;
  }

  let parsed;
  try {
    parsed = parseSnapshot(ab);
  } catch (e) {
    console.error('[parseSnapshot]', e, 'bufType:', buf?.constructor?.name, 'byteLength:', ab?.byteLength);
    return;
  }

  _snapCount++;
  if (_snapCount === 1 || _snapCount % 100 === 0) {
    console.log('[snap]', buf?.constructor?.name, ab.byteLength, 'orgs:', parsed.orgs.length, 'count:', _snapCount);
  }

  if (currSnap) {
    prevMap = new Map(currSnap.orgs.map(o => [o.id, o]));
  }
  prevTime = currTime;
  currSnap = parsed;
  currTime = performance.now();
});

socket.on('server_error', ({ message }) => {
  console.error('[server_error]', message);
});

socket.on('connect_error', (err) => {
  console.error('[connect_error]', err.message);
});

socket.on('disconnect', (reason) => {
  console.error('[disconnect]', reason);
});
  const el = document.getElementById('ext-list');
  const div = document.createElement('div');
  div.textContent = `💀 ${name} @ tick ${tick}`;
  el.prepend(div);
});

socket.on('match_end', result => {
  renderEndScreen(result);
  show('end');
});

// ── Canvas / rendering ────────────────────────────────────────────────────────
const WORLD_W = 1200, WORLD_H = 800;
let canvas, ctx;

function initCanvas() {
  canvas = document.getElementById('mp-world');
  ctx = canvas.getContext('2d');
}

function parseSnapshot(buf) {
  const dv = new DataView(buf);
  const tick = dv.getUint32(0, true);
  const n    = dv.getUint16(4, true);
  const HEADER = 6, PER_ORG = 11;
  const orgs = new Array(n);
  for (let i = 0; i < n; i++) {
    const off = HEADER + i * PER_ORG;
    orgs[i] = {
      id:        dv.getUint32(off,     true),
      x:         dv.getUint16(off + 4, true) / 65535 * WORLD_W,
      y:         dv.getUint16(off + 6, true) / 65535 * WORLD_H,
      size:      dv.getUint16(off + 8, true) / 1000,
      speciesId: dv.getUint8 (off + 10),
    };
  }
  return { tick, orgs };
}

// Map from id → prev x,y for interpolation
const orgPrev = new Map();

function renderLoop(now) {
  requestAnimationFrame(renderLoop);
  if (!currSnap || !ctx) return;

  // Interpolation factor 0–1 based on time since last snapshot
  const snapInterval = 1000 / 10; // 10 snaps/s = 100ms
  const t = Math.min(1, (now - currTime) / snapInterval);

  ctx.clearRect(0, 0, WORLD_W, WORLD_H);
  ctx.fillStyle = '#141815';
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  const orgs = currSnap.orgs;
  for (const org of orgs) {
    const prev = prevMap.get(org.id);
    const x = prev ? prev.x + (org.x - prev.x) * t : org.x;
    const y = prev ? prev.y + (org.y - prev.y) * t : org.y;
    const r = 5 * org.size;
    const species = playerRegistry.get(org.speciesId);
    const hue = species ? species.hue : 0;
    const tSize = Math.min(1, Math.max(0, (org.size - 0.5) / 2.5));
    const lightness = 74 - tSize * 40;
    ctx.fillStyle = `hsl(${hue},68%,${lightness.toFixed(0)}%)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // HUD
  updateHud(currSnap);
  updateLeaderboard(currSnap);
}

function updateHud(snap) {
  const hud = document.getElementById('mp-hud');
  if (!hud) return;
  const counts = new Map();
  for (const o of snap.orgs) counts.set(o.speciesId, (counts.get(o.speciesId) || 0) + 1);
  hud.textContent = `Tick ${snap.tick} · ${snap.orgs.length} organisms`;
}

function updateLeaderboard(snap) {
  const counts = new Map();
  for (const o of snap.orgs) counts.set(o.speciesId, (counts.get(o.speciesId) || 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const el = document.getElementById('leaderboard');
  el.innerHTML = '';
  for (const [id, pop] of sorted) {
    const p = playerRegistry.get(id) || { name: `Species ${id}`, hue: 0 };
    const row = document.createElement('div');
    row.className = 'lb-row';
    row.innerHTML = `<div class="swatch" style="background:hsl(${p.hue},68%,55%)"></div>
      <span>${p.name}</span><span class="lb-pop">${pop}</span>`;
    el.appendChild(row);
  }
}

// ── End screen ────────────────────────────────────────────────────────────────
function renderEndScreen(result) {
  const winner = playerRegistry.get(result.winner);
  document.getElementById('end-title').textContent =
    result.winner != null ? `${winner?.name ?? 'Unknown'} wins!` : 'Everyone extinct';
  document.getElementById('end-sub').textContent =
    result.timeUp ? `Time limit reached at tick ${result.tick}` : `Last lineage standing at tick ${result.tick}`;

  // Rankings
  const rankEl = document.getElementById('end-rankings');
  rankEl.innerHTML = '';
  const survived = new Set(Object.keys(result.traitSummary).filter(id => result.traitSummary[id].count > 0).map(Number));
  const allIds = [...playerRegistry.keys()];
  const sorted = allIds.sort((a, b) => {
    const ac = result.traitSummary[a]?.count ?? 0;
    const bc = result.traitSummary[b]?.count ?? 0;
    return bc - ac;
  });
  sorted.forEach((id, rank) => {
    const p = playerRegistry.get(id);
    const div = document.createElement('div');
    div.className = 'player-row';
    div.innerHTML = `<span style="color:var(--muted)">#${rank+1}</span>
      <div class="swatch" style="background:hsl(${p?.hue??0},68%,55%)"></div>
      <span>${p?.name??'?'}</span>
      <span class="ready-badge ${survived.has(id)?'yes':''}" style="margin-left:auto">${survived.has(id)?'Survived':'Extinct'}</span>`;
    rankEl.appendChild(div);
  });

  // Population over time chart
  if (result.popHistory && result.popHistory.length) {
    const popCtx = document.getElementById('end-pop-chart')?.getContext('2d');
    if (popCtx) {
      const labels = result.popHistory.map(s => s.tick);
      const datasets = [...playerRegistry.entries()].map(([id, p]) => ({
        label: p.name,
        borderColor: `hsl(${p.hue},68%,55%)`,
        backgroundColor: 'transparent',
        borderWidth: 1.5,
        pointRadius: 0,
        data: result.popHistory.map(s => s.counts[id] || 0),
      }));
      new Chart(popCtx, {
        type: 'line',
        data: { labels, datasets },
        options: {
          animation: false, responsive: true, maintainAspectRatio: false,
          plugins: { legend: { labels: { color: '#a3aa98', boxWidth: 10, font: { size: 10 } } } },
          scales: {
            x: { ticks: { color: '#a3aa98', maxTicksLimit: 6, font: { size: 9 } }, grid: { color: '#2c3328' } },
            y: { ticks: { color: '#a3aa98', maxTicksLimit: 5, font: { size: 9 } }, grid: { color: '#2c3328' } },
          },
        },
      });
    }
  }
  // Trait table
  const tbody = document.getElementById('end-traits');
  tbody.innerHTML = '';
  for (const id of sorted) {
    const p = playerRegistry.get(id);
    const tr = result.traitSummary[id];
    if (!tr) continue;
    const row = document.createElement('tr');
    row.innerHTML = `<td><span style="color:hsl(${p?.hue??0},68%,55%)">${p?.name??'?'}</span></td>
      <td>${tr.avgSpeed.toFixed(2)}</td><td>${tr.avgSize.toFixed(2)}</td>
      <td>${tr.avgSense.toFixed(1)}</td><td>${tr.avgAggression.toFixed(2)}</td>
      <td>${tr.count}</td>`;
    tbody.appendChild(row);
  }
}

function renderPlayerList(state) {
  const el = document.getElementById('player-list');
  el.innerHTML = '';
  for (const p of state.players) {
    const row = document.createElement('div');
    row.className = 'player-row';
    row.innerHTML = `<div class="swatch" style="background:hsl(${p.hue},68%,55%)"></div>
      <span>${p.name}${p.disconnected?' (disconnected)':''}</span>
      <span class="ready-badge ${p.ready?'yes':''}">${p.ready?'Ready':'Not ready'}</span>`;
    el.appendChild(row);
  }
}

function showErr(id, msg) {
  const el = document.getElementById(id);
  if (el) { el.textContent = msg; setTimeout(() => { el.textContent = ''; }, 4000); }
}
