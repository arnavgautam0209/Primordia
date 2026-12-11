import { CONFIG } from './config.js';
import { World } from './world.js';
import { Renderer } from './renderer.js';
import { Stats } from './stats.js';
import { EVENT_FAMINE, EVENT_BOOM } from './events.js';
import { biomeSummary } from './biomes.js';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const canvas         = document.querySelector('#world');
const playButton     = document.querySelector('#play');
const stepButton     = document.querySelector('#step');
const resetButton    = document.querySelector('#reset');
const ffButton       = document.querySelector('#fast-forward');
const speedInput     = document.querySelector('#speed');
const speedReadout   = document.querySelector('#speed-readout');
const seedInput      = document.querySelector('#seed');
const tickReadout    = document.querySelector('#tick');
const popReadout     = document.querySelector('#population');
const foodReadout    = document.querySelector('#food-count');
const foodCapReadout = document.querySelector('#food-cap');
const runningLabel   = document.querySelector('#running-label');
const hud            = document.querySelector('#hud');
const extinctPanel   = document.querySelector('#extinct');
const extinctMsg     = document.querySelector('#extinct-message');
const extinctReset   = document.querySelector('#extinct-reset');
const inspector      = document.querySelector('#inspector');

// Live sliders
const foodRateInput  = document.querySelector('#food-rate');
const foodRateVal    = document.querySelector('#food-rate-val');
const maxFoodInput   = document.querySelector('#max-food');
const maxFoodVal     = document.querySelector('#max-food-val');
const mutRateInput   = document.querySelector('#mut-rate');
const mutRateVal     = document.querySelector('#mut-rate-val');
const mutStrInput    = document.querySelector('#mut-str');
const mutStrVal      = document.querySelector('#mut-str-val');

// Event / season / biome controls
const famineBtn      = document.querySelector('#btn-famine');
const boomBtn        = document.querySelector('#btn-boom');
const randomEvtChk   = document.querySelector('#chk-random-events');
const seasonsChk     = document.querySelector('#chk-seasons');
const biomesChk      = document.querySelector('#chk-biomes');

// Save / load / export
const saveBtn        = document.querySelector('#btn-save');
const loadInput      = document.querySelector('#input-load');
const exportCsvBtn   = document.querySelector('#btn-export-csv');

// ── State ─────────────────────────────────────────────────────────────────────
let world = makeWorld();
let renderer = new Renderer(canvas, world);
let stats = new Stats(world.config);
let running = true;
let ticksPerFrame = 1;
let selectedOrg = null;
let selectedDeadTick = null;

// ── World factory ─────────────────────────────────────────────────────────────
function makeWorld() {
  const seed = readSeed();
  const cfg = Object.assign({}, CONFIG, {
    FOOD_SPAWN_RATE:   parseFloat(foodRateInput  ? foodRateInput.value  : CONFIG.FOOD_SPAWN_RATE),
    MAX_FOOD:          parseInt(maxFoodInput      ? maxFoodInput.value   : CONFIG.MAX_FOOD),
    MUTATION_RATE:     parseFloat(mutRateInput    ? mutRateInput.value   : CONFIG.MUTATION_RATE),
    MUTATION_STRENGTH: parseFloat(mutStrInput     ? mutStrInput.value    : CONFIG.MUTATION_STRENGTH),
    SEASONS_ENABLED:   seasonsChk ? seasonsChk.checked : false,
    BIOMES_ENABLED:    biomesChk  ? biomesChk.checked  : false,
    RANDOM_EVENTS:     randomEvtChk ? randomEvtChk.checked : false,
    MOVE_COST_USES_EFFECTIVE_SPEED: false,
  });
  return new World({ seed, config: cfg });
}

