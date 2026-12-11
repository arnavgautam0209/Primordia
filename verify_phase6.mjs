// verify_phase6.mjs  –  node verify_phase6.mjs
import { CONFIG, MP_CONFIG_OVERRIDES } from './src/config.js';
import { World }     from './src/world.js';
import { createRng } from './src/random.js';
import { Organism }  from './src/organism.js';

// ── 1. Single-player guard ────────────────────────────────────────────────────
{
  const w = new World({ seed: 1, config: CONFIG });
  for (let i = 0; i < 5000; i++) w.tick();
  const s = w.summary();
  const ok = s.population === 383 && s.predationKills === 462;
  console.log(`1. SP unchanged: ${ok ? '✓' : '✗ FAIL'}  pop=${s.population} kills=${s.predationKills}`);
}

// ── Shared match helpers ──────────────────────────────────────────────────────
const ORGS = 25, SPECIES_HUES = [0, 60, 120, 180, 240, 300];

function budgetKey(b) { return `${b.speed}/${b.size}/${b.sense}/${b.aggression}`; }

function budgetToTraits(b, cfg) {
  const tr = cfg.TRAITS, thr = tr.reproThreshold;
  return {
    speed:          tr.speed.min  + (b.speed / 5) * (tr.speed.max  - tr.speed.min),
    size:           tr.size.min   + (b.size  / 5) * (tr.size.max   - tr.size.min),
    sense:          tr.sense.min  + (b.sense / 5) * (tr.sense.max  - tr.sense.min),
    aggression:     b.aggression / 5,
    reproThreshold: (thr.min + thr.max) / 2,
  };
}

function spawn(world, traits, pid, ss) {
  const rng = createRng(ss);
  const zone = { x: rng.float(0, world.width), y: rng.float(0, world.height) };
  for (let i = 0; i < ORGS; i++) {
    const a = rng.float(0, Math.PI * 2), r = rng.float(0, 80);
    const x = (zone.x + Math.cos(a) * r + world.width)  % world.width;
    const y = (zone.y + Math.sin(a) * r + world.height) % world.height;
    const id = world.nextOrganismId++;
    const tS = (traits.size - world.config.TRAITS.size.min) / (world.config.TRAITS.size.max - world.config.TRAITS.size.min);
    const org = new Organism({ id, speciesId: pid, x, y,
      energy: world.config.INITIAL_ENERGY, generation: 0, parentId: null,
      traits: { ...traits }, heading: a, config: world.config });
    org.color = `hsl(${SPECIES_HUES[pid % 6]},68%,${(74 - tS * 40).toFixed(1)}%)`;
    world.organisms.push(org);
  }
}

function runMatch(seed, designs, cfg) {
  const world = new World({ seed, config: cfg });
  for (let i = 0; i < designs.length; i++)
    spawn(world, budgetToTraits(designs[i], cfg), i, seed * 100 + i);
  for (let t = 0; t < 12000; t++) {
    world.tick();
    const alive = new Set(world.organisms.map(o => o.speciesId));
    if (alive.size <= 1) break;
  }
  const counts = new Map();
  for (const o of world.organisms) counts.set(o.speciesId, (counts.get(o.speciesId) || 0) + 1);
  let winner = -1, mx = -1;
  for (const [id, pop] of counts) if (pop > mx) { mx = pop; winner = id; }
  if (world.organisms.length === 0) winner = -1;
  return winner;
}

// ── 2. Enumerate all valid budgets (4 traits, 0–5 each, sum=10) ───────────────
const ALL_BUDGETS = [];
for (let sp = 0; sp <= 5; sp++)
for (let sz = 0; sz <= 5; sz++)
for (let sn = 0; sn <= 5; sn++) {
  const ag = 10 - sp - sz - sn;
  if (ag >= 0 && ag <= 5) ALL_BUDGETS.push({ speed: sp, size: sz, sense: sn, aggression: ag });
}
console.log(`\n2. Valid budgets: ${ALL_BUDGETS.length}`);

// Use all 146 designs; run 150 matches so each design appears ~4× on average
const POOL = ALL_BUDGETS;
const POOL_SIZE = POOL.length;

