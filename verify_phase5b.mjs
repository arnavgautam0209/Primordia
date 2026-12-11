// verify_phase5b.mjs  –  node verify_phase5b.mjs
// Phase 5d: variants A (min size pts), B (SPEED_BASE), C (A+B).
import { CONFIG, MP_CONFIG_OVERRIDES } from './src/config.js';
import { World }     from './src/world.js';
import { createRng } from './src/random.js';
import { Organism }  from './src/organism.js';

// ── Core helpers ──────────────────────────────────────────────────────────────
const SPECIES_HUES = [0, 60, 120, 180, 240, 300];
const ORGS = 25;

// budgetToTraits with optional minSizePts clamp (variant A)
function budgetToTraits(budget, cfg, minSizePts = 0) {
  const tr = cfg.TRAITS, thr = tr.reproThreshold;
  const sizePts = Math.max(minSizePts, budget.size);
  return {
    speed:          tr.speed.min  + (budget.speed  / 5) * (tr.speed.max  - tr.speed.min),
    size:           tr.size.min   + (sizePts        / 5) * (tr.size.max   - tr.size.min),
    sense:          tr.sense.min  + (budget.sense   / 5) * (tr.sense.max  - tr.sense.min),
    aggression:     budget.aggression / 5,
    reproThreshold: (thr.min + thr.max) / 2,
  };
}

function spawnSpecies(world, traits, playerId, spawnSeed) {
  const rng = createRng(spawnSeed);
  const zone = { x: rng.float(0, world.width), y: rng.float(0, world.height) };
  for (let i = 0; i < ORGS; i++) {
    const angle = rng.float(0, Math.PI * 2), r = rng.float(0, 80);
    const x = (zone.x + Math.cos(angle) * r + world.width)  % world.width;
    const y = (zone.y + Math.sin(angle) * r + world.height) % world.height;
    const id = world.nextOrganismId++;
    const tSize = (traits.size - world.config.TRAITS.size.min) / (world.config.TRAITS.size.max - world.config.TRAITS.size.min);
    const org = new Organism({ id, speciesId: playerId, x, y,
      energy: world.config.INITIAL_ENERGY, generation: 0, parentId: null,
      traits: { ...traits }, heading: angle, config: world.config });
    org.color = `hsl(${SPECIES_HUES[playerId % 6]},68%,${(74 - tSize * 40).toFixed(1)}%)`;
    world.organisms.push(org);
  }
}

function runMatch(seed, designs, foodRate, extraCfg, minSizePts) {
  const cfg = Object.assign({}, CONFIG, {
    INITIAL_ORGANISMS: 0, INITIAL_FOOD: 150, MAX_POPULATION: 3000,
    FOOD_SPAWN_RATE: foodRate, SENSE_INTERVAL: 2,
  }, extraCfg);
  const world = new World({ seed, config: cfg });
  for (let i = 0; i < designs.length; i++)
    spawnSpecies(world, budgetToTraits(designs[i].budget, cfg, minSizePts), i, seed * 100 + i);
  const MAX_TICKS = 12000;
  for (let t = 0; t < MAX_TICKS; t++) {
    world.tick();
    const alive = new Set(world.organisms.map(o => o.speciesId));
    if (alive.size <= 1) break;
  }
  const counts = new Map();
  for (const o of world.organisms) counts.set(o.speciesId, (counts.get(o.speciesId) || 0) + 1);
  let winner = -1, maxPop = -1;
  for (const [id, pop] of counts) if (pop > maxPop) { maxPop = pop; winner = id; }
  if (world.organisms.length === 0) winner = -1;
  return winner;
}