// ── Event band chart plugin ───────────────────────────────────────────────────
// Shades x-axis ranges corresponding to active events.
// Works without any extra CDN dependency.
const eventBandPlugin = {
  id: 'eventBands',
  beforeDraw(chart) {
    if (!chart._eventBands || !chart._eventBands.length) return;
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales.x) return;
    const xScale = scales.x;
    const { top, bottom } = chartArea;
    ctx.save();
    for (const band of chart._eventBands) {
      const x0 = xScale.getPixelForValue(band.startLabel);
      const x1 = xScale.getPixelForValue(band.endLabel);
      if (x1 === undefined || x0 === undefined) continue;
      ctx.fillStyle = band.color;
      ctx.fillRect(Math.min(x0, x1), top, Math.abs(x1 - x0) || 2, bottom - top);
    }
    ctx.restore();
  },
};
Chart.register(eventBandPlugin);
const CHART_DEFAULTS = {
  animation: false,
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: '#a3aa98', boxWidth: 12, font: { size: 11 } } } },
  scales: {
    x: { ticks: { color: '#a3aa98', maxTicksLimit: 6, font: { size: 10 } }, grid: { color: '#2c3328' } },
    y: { ticks: { color: '#a3aa98', maxTicksLimit: 5, font: { size: 10 } }, grid: { color: '#2c3328' } },
  },
};

function mkLine(id, datasets, extraScales = {}) {
  const ctx = document.getElementById(id).getContext('2d');
  return new Chart(ctx, {
    type: 'line',
    data: { labels: [], datasets },
    options: Object.assign({}, CHART_DEFAULTS, {
      scales: Object.assign({}, CHART_DEFAULTS.scales, extraScales),
      elements: { point: { radius: 0 }, line: { borderWidth: 1.5, tension: 0.3 } },
      plugins: Object.assign({}, CHART_DEFAULTS.plugins, {
        annotation: { annotations: {} },
      }),
    }),
  });
}

const chartPop = mkLine('chart-pop', [
  { label: 'Population', borderColor: '#e0a15a', backgroundColor: 'rgba(224,161,90,0.08)', fill: true, data: [] },
  { label: 'Food',       borderColor: '#8fd16a', backgroundColor: 'rgba(143,209,106,0.06)', fill: true, data: [] },
]);

const chartTraits = mkLine('chart-traits', [
  { label: 'Speed',      borderColor: '#e05a5a', data: [] },
  { label: 'Size',       borderColor: '#e0a15a', data: [] },
  { label: 'Sense',      borderColor: '#5ab4e0', data: [] },
  { label: 'Aggression', borderColor: '#c05ae0', data: [] },
], {
  y: { min: 0, max: 1, ticks: { color: '#a3aa98', maxTicksLimit: 5, font: { size: 10 } }, grid: { color: '#2c3328' } },
});

const histCtx = document.getElementById('chart-hist').getContext('2d');
const chartHist = new Chart(histCtx, {
  type: 'bar',
  data: {
    labels: [],
    datasets: [
      { label: 'Speed', backgroundColor: 'rgba(224,90,90,0.65)', data: [] },
      { label: 'Size',  backgroundColor: 'rgba(224,161,90,0.65)', data: [] },
    ],
  },
  options: Object.assign({}, CHART_DEFAULTS, {
    scales: {
      x: { ticks: { color: '#a3aa98', font: { size: 9 } }, grid: { color: '#2c3328' } },
      y: { ticks: { color: '#a3aa98', maxTicksLimit: 5, font: { size: 10 } }, grid: { color: '#2c3328' } },
    },
  }),
});

const MAX_CHART_POINTS = 500;

// Event markers: array of { label, tickLabel, color }
const eventMarkers = [];

function pushSample(sample) {
  const label = sample.tick.toLocaleString();
  const tr = CONFIG.TRAITS;
  const nSpeed = (sample.avgSpeed - tr.speed.min) / (tr.speed.max - tr.speed.min);
  const nSize  = (sample.avgSize  - tr.size.min)  / (tr.size.max  - tr.size.min);
  const nSense = (sample.avgSense - tr.sense.min) / (tr.sense.max - tr.sense.min);
  const nAgg   = sample.avgAggression;

  for (const chart of [chartPop, chartTraits]) {
    chart.data.labels.push(label);
    if (chart.data.labels.length > MAX_CHART_POINTS) {
      chart.data.labels.shift();
      chart.data.datasets.forEach(d => d.data.shift());
    }
  }
  chartPop.data.datasets[0].data.push(sample.population);
  chartPop.data.datasets[1].data.push(sample.food);
  chartTraits.data.datasets[0].data.push(+nSpeed.toFixed(3));
  chartTraits.data.datasets[1].data.push(+nSize.toFixed(3));
  chartTraits.data.datasets[2].data.push(+nSense.toFixed(3));
  chartTraits.data.datasets[3].data.push(+nAgg.toFixed(3));

  // Flush new event log entries as vertical annotations
  flushEventMarkers();

  chartPop.update('none');
  chartTraits.update('none');
}

