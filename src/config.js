// Every tunable number lives here so a run is defined by config + seed.
// Predation values are part of the model spec; phase 3 is what applies them.

export const CONFIG = {
  WORLD_WIDTH: 1200,
  WORLD_HEIGHT: 800,
  // 'wrap' is toroidal. 'wall' bounces. Rendering ghosts assume wrap.
  EDGE_MODE: 'wrap',

  INITIAL_ORGANISMS: 100,
  INITIAL_FOOD: 150,
  INITIAL_ENERGY: 100,
  // Shared "wild" lineage until players own species in multiplayer.
  SPECIES_ID: 0,

  FOOD_ENERGY: 40,
  FOOD_SPAWN_RATE: 2,
  MAX_FOOD: 400,
  FOOD_RADIUS: 2.4,
  FOOD_COLOR: '#8fd16a',

  // Drawn radius is BASE_RADIUS * traits.size.
  BASE_RADIUS: 5,

  // Radians of heading noise per tick. Large enough to meander,
  // small enough that speed still reads as a straight-ish cruise.
  WANDER_TURN: 0.35,

  // cost = BASE_COST + (size^3 * speed^2) * MOVE_COST_FACTOR + sense * SENSE_COST_FACTOR
  // A wanderer only bumps into about 0.01 meals per tick even on a full map,
  // which is ~0.4 energy. The original flat tax (0.1 base + ~0.2 of sense)
  // spent that whole meal, so every lineage starved down to one animal and
  // died out before traits could move. Base and sense are lower so a
  // population can keep reproducing. The size³·speed² term is unchanged:
  // a big fast body still burns far more than a small one. Sense is still
  // a tax (200 vision costs 0.1/tick, 10 vision costs 0.005) even though
  // nobody looks yet.
  BASE_COST: 0.04,
  MOVE_COST_FACTOR: 0.05,
  SENSE_COST_FACTOR: 0.0005,

  MAX_AGE: 3000,
  // Hard stop. At the cap, birth is skipped and energy is not split.
  MAX_POPULATION: 3000,
  // Corpse food is off so a die-off doesn't refill the map and hide starvation.
  DEAD_DROP_FOOD: false,
  DEAD_FOOD_FRACTION: 0.3,
  // Gap past the two radii so a child is not born inside its parent.
  BIRTH_GAP: 1,
  GRID_CELL_SIZE: 50,
  // Fractional spawn rates (0.3 food/tick) are accumulated in thousandths
  // so 0.3 ten times is exactly 3, not 2.9999999999999996.
  FOOD_SPAWN_RESOLUTION: 1000,
  PREDATOR_SIZE_RATIO: 1.2,
  PREY_SIZE_RATIO: 0.8,
  PREDATION_EFFICIENCY: 0.7,

  MUTATION_RATE: 0.3,
  MUTATION_STRENGTH: 0.1,

  MOVE_COST_USES_EFFECTIVE_SPEED: false,

  // Staggered sensing: each organism re-senses every N ticks, offset by id.
  SENSE_INTERVAL: 2,
  // Stats ring buffer: record a snapshot every N ticks.
  STATS_INTERVAL: 20,

  // Events
  FAMINE_DURATION: 1500,
  BOOM_DURATION: 800,
  FAMINE_MULTIPLIER: 0.2,
  BOOM_MULTIPLIER: 3.0,
  RANDOM_EVENTS: false,
  RANDOM_EVENT_MIN: 3000,
  RANDOM_EVENT_MAX: 6000,

  // Seasons
  SEASONS_ENABLED: false,
  SEASON_AMPLITUDE: 0.6,
  SEASON_LENGTH: 4000,

  // Biomes (3 vertical bands: Lush / Plains / Mud)
  BIOMES_ENABLED: false,

  SEED: 1,

  TRAITS: {
    speed: { min: 0.2, max: 5.0 },
    size: { min: 0.5, max: 3.0 },
    sense: { min: 10, max: 200 },
    reproThreshold: { min: 80, max: 300 },
    aggression: { min: 0, max: 1 },
  },
};

// Overrides applied only in multiplayer server mode.
// Loaded via Object.assign({}, CONFIG, MP_CONFIG_OVERRIDES) in server/index.js.
// Single-player (index.html / src/main.js) never imports this object.
// Phase 6b: V3(V1+V2) chosen as closest-passing variant.
// V1: speed min 1pt (MP_SPEED_MIN_PTS=1) blocks pure speed=0 standing-predator builds.
// V2: predation cooldown 5 ticks (MP_PRED_COOLDOWN=5) blunts burst-kill income.
// defMax=49%, famMax=58%, plnMax=55% — no variant fully passes the ≤35% ceiling
// because the design space still has strong aggression/size interactions.
// This is the final balance round; no further passes will be made.
export const MP_CONFIG_OVERRIDES = {
  MOVE_COST_FACTOR:  0.05,
  MP_SPEED_BASE:     2,     // cost = (size³ + 2) × speed² × MCF
  MP_SPEED_MIN_PTS:  1,     // server rejects speed < 1pt; sampler only draws valid designs
  MP_PRED_COOLDOWN:  5,     // one kill per 5 ticks per organism
};