// Run one full tournament (30 default, 10 famine, 10 plenty)
function tournament(designs, extraCfg, minSizePts = 0) {
  const N = designs.length;
  const wins = { default: Array(N).fill(0), famine: Array(N).fill(0), plenty: Array(N).fill(0) };
  const conditions = [
    { key: 'default', rate: 2,   seeds: 30 },
    { key: 'famine',  rate: 0.3, seeds: 10 },
    { key: 'plenty',  rate: 6,   seeds: 10 },
  ];
  let seed = 1;
  for (const cond of conditions) {
    for (let s = 0; s < cond.seeds; s++, seed++) {
      const w = runMatch(seed, designs, cond.rate, extraCfg, minSizePts);
      if (w >= 0 && w < N) wins[cond.key][w]++;
    }
  }
  return wins;
}

function passes(wins, N) {
  const maxDef = Math.max(...wins.default);
  const famMax = Math.max(...wins.famine);
  const nFamWinners = wins.famine.filter(x => x === famMax && famMax > 0).length;
  const tankPlenty = wins.plenty[1]; // Tank is index 1
  const maxPlenty  = Math.max(...wins.plenty);
  const totalWinners = wins.default.filter(x => x > 0).length
    + wins.famine.filter(x => x > 0).length
    + wins.plenty.filter(x => x > 0).length;
  // Count designs that won at least once overall
  const everWon = new Set();
  for (let i = 0; i < N; i++)
    if (wins.default[i] > 0 || wins.famine[i] > 0 || wins.plenty[i] > 0) everWon.add(i);
  return {
    noDom:       maxDef / 30 <= 0.5,
    tankPlenty:  tankPlenty >= maxPlenty * 0.6,
    splitFamine: nFamWinners >= 2 || famMax <= 4,
    fourWin:     everWon.size >= 4,
    ok: maxDef / 30 <= 0.5 && tankPlenty >= maxPlenty * 0.6
        && (nFamWinners >= 2 || famMax <= 4) && everWon.size >= 4,
  };
}

function summarise(wins, designs) {
  const N = designs.length;
  const maxDef = Math.max(...wins.default);
  const topDefIdx = wins.default.indexOf(maxDef);
  const topFamIdx = wins.famine.indexOf(Math.max(...wins.famine));
  const topPlnIdx = wins.plenty.indexOf(Math.max(...wins.plenty));
  return {
    defLine: designs.map((d,i) => `${d.name}:${wins.default[i]}`).join(' '),
    topDef: `${designs[topDefIdx].name}(${maxDef}/30=${(maxDef/30*100).toFixed(0)}%)`,
    famine: `${designs[topFamIdx].name}(${wins.famine[topFamIdx]}/10)`,
    plenty: `${designs[topPlnIdx].name}(${wins.plenty[topPlnIdx]}/10)`,
  };
}

// ── Single-player guard ───────────────────────────────────────────────────────
{
  const run = (s) => { const w = new World({ seed:s, config:CONFIG }); for (let i=0;i<5000;i++) w.tick(); return w.summary(); };
  const a = run(1), b = run(1);
  console.log(`Single-player det: ${a.population===b.population&&a.predationKills===b.predationKills} | pop=${a.population} kills=${a.predationKills} (expect 383/462)`);
}

// ── Design sets ───────────────────────────────────────────────────────────────
// Original designs (5c baseline, total=10, min size=1pt)
const BASE = [
  { name: 'Sprinter', budget: { speed:5, size:1, sense:2, aggression:2 } },
  { name: 'Tank',     budget: { speed:1, size:5, sense:2, aggression:2 } },
  { name: 'Scout',    budget: { speed:2, size:1, sense:5, aggression:2 } },
  { name: 'Hunter',   budget: { speed:2, size:3, sense:1, aggression:4 } },
  { name: 'Balanced', budget: { speed:3, size:2, sense:3, aggression:2 } },
  { name: 'Grazer',   budget: { speed:2, size:2, sense:5, aggression:1 } },
];

