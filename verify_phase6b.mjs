// verify_phase6b.mjs  –  node verify_phase6b.mjs
import { CONFIG, MP_CONFIG_OVERRIDES } from './src/config.js';
import { World }     from './src/world.js';
import { createRng } from './src/random.js';
import { Organism }  from './src/organism.js';

// ── 0. SP guard ───────────────────────────────────────────────────────────────
{
  const w = new World({ seed: 1, config: CONFIG });
  for (let i = 0; i < 5000; i++) w.tick();
  const s = w.summary();
  console.log(`SP: pop=${s.population} kills=${s.predationKills} ${s.population===383&&s.predationKills===462?'✓':'✗ FAIL'}`);
}

// ── 1. Rate-limiter IP-bucket test ────────────────────────────────────────────
{
  const rateLimits = new Map();
  function checkRate(ip) {
    const now = Date.now();
    let e = rateLimits.get(ip);
    if (!e || now > e.resetAt) { e = { count: 0, resetAt: now + 10_000 }; rateLimits.set(ip, e); }
    e.count++;
    return e.count <= 10;
  }
  let ok = true;
  for (let i = 0; i < 10; i++) checkRate('1.2.3.4');
  ok = ok && !checkRate('1.2.3.4');           // 11th from same IP should fail
  ok = ok && checkRate('5.6.7.8');            // different IP still passes
  console.log(`Rate-limiter IP separation: ${ok ? '✓' : '✗'}`);
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const ORGS = 25, SPECIES_HUES = [0,60,120,180,240,300];

// budgetToTraits with optional speed-min and V1b remap flag
function budgetToTraits(b, cfg, { speedMinPts = 0, v1b = false } = {}) {
  const tr = cfg.TRAITS, thr = tr.reproThreshold;
  const sp = Math.max(speedMinPts, b.speed);
  let speed;
  if (v1b) {
    // V1b: speed mapped to [0.8, 5.0] regardless of pts (floored at 0.8)
    speed = 0.8 + (b.speed / 5) * (5.0 - 0.8);
  } else {
    speed = tr.speed.min + (sp / 5) * (tr.speed.max - tr.speed.min);
  }
  return {
    speed,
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
    org.color = `hsl(${SPECIES_HUES[pid%6]},68%,${(74-tS*40).toFixed(1)}%)`;
    world.organisms.push(org);
  }
}

function runMatch(seed, designs, cfg, opts, maxTicks = 12000) {
  const world = new World({ seed, config: cfg });
  for (let i = 0; i < designs.length; i++)
    spawn(world, budgetToTraits(designs[i], cfg, opts), i, seed * 100 + i);
  for (let t = 0; t < maxTicks; t++) {
    world.tick();
    if (new Set(world.organisms.map(o => o.speciesId)).size <= 1) break;
  }
  const counts = new Map();
  for (const o of world.organisms) counts.set(o.speciesId, (counts.get(o.speciesId)||0)+1);
  let winner = -1, mx = -1;
  for (const [id, pop] of counts) if (pop > mx) { mx = pop; winner = id; }
  if (world.organisms.length === 0) winner = -1;
  return winner;
}

// Valid budgets
const ALL = [];
for (let sp = 0; sp <= 5; sp++)
for (let sz = 0; sz <= 5; sz++)
for (let sn = 0; sn <= 5; sn++) {
  const ag = 10 - sp - sz - sn;
  if (ag >= 0 && ag <= 5) ALL.push({ speed: sp, size: sz, sense: sn, aggression: ag });
}
// Valid budgets for V1 (speed >= 1)
const ALL_V1 = ALL.filter(b => b.speed >= 1);

// Match runner: returns per-trait-level win and play counts
function runTournament(matchSeeds, foodRate, extraCfg, opts, pool, maxTicks = 12000) {
  // wins[trait][level] and plays[trait][level]
  const TRAITS = ['speed','size','sense','aggression'];
  const wins  = Object.fromEntries(TRAITS.map(t => [t, Array(6).fill(0)]));
  const plays = Object.fromEntries(TRAITS.map(t => [t, Array(6).fill(0)]));

  const cfg = Object.assign({}, CONFIG, { MP_SPEED_BASE: 2 }, extraCfg, {
    INITIAL_ORGANISMS: 0, INITIAL_FOOD: 150, MAX_POPULATION: 3000,
    FOOD_SPAWN_RATE: foodRate, SENSE_INTERVAL: 2,
  });

  const matchRng = createRng(777 + matchSeeds[0]);
  for (const seed of matchSeeds) {
    // Pick 4 designs
    const idxSet = new Set();
    while (idxSet.size < 4) idxSet.add(Math.floor(matchRng.random() * pool.length));
    const slot = [...idxSet].map(i => pool[i]);

    for (let i = 0; i < slot.length; i++) {
      for (const tr of TRAITS) plays[tr][slot[i][tr]]++;
    }
    const winner = runMatch(seed, slot, cfg, opts, maxTicks);
    if (winner >= 0 && winner < 4) {
      const wb = slot[winner];
      for (const tr of TRAITS) wins[tr][wb[tr]]++;
    }
  }
  return { wins, plays };
}

// Pass check per condition
function checkPass(wins, plays) {
  const TRAITS = ['speed','size','sense','aggression'];
  let minRate = 1, maxRate = 0;
  for (const tr of TRAITS) {
    for (let lv = 0; lv <= 5; lv++) {
      if (plays[tr][lv] < 5) continue; // skip low-sample
      const r = wins[tr][lv] / plays[tr][lv];
      if (r < minRate) minRate = r;
      if (r > maxRate) maxRate = r;
    }
  }
  return { minRate, maxRate, pass: minRate >= 0.15 && maxRate <= 0.35 };
}

// ── Variants config ───────────────────────────────────────────────────────────
const VARIANTS = [
  { label: 'V0',    extraCfg: {},                        opts: {},              pool: ALL },
  { label: 'V1',    extraCfg: {},                        opts: { speedMinPts:1},pool: ALL_V1 },
  { label: 'V1b',   extraCfg: {},                        opts: { v1b: true },   pool: ALL },
  { label: 'V2',    extraCfg: { MP_PRED_COOLDOWN: 5 },   opts: {},              pool: ALL, maxTicks: 8000 },
];

// Run default seeds 1-200 for each variant, famine/plenty 1-50
const defSeeds = Array.from({length:200},(_,i)=>i+1);
const famSeeds = Array.from({length:50}, (_,i)=>i+1);
const plnSeeds = Array.from({length:50}, (_,i)=>i+1);

console.log('\nRunning tournaments (this takes a few minutes)...');
const results = [];
for (const v of VARIANTS) {
  process.stdout.write(`  ${v.label}...`);
  const def = runTournament(defSeeds, 2,   v.extraCfg, v.opts, v.pool, v.maxTicks||12000);
  const fam = runTournament(famSeeds, 0.3, v.extraCfg, v.opts, v.pool, v.maxTicks||12000);
  const pln = runTournament(plnSeeds, 6,   v.extraCfg, v.opts, v.pool, v.maxTicks||12000);
  const { pass: defPass, maxRate: defMax } = checkPass(def.wins, def.plays);
  const { maxRate: famMax } = checkPass(fam.wins, fam.plays);
  const { maxRate: plnMax } = checkPass(pln.wins, pln.plays);
  results.push({ ...v, def, fam, pln, defPass, defMax, famMax, plnMax });
  console.log(` done. defMax=${(defMax*100).toFixed(0)}% famMax=${(famMax*100).toFixed(0)}% plnMax=${(plnMax*100).toFixed(0)}%`);
}

// Best-of-V1-or-V1b + V2
const v1res  = results.find(r => r.label === 'V1');
const v1bres = results.find(r => r.label === 'V1b');
const bestV1 = v1res.defMax <= v1bres.defMax ? 'V1' : 'V1b';
const bestV1opts  = bestV1 === 'V1' ? { speedMinPts: 1 } : { v1b: true };
const bestV1pool  = bestV1 === 'V1' ? ALL_V1 : ALL;
process.stdout.write(`  V3 (${bestV1}+V2)...`);
const v3def = runTournament(defSeeds, 2,   { MP_PRED_COOLDOWN: 5 }, bestV1opts, bestV1pool, 8000);
const v3fam = runTournament(famSeeds, 0.3, { MP_PRED_COOLDOWN: 5 }, bestV1opts, bestV1pool, 8000);
const v3pln = runTournament(plnSeeds, 6,   { MP_PRED_COOLDOWN: 5 }, bestV1opts, bestV1pool, 8000);
const { pass: v3pass, maxRate: v3defMax } = checkPass(v3def.wins, v3def.plays);
const { maxRate: v3famMax } = checkPass(v3fam.wins, v3fam.plays);
const { maxRate: v3plnMax } = checkPass(v3pln.wins, v3pln.plays);
results.push({ label:`V3(${bestV1}+V2)`, def:v3def, fam:v3fam, pln:v3pln, defPass:v3pass, defMax:v3defMax, famMax:v3famMax, plnMax:v3plnMax, extraCfg:{MP_PRED_COOLDOWN:5}, opts:bestV1opts });
console.log(` done. defMax=${(v3defMax*100).toFixed(0)}% famMax=${(v3famMax*100).toFixed(0)}% plnMax=${(v3plnMax*100).toFixed(0)}%`);

// ── Print trait-level win-rate table (default, speed trait only for brevity) ──
const TRAITS_ALL = ['speed','size','sense','aggression'];
console.log('\n=== DEFAULT WIN RATE % BY TRAIT LEVEL (400 matches) ===');
for (const tr of TRAITS_ALL) {
  const hdr = `${tr.padEnd(10)}` + results.map(r => r.label.padStart(12)).join('');
  console.log(hdr);
  for (let lv = 0; lv <= 5; lv++) {
    const row = `  lv=${lv}    ` + results.map(r => {
      const p = r.def.plays[tr][lv];
      if (p < 5) return '    —'.padStart(12);
      return `${(r.def.wins[tr][lv]/p*100).toFixed(0)}%(${p})`.padStart(12);
    }).join('');
    console.log(row);
  }
}

console.log('\n=== PASS CHECK ===');
const passHdr = 'Variant     defMax famMax plnMax PASS?';
console.log(passHdr);
for (const r of results) {
  // Full pass: defMax<=35%, famMax<=55%, plnMax<=55%
  const fullPass = r.defMax <= 0.35 && r.defMax >= 0.0 && r.famMax <= 0.55 && r.plnMax <= 0.55;
  console.log(`${r.label.padEnd(12)}${(r.defMax*100).toFixed(0).padStart(5)}%  ${(r.famMax*100).toFixed(0).padStart(5)}%  ${(r.plnMax*100).toFixed(0).padStart(5)}%  ${fullPass?'✓':'✗'}`);
}

// Choose
const passing = results.filter(r => r.defMax <= 0.35 && r.famMax <= 0.55 && r.plnMax <= 0.55);
const chosen = passing.length ? passing[0]
  : results.reduce((best, r) => r.defMax < best.defMax ? r : best);
console.log(`\nChosen: ${chosen.label} (defMax ${(chosen.defMax*100).toFixed(0)}%)`);

// Apply to MP_CONFIG_OVERRIDES
const finalOverrides = Object.assign({}, MP_CONFIG_OVERRIDES, chosen.extraCfg || {});
if (chosen.opts?.speedMinPts) finalOverrides.MP_SPEED_MIN_PTS = chosen.opts.speedMinPts;
if (chosen.opts?.v1b)         finalOverrides.MP_V1B_SPEED = true;
console.log('Final MP_CONFIG_OVERRIDES:', JSON.stringify(finalOverrides));