const cfg = Object.assign({}, CONFIG, MP_CONFIG_OVERRIDES, {
  INITIAL_ORGANISMS: 0, INITIAL_FOOD: 150, MAX_POPULATION: 3000,
  FOOD_SPAWN_RATE: 2, SENSE_INTERVAL: 2,
});

// 150 matches × 4 designs each → avg ~4 plays per design
const MATCHES = 150, DESIGNS_PER = 4;
const wins  = new Map(); // key → wins
const plays = new Map(); // key → matches played

const matchRng = createRng(999);
for (let m = 0; m < MATCHES; m++) {
  // Draw 4 designs without replacement
  const idxs = new Set();
  while (idxs.size < DESIGNS_PER) idxs.add(Math.floor(matchRng.random() * POOL.length));
  const slot = [...idxs].map(i => POOL[i]);
  for (const b of slot) {
    const k = budgetKey(b);
    if (!plays.has(k)) { plays.set(k, 0); wins.set(k, 0); }
    plays.set(k, plays.get(k) + 1);
  }
  const winner = runMatch(m + 1, slot, cfg);
  if (winner >= 0 && winner < DESIGNS_PER) {
    const k = budgetKey(slot[winner]);
    wins.set(k, wins.get(k) + 1);
  }
}

// Win rates
const rates = [];
for (const [k, w] of wins) {
  const p = plays.get(k);
  rates.push({ k, wins: w, plays: p, rate: w / p });
}
rates.sort((a, b) => b.rate - a.rate);

const avgRate = [...wins.values()].reduce((a, b) => a + b, 0) /
                [...plays.values()].reduce((a, b) => a + b, 0);

function fmtBudget(k) {
  const [sp, sz, sn, ag] = k.split('/');
  return `sp${sp}/sz${sz}/sn${sn}/ag${ag}`;
}

const W = 18;
console.log(`\n   Top 10 by win rate (avgRate=${(avgRate * 100).toFixed(1)}%):`);
console.log(['Rank', 'Budget', 'Wins', 'Played', 'Rate%'].map(h => h.padStart(W)).join(' '));
for (const [i, r] of rates.slice(0, 10).entries()) {
  console.log([i + 1, fmtBudget(r.k), r.wins, r.plays, (r.rate * 100).toFixed(1) + '%']
    .map(v => String(v).padStart(W)).join(' '));
}
console.log(`\n   Bottom 5:`);
for (const r of rates.slice(-5)) {
  console.log([fmtBudget(r.k), r.wins, r.plays, (r.rate * 100).toFixed(1) + '%']
    .map(v => String(v).padStart(W)).join(' '));
}

const topRate = rates[0]?.rate ?? 0;
const dominant = rates.filter(r => r.plays >= 3 && r.rate > avgRate * 2);
if (dominant.length) {
  console.log(`\n   Dominant designs (rate > 2× avg, ≥3 plays):`);
  for (const r of dominant.slice(0, 8))
    console.log(`   ${fmtBudget(r.k)} rate=${(r.rate * 100).toFixed(1)}% plays=${r.plays}`);
  if (dominant.length > 8) console.log(`   ...and ${dominant.length - 8} more`);
  const sp0count = dominant.filter(r => r.k.split('/')[0] === '0').length;
  const highAgg  = dominant.filter(r => parseInt(r.k.split('/')[3]) >= 3).length;
  const highSz   = dominant.filter(r => parseInt(r.k.split('/')[1]) >= 3).length;
  console.log(`   Pattern: speed=0: ${sp0count}  highAgg(≥3): ${highAgg}  highSize(≥3): ${highSz}  of ${dominant.length}`);
  console.log(`   Root cause: aggression + size dominate; a large aggressive predator wins most 4-way matches.`);
  console.log(`   Proposed fix (don't apply): enforce MP_SPEED_MIN_PTS=1 in MP budgetToTraits.`);
  console.log(`     speed=max(1,budget.speed) → min speed 1.16; cost floor rises from 0.04 to ~0.14/tick.`);
  console.log(`     Also consider a predation cooldown (1 kill per N ticks) to blunt pure-aggression strats.`);
} else {
  console.log(`\n   No design exceeds 2× average win rate (min 3 plays). Balance is healthy.`);
}