// Variant A designs: min 2pts on size, total 10pts (8 free pts across other traits).
// Remapping: take original non-size budget (sum up to 9), scale to 8, keep ratios.
// Sprinter 5/1→2/2/2: free=8, ratio was spd:sns:agg=5:2:2 → 4:2:2=8 ✓
// Scout    2/1→2/5/2: free=8, ratio was spd:sns:agg=2:5:2 → 2:4:2=8 ✓ (sense loses 1)
// others already have size≥2 so only free budget compresses by 1
const DESIGNS_A = [
  { name: 'Sprinter', budget: { speed:4, size:2, sense:2, aggression:2 } },
  { name: 'Tank',     budget: { speed:1, size:5, sense:2, aggression:2 } },
  { name: 'Scout',    budget: { speed:2, size:2, sense:4, aggression:2 } },
  { name: 'Hunter',   budget: { speed:2, size:3, sense:1, aggression:4 } },
  { name: 'Balanced', budget: { speed:3, size:2, sense:3, aggression:2 } },
  { name: 'Grazer',   budget: { speed:2, size:2, sense:4, aggression:2 } },
];
// Verify all sum to 10 and size>=2
for (const d of DESIGNS_A) {
  const s = Object.values(d.budget).reduce((a,b)=>a+b,0);
  if (s !== 10 || d.budget.size < 2) throw new Error(`Bad design A: ${d.name} sum=${s} size=${d.budget.size}`);
}

const N = BASE.length;

// ── Run baseline (reproduce 5c for reference) ─────────────────────────────────
process.stdout.write('Baseline (5c)...');
const wBase = tournament(BASE, {});
const sBase = summarise(wBase, BASE);
console.log(` done. Top: ${sBase.topDef}`);

// ── Variant A: min size pts=2, same BASE designs remapped ─────────────────────
process.stdout.write('Variant A (minSz=2pts)...');
const wA = tournament(DESIGNS_A, {});
const sA = summarise(wA, DESIGNS_A);
const pA = passes(wA, N);
console.log(` done. Top: ${sA.topDef}`);

// ── Variant B: SPEED_BASE sweep ───────────────────────────────────────────────
const SB_VALUES = [1, 2, 4];
const wB = [], pB = [], sB_arr = [];
for (const sb of SB_VALUES) {
  process.stdout.write(`Variant B sb=${sb}...`);
  const w = tournament(BASE, { MP_SPEED_BASE: sb });
  wB.push(w); pB.push(passes(w, N)); sB_arr.push(summarise(w, BASE));
  console.log(` done. Top: ${sB_arr[sB_arr.length-1].topDef}`);
}

// ── Variant C: best B + A if neither alone passes ────────────────────────────
let wC = null, pC = null, sC = null, bestSB = null;
const aPass = pA.ok;
const bPasses = pB.map(p => p.ok);
const anyBPasses = bPasses.some(Boolean);
if (!aPass || !anyBPasses) {
  // Pick best B by proximity to passing (count criteria met)
  const scores = pB.map(p => [p.noDom,p.tankPlenty,p.splitFamine,p.fourWin].filter(Boolean).length);
  const bestBIdx = scores.indexOf(Math.max(...scores));
  bestSB = SB_VALUES[bestBIdx];
  process.stdout.write(`Variant C (minSz=2pts + sb=${bestSB})...`);
  wC = tournament(DESIGNS_A, { MP_SPEED_BASE: bestSB });
  pC = passes(wC, N);
  sC = summarise(wC, DESIGNS_A);
  console.log(` done. Top: ${sC.topDef}`);
}

// ── Print results table ───────────────────────────────────────────────────────
console.log('\n=== DEFAULT WINS (out of 30) ===');
const W = 10;
const hdr = ['Design', 'Base', 'A(sz≥2)', ...SB_VALUES.map(sb=>`B(sb=${sb})`), ...(wC?['C(A+B)']:[])].map(h=>h.padStart(W)).join(' ');
console.log(hdr); console.log('-'.repeat(hdr.length));
for (let i = 0; i < N; i++) {
  const row = [BASE[i].name, wBase.default[i], wA.default[i],
    ...wB.map(w=>w.default[i]), ...(wC?[wC.default[i]]:[])];
  console.log(row.map(v=>String(v).padStart(W)).join(' '));
}

