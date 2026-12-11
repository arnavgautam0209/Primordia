// verify_phase4a.mjs  –  node verify_phase4a.mjs
import { CONFIG } from './src/config.js';
import { World } from './src/world.js';
import { Stats } from './src/stats.js';

// ── Determinism with staggered sensing ───────────────────────────────────────
function run(seed, ticks = 5000, extraCfg = {}) {
  const cfg = Object.assign({}, CONFIG, extraCfg);
  const w = new World({ seed, config: cfg });
  const st = new Stats(cfg);
  for (let i = 0; i < ticks; i++) {
    w.tick();
    st.record(w.summary());
  }
  return { s: w.summary(), samples: st.ordered() };
}

const r1a = run(1);
const r1b = run(1);
const r2  = run(2);
const det = r1a.s.population === r1b.s.population
         && r1a.s.highestGeneration === r1b.s.highestGeneration
         && r1a.s.predationKills === r1b.s.predationKills;
const diff = r1a.s.population !== r2.s.population
          || r1a.s.highestGeneration !== r2.s.highestGeneration;

console.log(`\n=== PHASE 4a VERIFY ===`);
console.log(`Determinism seed1×2=${det}  seed2differs=${diff}`);
console.log(`Stats samples (seed1): ${r1a.samples.length} (expect 250 at interval 20, 5000 ticks)`);
console.log(`Ring buffer cap: add 1200 samples to a fresh Stats…`);
{
  const st2 = new Stats(CONFIG);
  for (let i = 1; i <= 1200; i++) {
    st2.record({ tick: i * CONFIG.STATS_INTERVAL, population: i, food: 0,
      avgSpeed:0, avgSize:0, avgSense:0, avgAggression:0,
      highestGeneration:0, predationKills:0 });
  }
  const ord = st2.ordered();
  console.log(`  After 1200 pushes: ordered length=${ord.length}, first tick=${ord[0].tick}, last tick=${ord[ord.length-1].tick}`);
}

// ── Perf: SENSE_INTERVAL=1 (Phase3) vs SENSE_INTERVAL=2 ─────────────────────
function perf(initialPop, si) {
  const cfg = Object.assign({}, CONFIG, {
    FOOD_SPAWN_RATE: 20, MAX_FOOD: 4000,
    INITIAL_ORGANISMS: initialPop, INITIAL_FOOD: 2000,
    MAX_POPULATION: initialPop + 500, INITIAL_ENERGY: 500,
    SENSE_INTERVAL: si,
    TRAITS: Object.assign({}, CONFIG.TRAITS, { reproThreshold: { min: 200, max: 400 } }),
  });
  const w = new World({ seed: 42, config: cfg });
  for (let i = 0; i < 10; i++) w.tick();
  const pop = w.organisms.length;
  const N = 50;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) w.tick();
  return { ms: (performance.now() - t0) / N, pop };
}

const p1k_before = perf(1000, 1);
const p1k_after  = perf(1000, 2);
const p23k_before = perf(2300, 1);
const p23k_after  = perf(2300, 2);

console.log(`\nPerf comparison (SI=sense_interval):`);
console.log(`  ~1000 orgs  SI=1: ${p1k_before.ms.toFixed(2)}ms (actual ${p1k_before.pop})  SI=2: ${p1k_after.ms.toFixed(2)}ms (actual ${p1k_after.pop})`);
console.log(`  ~2300 orgs  SI=1: ${p23k_before.ms.toFixed(2)}ms (actual ${p23k_before.pop})  SI=2: ${p23k_after.ms.toFixed(2)}ms (actual ${p23k_after.pop})`);

// ── Grid cell size 50 vs 30 ───────────────────────────────────────────────────
function perfGrid(cs) {
  const cfg = Object.assign({}, CONFIG, {
    FOOD_SPAWN_RATE: 20, MAX_FOOD: 4000,
    INITIAL_ORGANISMS: 2300, INITIAL_FOOD: 2000,
    MAX_POPULATION: 2800, INITIAL_ENERGY: 500,
    SENSE_INTERVAL: 2, GRID_CELL_SIZE: cs,
    TRAITS: Object.assign({}, CONFIG.TRAITS, { reproThreshold: { min: 200, max: 400 } }),
  });
  const w = new World({ seed: 42, config: cfg });
  for (let i = 0; i < 10; i++) w.tick();
  const N = 50;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) w.tick();
  return { ms: (performance.now() - t0) / N, pop: w.organisms.length };
}
const g50 = perfGrid(50);
const g30 = perfGrid(30);
console.log(`\nGrid cell: 50px=${g50.ms.toFixed(2)}ms (pop ${g50.pop})  30px=${g30.ms.toFixed(2)}ms (pop ${g30.pop})`);
console.log(`Keep ${g30.ms < g50.ms ? 30 : 50}px.`);
