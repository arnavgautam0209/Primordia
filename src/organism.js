// A blob. Traits are copied on birth so a child never shares its parent's object.

export function randomTraits(rng, config) {
  const traits = {};
  for (const [name, range] of Object.entries(config.TRAITS)) {
    traits[name] = rng.float(range.min, range.max);
  }
  return traits;
}

export function clampTrait(name, value, config) {
  const range = config.TRAITS[name];
  return Math.max(range.min, Math.min(range.max, value));
}

// Each trait rolls independently. A miss still consumes one random number,
// so the stream stays aligned for a given parent order.
export function inheritTraits(parentTraits, rng, config) {
  const traits = {};
  for (const name of Object.keys(config.TRAITS)) {
    let value = parentTraits[name];
    if (rng.chance(config.MUTATION_RATE)) {
      value *= 1 + rng.gaussian(0, config.MUTATION_STRENGTH);
      value = clampTrait(name, value, config);
    }
    traits[name] = value;
  }
  return traits;
}

// Hue tracks speed (cool = slow, warm = fast). Lightness tracks size
// (small = pale, large = dark) so a glance shows who is evolving.
export function colorFromTraits(traits, config) {
  const speedRange = config.TRAITS.speed;
  const sizeRange = config.TRAITS.size;
  const tSpeed = (traits.speed - speedRange.min) / (speedRange.max - speedRange.min);
  const tSize = (traits.size - sizeRange.min) / (sizeRange.max - sizeRange.min);
  const hue = 208 - tSpeed * 208;
  const lightness = 74 - tSize * 40;
  return `hsl(${hue.toFixed(1)}, 68%, ${lightness.toFixed(1)}%)`;
}

export class Organism {
  constructor({
    id,
    speciesId,
    x,
    y,
    energy,
    generation = 0,
    parentId = null,
    traits,
    heading,
    config,
  }) {
    this.id = id;
    this.speciesId = speciesId;
    this.x = x;
    this.y = y;
    this.heading = heading;
    this.vx = Math.cos(heading);
    this.vy = Math.sin(heading);
    this.energy = energy;
    // Corpse food, when enabled, is a fraction of what this body started with.
    this.initialEnergy = energy;
    this.age = 0;
    this.generation = generation;
    this.parentId = parentId;
    this.traits = traits;
    this.dead = false;
    this.color = colorFromTraits(traits, config);
    this.config = config;
    // Sense phase: this organism re-senses when (tick % SENSE_INTERVAL) === sensePhase.
    this.sensePhase = id % (config.SENSE_INTERVAL || 1);
    this.childrenCount = 0;
    // Last sensed targets (kept between sense ticks).
    this.seenFood = null;
    this.seenPrey = null;
    this.seenPredator = null;
    this.targetX = null;
    this.targetY = null;
  }

  get radius() {
    return this.config.BASE_RADIUS * this.traits.size;
  }
}