function flushEventMarkers() {
  const log = world.events.log;
  while (eventMarkers.length < log.length) {
    const entry = log[eventMarkers.length];
    const color = entry.type === EVENT_FAMINE ? 'rgba(216,107,74,0.18)' : 'rgba(143,209,106,0.14)';
    eventMarkers.push({ ...entry, color });
  }
  // Build bands array: pair start→end entries
  const bands = [];
  const pending = new Map(); // type → startLabel
  for (const m of eventMarkers) {
    if (m.action === 'start') {
      pending.set(m.type, m.tick.toLocaleString());
    } else {
      const startLabel = pending.get(m.type);
      if (startLabel) {
        bands.push({ startLabel, endLabel: m.tick.toLocaleString(), color: m.color });
        pending.delete(m.type);
      }
    }
  }
  // Add open bands (event still running): extend to last label
  const labels = chartPop.data.labels;
  for (const [, startLabel] of pending) {
    if (labels.length) {
      const col = eventMarkers.find(m => m.action === 'start' && m.tick.toLocaleString() === startLabel);
      bands.push({ startLabel, endLabel: labels[labels.length - 1], color: col ? col.color : 'rgba(200,200,100,0.15)' });
    }
  }
  chartPop._eventBands = bands;
}

let lastHistMs = 0;
function maybeUpdateHist() {
  const now = performance.now();
  if (now - lastHistMs < 1000) return;
  lastHistMs = now;
  const BINS = 10;
  const tr = CONFIG.TRAITS;
  const speedBins = new Array(BINS).fill(0);
  const sizeBins  = new Array(BINS).fill(0);
  for (const org of world.organisms) {
    const si = Math.min(BINS - 1, Math.floor((org.traits.speed - tr.speed.min) / (tr.speed.max - tr.speed.min) * BINS));
    const zi = Math.min(BINS - 1, Math.floor((org.traits.size  - tr.size.min)  / (tr.size.max  - tr.size.min)  * BINS));
    speedBins[si]++;
    sizeBins[zi]++;
  }
  const labels = [];
  for (let i = 0; i < BINS; i++) {
    const lo = (tr.speed.min + (tr.speed.max - tr.speed.min) * i / BINS).toFixed(1);
    labels.push(lo);
  }
  chartHist.data.labels = labels;
  chartHist.data.datasets[0].data = speedBins;
  chartHist.data.datasets[1].data = sizeBins;
  chartHist.update('none');
}

// ── Inspector ─────────────────────────────────────────────────────────────────
function updateInspector() {
  if (!selectedOrg) { inspector.innerHTML = 'No selection'; return; }
  const alive = world.organisms.includes(selectedOrg);
  if (!alive && selectedDeadTick === null) selectedDeadTick = world.tickCount;
  const o = selectedOrg, t = o.traits, dead = !alive;
  inspector.innerHTML = `
    <strong>#${o.id}</strong> gen ${o.generation} · age ${o.age}<br>
    ${dead ? `<span class="dead-notice">Died at tick ${selectedDeadTick}</span><br>` : ''}
    Energy <strong>${dead ? '—' : o.energy.toFixed(1)}</strong> · children <strong>${o.childrenCount}</strong><br>
    <div class="trait-row"><span>Speed</span><strong>${t.speed.toFixed(3)}</strong></div>
    <div class="trait-row"><span>Size</span><strong>${t.size.toFixed(3)}</strong></div>
    <div class="trait-row"><span>Sense</span><strong>${t.sense.toFixed(1)}</strong></div>
    <div class="trait-row"><span>Aggression</span><strong>${t.aggression.toFixed(3)}</strong></div>
    <div class="trait-row"><span>ReproThreshold</span><strong>${t.reproThreshold.toFixed(1)}</strong></div>
  `;
}

// ── Event wiring ──────────────────────────────────────────────────────────────
playButton.addEventListener('click', toggleRunning);
stepButton.addEventListener('click', stepOnce);
resetButton.addEventListener('click', reset);
extinctReset.addEventListener('click', reset);
ffButton.addEventListener('click', fastForward);

