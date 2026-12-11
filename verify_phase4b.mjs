// verify_phase4b.mjs  –  node verify_phase4b.mjs
import { CONFIG } from './src/config.js';
import { World } from './src/world.js';
import { Stats } from './src/stats.js';
import { EVENT_FAMINE, EVENT_BOOM } from './src/events.js';
import { biomeSummary } from './src/biomes.js';

function run(seed, ticks, extraCfg = {}) {
  const cfg = Object.assign({}, CONFIG, extraCfg);
  const w = new World({ seed, config: cfg });
  const st = new Stats(cfg);
  for (let i = 0; i < ticks; i++) { w.tick(); st.record(w.summary()); }
  return { w, st };
}

// ── 0: Determinism ────────────────────────────────────────────────────────────
const { w: w1a } = run(1, 5000);
const { w: w1b } = run(1, 5000);
const { w: w2  } = run(2, 5000);
const det = w1a.summary().population === w1b.summary().population
         && w1a.summary().predationKills === w1b.summary().predationKills
         && w1a.summary().highestGeneration === w1b.summary().highestGeneration;
const diff = w1a.summary().population !== w2.summary().population
          || w1a.summary().predationKills !== w2.summary().predationKills;
console.log(`Determinism SI=2: seed1×2=${det}  seed2differs=${diff}`);

// ── Save/load continuation ────────────────────────────────────────────────────
{
  const cfg = Object.assign({}, CONFIG);
  const wA = new World({ seed: 1, config: cfg });
  const stA = new Stats(cfg);
  for (let i = 0; i < 2000; i++) { wA.tick(); stA.record(wA.summary()); }

  const snapStr = JSON.stringify(wA.toJSON(stA.ordered()));

  // Continue original
  for (let i = 0; i < 2000; i++) wA.tick();
  const origSum = wA.summary();

  // Restore and continue
  const wLoaded = World.fromJSON(JSON.parse(snapStr));
  for (let i = 0; i < 2000; i++) wLoaded.tick();
  const loadedSum = wLoaded.summary();

  const saveMatch = origSum.population === loadedSum.population
                 && origSum.predationKills === loadedSum.predationKills
                 && origSum.highestGeneration === loadedSum.highestGeneration;
  console.log(`Save/load match: ${saveMatch}`);
  console.log(`  original  pop=${origSum.population} gen=${origSum.highestGeneration} kills=${origSum.predationKills}`);
  console.log(`  loaded    pop=${loadedSum.population} gen=${loadedSum.highestGeneration} kills=${loadedSum.predationKills}`);
}

// ── Famine event shifts sense up / size down ──────────────────────────────────
{
  const cfg = Object.assign({}, CONFIG, { FAMINE_DURATION: 2000 });
  const w = new World({ seed: 1, config: cfg });
  for (let i = 0; i < 3000; i++) w.tick();
  const before = w.summary();

  // Trigger famine
  w.events.trigger(EVENT_FAMINE, w.tickCount);
  for (let i = 0; i < 2000; i++) w.tick();
  const during = w.summary();

  // Let it recover
  for (let i = 0; i < 2000; i++) w.tick();
  const after = w.summary();

  console.log(`\nFamine event (2000 ticks) effect on traits:`);
  console.log(`  Before  sense=${before.avgSense.toFixed(1)} size=${before.avgSize.toFixed(2)} pop=${before.population}`);
  console.log(`  During  sense=${during.avgSense.toFixed(1)} size=${during.avgSize.toFixed(2)} pop=${during.population}`);
  console.log(`  After   sense=${after.avgSense.toFixed(1)}  size=${after.avgSize.toFixed(2)}  pop=${after.population}`);
  const senseUp = during.avgSense > before.avgSense;
  const sizeDown = during.avgSize < before.avgSize;
  console.log(`  Sense rose=${senseUp}  Size fell=${sizeDown}`);
}

// ── Biome per-band averages ───────────────────────────────────────────────────
{
  const cfg = Object.assign({}, CONFIG, { BIOMES_ENABLED: true });
  const w = new World({ seed: 1, config: cfg });
  for (let i = 0; i < 10000; i++) w.tick();
  const bands = biomeSummary(w.organisms, w.width);
  console.log(`\nBiome averages after 10,000 ticks (pop=${w.organisms.length}):`);
  for (const b of bands) {
    console.log(`  ${b.name.padEnd(7)} n=${String(b.count).padStart(4)}  avgSpeed=${b.avgSpeed.toFixed(3)}  avgSize=${b.avgSize.toFixed(3)}`);
  }
  const mudSlower = bands[2].avgSpeed < bands[0].avgSpeed; // Mud vs Lush
  console.log(`  Mud organisms slower than Lush: ${mudSlower}`);
}
