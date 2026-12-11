// verify_phase3.mjs  –  node verify_phase3.mjs
// DOM-free: imports only config/random/organism/food/world/spatialGrid.

import { CONFIG } from './src/config.js';
import { World } from './src/world.js';

const TICKS = 10_000;

function run(seedOverride, foodRate) {
  const cfg = Object.assign({}, CONFIG, foodRate != null ? { FOOD_SPAWN_RATE: foodRate } : {});
  const w = new World({ seed: seedOverride, config: cfg });
  const snap0 = w.summary();
  const t0 = performance.now();
  for (let i = 0; i < TICKS; i++) w.tick();
  const ms = performance.now() - t0;
  const s = w.summary();
  return { s, snap0, ms };
}

// ── determinism ──────────────────────────────────────────────────────────────
const r1a = run(1);
const r1b = run(1);
const r2  = run(2);

const samePop  = r1a.s.population === r1b.s.population;
const sameGen  = r1a.s.highestGeneration === r1b.s.highestGeneration;
const sameKill = r1a.s.predationKills === r1b.s.predationKills;
const seed1Det = samePop && sameGen && sameKill;
const seed2Dif = r1a.s.population !== r2.s.population
              || r1a.s.highestGeneration !== r2.s.highestGeneration;

// ── scenarios ─────────────────────────────────────────────────────────────────
const rDefault = r1a;                    // seed 1, rate 2
const rFamine  = run(1, 0.3);           // seed 1, famine
const rPlenty  = run(1, 6);             // seed 1, plenty

// ── perf at 1500 and 3000 orgs ───────────────────────────────────────────────
function timedTick(targetPop) {
  const cfg = Object.assign({}, CONFIG, {
    FOOD_SPAWN_RATE: 10, MAX_FOOD: 2000,
    INITIAL_ORGANISMS: targetPop,
    INITIAL_FOOD: 500,
    MAX_POPULATION: targetPop + 500,
  });
  const w = new World({ seed: 42, config: cfg });
  for (let i=0;i<10;i++) w.tick(); // warmup
  const pop = w.organisms.length;
  const iters = 30;
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) w.tick();
  return { ms: (performance.now() - t0) / iters, pop };
}

// ── print ─────────────────────────────────────────────────────────────────────
function fmt(s, snap0) {
  return {
    pop:   s.population,
    maxGen: s.highestGeneration,
    spdStart: snap0.avgSpeed.toFixed(2),
    spdEnd:   s.avgSpeed.toFixed(2),
    szStart:  snap0.avgSize.toFixed(2),
    szEnd:    s.avgSize.toFixed(2),
    snStart:  snap0.avgSense.toFixed(2),
    snEnd:    s.avgSense.toFixed(2),
    aggStart: snap0.avgAggression.toFixed(2),
    aggEnd:   s.avgAggression.toFixed(2),
    kills:    s.predationKills,
  };
}

const dft = fmt(rDefault.s, rDefault.snap0);
const fam = fmt(rFamine.s,  rFamine.snap0);
const pln = fmt(rPlenty.s,  rPlenty.snap0);

console.log(`\n=== PHASE 3 VERIFICATION (seed 1, ${TICKS.toLocaleString()} ticks) ===\n`);
console.log(`Determinism: seed1×2 identical=${seed1Det}  seed2 differs=${seed2Dif}`);
console.log(`  seed1a pop=${r1a.s.population} gen=${r1a.s.highestGeneration} kills=${r1a.s.predationKills}`);
console.log(`  seed1b pop=${r1b.s.population} gen=${r1b.s.highestGeneration} kills=${r1b.s.predationKills}`);
console.log(`  seed2  pop=${r2.s.population}  gen=${r2.s.highestGeneration} kills=${r2.s.predationKills}`);

const W  = 10;
const header = ['Scenario','pop','maxGen','spd0','spd1','sz0','sz1','sn0','sn1','agg0','agg1','kills'].map(h=>h.padStart(W)).join(' ');
console.log('\n' + header);
console.log('-'.repeat(header.length));

function row(label, d) {
  return [label,d.pop,d.maxGen,d.spdStart,d.spdEnd,d.szStart,d.szEnd,d.snStart,d.snEnd,d.aggStart,d.aggEnd,d.kills].map((v,i)=>String(v).padStart(W)).join(' ');
}
console.log(row('default ', dft));
console.log(row('famine  ', fam));
console.log(row('plenty  ', pln));

const r1500 = timedTick(1500);
const r3000 = timedTick(3000);
console.log(`\nPerf: 1500 orgs (actual ${r1500.pop}) = ${r1500.ms.toFixed(2)} ms/tick  |  3000 orgs (actual ${r3000.pop}) = ${r3000.ms.toFixed(2)} ms/tick`);

// Size collapse check
const sizeFloor = CONFIG.TRAITS.size.min;
const sizeCollapsed = parseFloat(dft.szEnd) < sizeFloor + 0.15;
if (sizeCollapsed) {
  console.log('  Proposed fix: add a size-benefit bonus — give organisms energy equal to');
  console.log('  (size - 0.5) * 0.6 per food eaten, so larger organisms extract more from');
  console.log('  each pellet, making size a genuine selection advantage in food-rich conditions.');
}