speedInput.addEventListener('input', () => {
  ticksPerFrame = readSpeed();
  speedReadout.textContent = `${ticksPerFrame}×`;
});

foodRateInput.addEventListener('input', () => {
  const v = parseFloat(foodRateInput.value);
  foodRateVal.textContent = v.toFixed(1);
  world.config.FOOD_SPAWN_RATE = v;
});
maxFoodInput.addEventListener('input', () => {
  const v = parseInt(maxFoodInput.value);
  maxFoodVal.textContent = v;
  world.config.MAX_FOOD = v;
  foodCapReadout.textContent = v.toLocaleString();
});
mutRateInput.addEventListener('input', () => {
  const v = parseFloat(mutRateInput.value);
  mutRateVal.textContent = v.toFixed(2);
  world.config.MUTATION_RATE = v;
});
mutStrInput.addEventListener('input', () => {
  const v = parseFloat(mutStrInput.value);
  mutStrVal.textContent = v.toFixed(2);
  world.config.MUTATION_STRENGTH = v;
});

famineBtn && famineBtn.addEventListener('click', () => {
  world.events.trigger(EVENT_FAMINE, world.tickCount);
});
boomBtn && boomBtn.addEventListener('click', () => {
  world.events.trigger(EVENT_BOOM, world.tickCount);
});
randomEvtChk && randomEvtChk.addEventListener('change', () => {
  world.config.RANDOM_EVENTS = randomEvtChk.checked;
});
seasonsChk && seasonsChk.addEventListener('change', () => {
  world.config.SEASONS_ENABLED = seasonsChk.checked;
});
biomesChk && biomesChk.addEventListener('change', () => {
  world.config.BIOMES_ENABLED = biomesChk.checked;
});

// Save
saveBtn && saveBtn.addEventListener('click', () => {
  const data = world.toJSON(stats.ordered());
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `primordia_tick${world.tickCount}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// Load
loadInput && loadInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      const loaded = World.fromJSON(data);
      world = loaded;
      renderer.setWorld(world);
      stats.reset(world.config);
      if (data.stats) {
        // Restore stats buffer
        for (const s of data.stats) stats.record({ ...s, tick: s.tick });
      }
      selectedOrg = null; selectedDeadTick = null;
      world.selectedId = null;
      clearCharts();
      // Replay stats into charts
      for (const s of stats.ordered()) pushSample(s);
      syncPlayButton();
      paint();
    } catch (err) {
      alert('Load failed: ' + err.message);
    }
    loadInput.value = '';
  };
  reader.readAsText(file);
});

// Export CSV
exportCsvBtn && exportCsvBtn.addEventListener('click', () => {
  const rows = stats.ordered();
  if (!rows.length) { alert('No stats yet.'); return; }
  const cols = Object.keys(rows[0]);
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => r[c]).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `primordia_stats_tick${world.tickCount}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'Space')       { e.preventDefault(); toggleRunning(); }
  else if (e.code === 'Period') stepOnce();
  else if (e.code === 'KeyR')   reset();
});

window.addEventListener('resize', () => renderer.resize());

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * world.width;
  const y = ((e.clientY - rect.top)  / rect.height) * world.height;
  let best = null, bestD = Infinity;
  for (const org of world.organisms) {
    let dx = org.x - x, dy = org.y - y;
    if (dx >  world.width  * 0.5) dx -= world.width;
    if (dx < -world.width  * 0.5) dx += world.width;
    if (dy >  world.height * 0.5) dy -= world.height;
    if (dy < -world.height * 0.5) dy += world.height;
    const d = dx*dx + dy*dy;
    const lim = org.radius + 6;
    if (d <= lim*lim && d < bestD) { best = org; bestD = d; }
  }
  selectedOrg = best; selectedDeadTick = null;
  world.selectedId = best ? best.id : null;
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function readSeed() {
  const v = Number(seedInput.value);
  return Number.isFinite(v) ? v >>> 0 : CONFIG.SEED;
}
function readSpeed() {
  const v = Number(speedInput.value);
  return Math.max(1, Math.min(50, Math.round(Number.isFinite(v) ? v : 1)));
}
function clearCharts() {
  for (const chart of [chartPop, chartTraits]) {
    chart.data.labels = [];
    chart.data.datasets.forEach(d => d.data = []);
    chart.update('none');
  }
  chartHist.data.labels = [];
  chartHist.data.datasets.forEach(d => d.data = []);
  chartHist.update('none');
  eventMarkers.length = 0;
  chartPop._eventBands = [];
}