console.log('\nFamine/Plenty top winners:');
const labels = ['Base', 'A', ...SB_VALUES.map(sb=>`B(${sb})`), ...(wC?['C']:[])];
const summaries = [sBase, sA, ...sB_arr, ...(sC?[sC]:[])];
for (let j = 0; j < labels.length; j++)
  console.log(`  ${labels[j].padEnd(8)} famine=${summaries[j].famine}  plenty=${summaries[j].plenty}`);

console.log('\nPass criteria check (noDom / tankPlenty / splitFamine / 4win):');
const allPasses = [{ p: passes(wBase,N), lbl:'Base' }, { p:pA, lbl:'A' },
  ...pB.map((p,i)=>({p,lbl:`B(${SB_VALUES[i]})`})), ...(pC?[{p:pC,lbl:'C'}]:[])];
for (const {p,lbl} of allPasses)
  console.log(`  ${lbl.padEnd(8)} noDom=${p.noDom} tank=${p.tankPlenty} famine=${p.splitFamine} 4win=${p.fourWin} → ${p.ok?'✓ PASS':'✗'}`);

// ── Verdict ────────────────────────────────────────────────────────────────────
console.log('\n--- Verdict ---');
const passing = allPasses.filter(x=>x.p.ok);
if (passing.length) {
  // Pick lowest-change variant
  const chosen = passing[0];
  console.log(`Chosen: ${chosen.lbl}`);
  if (chosen.lbl === 'A') {
    console.log('Apply: DESIGNS_A (minSizePts=2) in multiplayer budgetToTraits only.');
    Object.assign(MP_CONFIG_OVERRIDES, { MP_SIZE_MIN_PTS: 2, MP_SPEED_BASE: 0 });
  } else if (chosen.lbl.startsWith('B')) {
    const sb = parseInt(chosen.lbl.match(/\d+/)[0]);
    console.log(`Apply: MP_SPEED_BASE=${sb} in MP_CONFIG_OVERRIDES.`);
    Object.assign(MP_CONFIG_OVERRIDES, { MP_SIZE_MIN_PTS: 0, MP_SPEED_BASE: sb });
  } else if (chosen.lbl === 'C') {
    console.log(`Apply: minSizePts=2 + MP_SPEED_BASE=${bestSB} in MP_CONFIG_OVERRIDES.`);
    Object.assign(MP_CONFIG_OVERRIDES, { MP_SIZE_MIN_PTS: 2, MP_SPEED_BASE: bestSB });
  }
  console.log(`Final MP_CONFIG_OVERRIDES: ${JSON.stringify(MP_CONFIG_OVERRIDES)}`);
} else {
  const best = allPasses.length ? allPasses[0]
    : [...allPasses].sort((a,b)=>[a,b].map(x=>[x.p.noDom,x.p.tankPlenty,x.p.splitFamine,x.p.fourWin].filter(Boolean).length).reduce((a,b)=>b-a))[0];
  const scores = allPasses.map(x => [x.p.noDom,x.p.tankPlenty,x.p.splitFamine,x.p.fourWin].filter(Boolean).length);
  const allWithScores = [...allPasses.map((x,i)=>({...x, score:[x.p.noDom,x.p.tankPlenty,x.p.splitFamine,x.p.fourWin].filter(Boolean).length}))];
  const closest = allWithScores.reduce((a,b)=>a.score>=b.score?a:b);
  console.log(`None pass. Closest: ${closest.lbl} (${closest.score}/4 criteria)`);
  console.log('Next lever: add a minimum size floor in trait-to-cost: scale size^3 by max(size,1.5)^3 / size^3');
  console.log('  i.e. set cost = BASE + max(size,1.5)^3 * speed^2 * MCF + sense*SCF');
  console.log('  This costs Sprinter as if it were size 1.5 without changing Tank/Scout/Hunter.');
}
