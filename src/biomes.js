// Three vertical bands. All lookups are pure functions of x coordinate.
// No RNG — determinism guaranteed.

export const BIOME_LUSH   = 0; // left third  – food ×2
export const BIOME_PLAINS = 1; // middle third – food ×1
export const BIOME_MUD    = 2; // right third  – food ×0.7, speed ×0.5

const FOOD_MULT  = [2.0, 1.0, 0.7];
const SPEED_MULT = [1.0, 1.0, 0.5];
// Faint background tints (RGBA CSS)
export const BIOME_TINTS = [
  'rgba(100,200,80,0.06)',   // lush – green
  'rgba(220,210,160,0.04)', // plains – wheat
  'rgba(140,100,60,0.08)',  // mud – brown
];
export const BIOME_LABELS = ['Lush', 'Plains', 'Mud'];

/** Biome index (0–2) for x in world of given width. */
export function biomeAt(x, width) {
  const t = x / width;
  if (t < 1 / 3) return BIOME_LUSH;
  if (t < 2 / 3) return BIOME_PLAINS;
  return BIOME_MUD;
}

export function foodMult(biome) { return FOOD_MULT[biome]; }
export function speedMult(biome) { return SPEED_MULT[biome]; }

/**
 * Pick a random x weighted by biome food multiplier.
 * Total weight = 2+1+0.7 = 3.7. Lush gets 2/3.7 of spawns, etc.
 */
const TOTAL_W = FOOD_MULT[0] + FOOD_MULT[1] + FOOD_MULT[2]; // 3.7
export function weightedRandomX(rng, width) {
  const r = rng.random() * TOTAL_W;
  if (r < FOOD_MULT[0])                      return rng.float(0,          width / 3);
  if (r < FOOD_MULT[0] + FOOD_MULT[1])       return rng.float(width / 3,  2 * width / 3);
  return rng.float(2 * width / 3, width);
}

/** Per-biome stats for the inspector/report. */
export function biomeSummary(organisms, width) {
  const counts  = [0, 0, 0];
  const speeds  = [0, 0, 0];
  const sizes   = [0, 0, 0];
  for (const o of organisms) {
    const b = biomeAt(o.x, width);
    counts[b]++;
    speeds[b] += o.traits.speed;
    sizes[b]  += o.traits.size;
  }
  return BIOME_LABELS.map((name, i) => ({
    name,
    count:    counts[i],
    avgSpeed: counts[i] ? speeds[i] / counts[i] : 0,
    avgSize:  counts[i] ? sizes[i]  / counts[i] : 0,
  }));
}