function toggleRunning() {
  if (!running && world.extinctTick !== null) return;
  running = !running;
  syncPlayButton();
}

function stepOnce() {
  running = false;
  if (world.extinctTick === null) {
    world.tick();
    const s = world.summary();
    if (stats.record(s)) pushSample(s);
  }
  syncPlayButton();
  paint();
}

function fastForward() {
  const paused = !running;
  running = false;
  for (let i = 0; i < 1000; i++) {
    world.tick();
    const s = world.summary();
    if (stats.record(s)) pushSample(s);
    if (world.extinctTick !== null) break;
  }
  maybeUpdateHist();
  if (!paused && world.extinctTick === null) running = true;
  syncPlayButton();
  paint();
}

function reset() {
  const wasExtinct = world.extinctTick !== null;
  world = makeWorld();
  renderer.setWorld(world);
  stats.reset(world.config);
  selectedOrg = null; selectedDeadTick = null;
  world.selectedId = null;
  clearCharts();
  if (wasExtinct) running = true;
  syncPlayButton();
  foodCapReadout.textContent = world.config.MAX_FOOD.toLocaleString();
  paint();
}

function syncPlayButton() {
  playButton.textContent = running ? 'Pause' : 'Play';
  if (world.extinctTick !== null) runningLabel.textContent = 'Extinct';
  else runningLabel.textContent = running ? 'Running' : 'Paused';
}

function paint() {
  const s = world.summary();
  renderer.draw();
  tickReadout.textContent  = s.tick.toLocaleString();
  popReadout.textContent   = s.population.toLocaleString();
  foodReadout.textContent  = s.food.toLocaleString();

  const hudLines = [
    `Tick ${s.tick.toLocaleString()}`,
    `Pop  ${s.population.toLocaleString()}`,
    `Food ${s.food.toLocaleString()}`,
    `Gen  ${s.highestGeneration}`,
    `Spd  ${s.avgSpeed.toFixed(2)}  Sz ${s.avgSize.toFixed(2)}`,
    `Sns  ${s.avgSense.toFixed(1)}  Agg ${s.avgAggression.toFixed(2)}`,
    `Kills ${s.predationKills.toLocaleString()}`,
  ];
  if (s.eventLabel) hudLines.push(`⚡ ${s.eventLabel}`);
  if (s.seasonPhase !== null) {
    const phase = s.seasonPhase > 0.33 ? 'Peak' : s.seasonPhase < -0.33 ? 'Trough' : 'Mid';
    hudLines.push(`🌱 Season: ${phase}`);
  }
  hud.textContent = hudLines.join('\n');

  if (s.extinctTick === null) { extinctPanel.hidden = true; }
  else {
    extinctPanel.hidden = false;
    extinctMsg.textContent = `Extinct at tick ${s.extinctTick.toLocaleString()}`;
  }
  updateInspector();
}

// ── Main loop ─────────────────────────────────────────────────────────────────
function frame() {
  if (running) {
    for (let i = 0; i < ticksPerFrame; i++) {
      world.tick();
      const s = world.summary();
      if (stats.record(s)) pushSample(s);
      if (world.extinctTick !== null) { running = false; syncPlayButton(); break; }
    }
    maybeUpdateHist();
  }
  paint();
  requestAnimationFrame(frame);
}

// ── Init ──────────────────────────────────────────────────────────────────────
syncPlayButton();
speedReadout.textContent = `${ticksPerFrame}×`;
foodCapReadout.textContent = world.config.MAX_FOOD.toLocaleString();
foodRateVal.textContent  = world.config.FOOD_SPAWN_RATE.toFixed(1);
maxFoodVal.textContent   = world.config.MAX_FOOD;
mutRateVal.textContent   = world.config.MUTATION_RATE.toFixed(2);
mutStrVal.textContent    = world.config.MUTATION_STRENGTH.toFixed(2);
requestAnimationFrame(frame);
