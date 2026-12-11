import { CONFIG } from './config.js';
import { createRng } from './random.js';
import { Food } from './food.js';
import { Organism, inheritTraits, randomTraits } from './organism.js';
import { SpatialGrid } from './spatialGrid.js';
import { EventSystem } from './events.js';
import { biomeAt, weightedRandomX, foodMult, speedMult } from './biomes.js';

function wrap(value, size) {
  const mod = value % size;
  return mod < 0 ? mod + size : mod;
}

// Shortest distance on a torus. Edge creatures can eat food across the seam.
function dist2Wrap(x1, y1, x2, y2, width, height) {
  let dx = Math.abs(x1 - x2);
  let dy = Math.abs(y1 - y2);
  if (dx > width * 0.5) dx = width - dx;
  if (dy > height * 0.5) dy = height - dy;
  return dx * dx + dy * dy;
}

// Pure simulation. No DOM. The renderer and (later) the server both call tick().
export class World {
  constructor({ seed = CONFIG.SEED, config = CONFIG, _blank = false } = {}) {
    this.config = config;
    this.seed = seed >>> 0;
    this.rng = createRng(this.seed);
    this.width = config.WORLD_WIDTH;
    this.height = config.WORLD_HEIGHT;
    this.tickCount = 0;
    this.organisms = [];
    this.foods = [];
    this.nextOrganismId = 1;
    this.nextFoodId = 1;
    this.foodSpawnAcc = 0;
    this.highestGeneration = 0;
    this.predationKills = 0;
    this.selectedId = null;
    this.grid = new SpatialGrid(this.width, this.height, config.GRID_CELL_SIZE);
    this.events = new EventSystem(config, this.rng);
    // Set on the tick the world empties, then left alone if something respawns later.
    this.extinctTick = null;
    if (!_blank) {
      this._spawnInitialOrganisms();
      this._addFood(config.INITIAL_FOOD);
    }
  }

  _spawnInitialOrganisms() {
    const { config, rng } = this;
    for (let i = 0; i < config.INITIAL_ORGANISMS; i++) {
      this.organisms.push(new Organism({
        id: this.nextOrganismId++,
        speciesId: config.SPECIES_ID,
        x: rng.float(0, this.width),
        y: rng.float(0, this.height),
        energy: config.INITIAL_ENERGY,
        generation: 0,
        parentId: null,
        traits: randomTraits(rng, config),
        heading: rng.float(0, Math.PI * 2),
        config,
      }));
    }
  }

  _addFood(count) {
    const { config, rng } = this;
    const room = config.MAX_FOOD - this.foods.length;
    const n = Math.min(count, Math.max(0, room));
    const useBiomes = config.BIOMES_ENABLED;
    for (let i = 0; i < n; i++) {
      const x = useBiomes ? weightedRandomX(rng, this.width) : rng.float(0, this.width);
      this.foods.push(new Food(
        this.nextFoodId++,
        x,
        rng.float(0, this.height),
        config.FOOD_ENERGY,
      ));
    }
  }

  // Grid, sense, decide, move, cost, eat, reproduce, death, spawn food.
  tick() {
    this.tickCount += 1;
    const organisms = this.organisms;
    const si = this.config.SENSE_INTERVAL;
    const phase = this.tickCount % si;
    this.grid.rebuild(organisms, this.foods);
    for (let i = 0; i < organisms.length; i++) {
      const org = organisms[i];
      if (org.sensePhase === phase) {
        this.sense(org);
      } else {
        // Clear targets that died or were eaten since last sense.
        if (org.seenFood && org.seenFood.eaten) org.seenFood = null;
        if (org.seenPrey && org.seenPrey.dead) org.seenPrey = null;
        if (org.seenPredator && org.seenPredator.dead) org.seenPredator = null;
      }
      this.decide(org);
      this.move(org);
      org.energy -= this.energyCost(org);
    }
    // Rebuild once after all moves so eat() uses accurate post-move positions.
    this.grid.rebuild(organisms, this.foods);
    this.eat();
    const births = this.reproduce();
    this.commitGeneration(births);
    this.spawnFood();
    if (this.organisms.length === 0 && this.extinctTick === null) {
      this.extinctTick = this.tickCount;
    }
  }

  // Speed is squared and size is cubed, so a fast heavy body burns energy
  // much faster than a small slow one. Sense is a flat tax.
  energyCost(org) {
    const { size, speed, sense } = org.traits;
    const { BASE_COST, MOVE_COST_FACTOR, SENSE_COST_FACTOR } = this.config;
    let effectiveSpeed = speed;
    if (this.config.MOVE_COST_USES_EFFECTIVE_SPEED && this.config.BIOMES_ENABLED) {
      const sm = speedMult(biomeAt(org.x, this.width));
      effectiveSpeed = speed * sm;
    }
    // MP_SPEED_BASE (default 0): adds a flat term to size^3 so low-size builds
    // pay more in movement cost. Single-player keeps MP_SPEED_BASE=0 (no change).
    const speedBase = this.config.MP_SPEED_BASE || 0;
    const sizeTerm = size * size * size + speedBase;
    return BASE_COST
      + sizeTerm * effectiveSpeed * effectiveSpeed * MOVE_COST_FACTOR
      + sense * SENSE_COST_FACTOR;
  }

  sense(org) {
    const hit = this.grid.nearest(
      org.x, org.y, org.traits.sense, org,
      org.traits.size * this.config.PREY_SIZE_RATIO,
      org.traits.size * this.config.PREDATOR_SIZE_RATIO,
    );
    org.seenFood = hit.food;
    org.seenPrey = hit.prey;
    org.seenPredator = hit.predator;
  }

  // Grid was rebuilt after move in tick(). Array order decides shared meals/victims.
  eat() {
    const organisms = this.organisms;
    if (organisms.length === 0) return;
    const maxR = this.config.BASE_RADIUS * this.config.TRAITS.size.max;
    const preyRatio = this.config.PREY_SIZE_RATIO;
    const efficiency = this.config.PREDATION_EFFICIENCY;
    const width = this.width;
    const height = this.height;
    let ateFood = false;

    for (let i = 0; i < organisms.length; i++) {
      const org = organisms[i];
      if (org.dead) continue;
      const r = org.radius;
      const foods = this.grid.query(org.x, org.y, r).foods;
      for (let f = 0; f < foods.length; f++) {
        const food = foods[f];
        if (food.eaten) continue;
        if (dist2Wrap(org.x, org.y, food.x, food.y, width, height) < r * r) {
          food.eaten = true;
          ateFood = true;
          org.energy += food.energy;
        }
      }
      const reach = r + maxR;
      const others = this.grid.query(org.x, org.y, reach).organisms;
      for (let k = 0; k < others.length; k++) {
        const prey = others[k];
        if (prey === org || prey.dead) continue;
        if (prey.traits.size > preyRatio * org.traits.size) continue;
        // Predation cooldown (MP only): skip if this organism killed recently.
        const cooldown = this.config.MP_PRED_COOLDOWN || 0;
        if (cooldown > 0 && org._lastKillTick && (this.tickCount - org._lastKillTick) < cooldown) continue;
        const limit = r + prey.radius;
        if (dist2Wrap(org.x, org.y, prey.x, prey.y, width, height) < limit * limit) {
          prey.dead = true;
          org.energy += prey.energy * efficiency;
          this.predationKills += 1;
          if (cooldown > 0) org._lastKillTick = this.tickCount;
        }
      }
    }

    if (!ateFood) return;
    const remaining = [];
    for (let i = 0; i < this.foods.length; i++) {
      if (!this.foods[i].eaten) remaining.push(this.foods[i]);
    }
    this.foods = remaining;
  }

  // One child per tick. At the cap, later parents keep their energy.
  reproduce() {
    const config = this.config;
    const organisms = this.organisms;
    const births = [];
    const room = config.MAX_POPULATION - organisms.length;
    if (room <= 0) return births;

    for (let i = 0; i < organisms.length && births.length < room; i++) {
      const parent = organisms[i];
      if (parent.dead || parent.energy < parent.traits.reproThreshold) continue;
      births.push(this.birth(parent));
    }
    return births;
  }

  birth(parent) {
    const { config, rng } = this;
    const traits = inheritTraits(parent.traits, rng, config);
    const half = parent.energy * 0.5;
    parent.energy = half;
    parent.childrenCount += 1;
    const heading = rng.float(0, Math.PI * 2);
    const childRadius = config.BASE_RADIUS * traits.size;
    const dist = parent.radius + childRadius + config.BIRTH_GAP;
    const generation = parent.generation + 1;
    if (generation > this.highestGeneration) this.highestGeneration = generation;
    return new Organism({
      id: this.nextOrganismId++,
      speciesId: parent.speciesId,
      x: wrap(parent.x + Math.cos(heading) * dist, this.width),
      y: wrap(parent.y + Math.sin(heading) * dist, this.height),
      energy: half,
      generation,
      parentId: parent.id,
      traits,
      heading,
      config,
    });
  }

  commitGeneration(births) {
    const config = this.config;
    const alive = [];
    for (let i = 0; i < this.organisms.length; i++) {
      const org = this.organisms[i];
      org.age += 1;
      if (org.dead || org.energy <= 0 || org.age > config.MAX_AGE) {
        org.dead = true;
        if (config.DEAD_DROP_FOOD) this.dropCorpse(org);
        continue;
      }
      alive.push(org);
    }
    for (let i = 0; i < births.length; i++) alive.push(births[i]);
    this.organisms = alive;
  }

  dropCorpse(org) {
    if (this.foods.length >= this.config.MAX_FOOD) return;
    this.foods.push(new Food(
      this.nextFoodId++,
      org.x,
      org.y,
      org.initialEnergy * this.config.DEAD_FOOD_FRACTION,
    ));
  }

  summary() {
    const organisms = this.organisms;
    let speed = 0;
    let size = 0;
    let sense = 0;
    let aggression = 0;
    for (let i = 0; i < organisms.length; i++) {
      const traits = organisms[i].traits;
      speed += traits.speed;
      size += traits.size;
      sense += traits.sense;
      aggression += traits.aggression;
    }
    const n = organisms.length;
    return {
      tick: this.tickCount,
      population: n,
      food: this.foods.length,
      highestGeneration: this.highestGeneration,
      avgSpeed: n ? speed / n : 0,
      avgSize: n ? size / n : 0,
      avgSense: n ? sense / n : 0,
      avgAggression: n ? aggression / n : 0,
      predationKills: this.predationKills,
      extinctTick: this.extinctTick,
      eventLabel: this.events.hudLabel(),
      seasonPhase: this.config.SEASONS_ENABLED
        ? Math.sin(2 * Math.PI * this.tickCount / this.config.SEASON_LENGTH)
        : null,
    };
  }

  /** Full serialisable snapshot for save/load. */
  toJSON(statsBuffer) {
    return {
      version: 1,
      seed: this.seed,
      config: this.config,
      tickCount: this.tickCount,
      rngState: this.rng._state(),
      nextOrganismId: this.nextOrganismId,
      nextFoodId: this.nextFoodId,
      foodSpawnAcc: this.foodSpawnAcc,
      highestGeneration: this.highestGeneration,
      predationKills: this.predationKills,
      extinctTick: this.extinctTick,
      events: this.events.toJSON(),
      organisms: this.organisms.map(o => ({
        id: o.id, speciesId: o.speciesId, x: o.x, y: o.y,
        heading: o.heading, vx: o.vx, vy: o.vy,
        energy: o.energy, initialEnergy: o.initialEnergy,
        age: o.age, generation: o.generation, parentId: o.parentId,
        traits: o.traits, childrenCount: o.childrenCount,
        dead: o.dead, sensePhase: o.sensePhase,
        seenFoodId: o.seenFood ? o.seenFood.id : null,
        seenPreyId: o.seenPrey ? o.seenPrey.id : null,
        seenPredatorId: o.seenPredator ? o.seenPredator.id : null,
        targetX: o.targetX, targetY: o.targetY,
      })),
      foods: this.foods.map(f => ({ id: f.id, x: f.x, y: f.y, energy: f.energy })),
      stats: statsBuffer || null,
    };
  }

  /** Restore from a toJSON snapshot. Returns the World. */
  static fromJSON(data) {
    const w = new World({ seed: data.seed, config: data.config, _blank: true });
    // Overwrite everything the constructor set up.
    w.tickCount          = data.tickCount;
    w.nextOrganismId     = data.nextOrganismId;
    w.nextFoodId         = data.nextFoodId;
    w.foodSpawnAcc       = data.foodSpawnAcc;
    w.highestGeneration  = data.highestGeneration;
    w.predationKills     = data.predationKills;
    w.extinctTick        = data.extinctTick;
    w.rng._restore(data.rngState);
    w.events.fromJSON(data.events);
    w.organisms = data.organisms.map(o => {
      const org = new Organism({
        id: o.id, speciesId: o.speciesId,
        x: o.x, y: o.y,
        energy: o.energy,
        generation: o.generation,
        parentId: o.parentId,
        traits: o.traits,
        heading: o.heading,
        config: w.config,
      });
      org.vx             = o.vx;
      org.vy             = o.vy;
      org.initialEnergy  = o.initialEnergy;
      org.age            = o.age;
      org.childrenCount  = o.childrenCount;
      org.dead           = o.dead;
      org.sensePhase     = o.sensePhase;
      org.targetX        = o.targetX;
      org.targetY        = o.targetY;
      // Sense targets resolved below after all organisms+foods are created.
      org._seenFoodId    = o.seenFoodId;
      org._seenPreyId    = o.seenPreyId;
      org._seenPredatorId= o.seenPredatorId;
      return org;
    });
    w.foods = data.foods.map(f => {
      const food = new Food(f.id, f.x, f.y, f.energy);
      return food;
    });
    // Resolve sense targets by id
    const orgById  = new Map(w.organisms.map(o => [o.id, o]));
    const foodById = new Map(w.foods.map(f => [f.id, f]));
    for (const org of w.organisms) {
      org.seenFood     = org._seenFoodId     != null ? (foodById.get(org._seenFoodId) || null) : null;
      org.seenPrey     = org._seenPreyId     != null ? (orgById.get(org._seenPreyId) || null) : null;
      org.seenPredator = org._seenPredatorId != null ? (orgById.get(org._seenPredatorId) || null) : null;
      delete org._seenFoodId; delete org._seenPreyId; delete org._seenPredatorId;
    }
    return w;
  }

  decide(org) {
    const predator = org.seenPredator;
    if (predator) {
      this._aim(org, predator.x - org.x, predator.y - org.y, predator, true);
      return;
    }
    const prey = org.seenPrey;
    if (prey && this.rng.random() < org.traits.aggression) {
      this._aim(org, prey.x - org.x, prey.y - org.y, prey, false);
      return;
    }
    const food = org.seenFood;
    if (food) {
      this._aim(org, food.x - org.x, food.y - org.y, food, false);
      return;
    }
    org.targetX = null;
    org.targetY = null;
    org.heading += (this.rng.random() - 0.5) * this.config.WANDER_TURN;
    const speed = org.traits.speed;
    org.vx = Math.cos(org.heading) * speed;
    org.vy = Math.sin(org.heading) * speed;
  }

  // Shortest toroidal step. Flee flips the sign so the body runs away.
  _aim(org, dx, dy, target, flee) {
    const w = this.width;
    const h = this.height;
    if (dx > w * 0.5) dx -= w;
    else if (dx < -w * 0.5) dx += w;
    if (dy > h * 0.5) dy -= h;
    else if (dy < -h * 0.5) dy += h;
    if (flee) {
      dx = -dx;
      dy = -dy;
    }
    const len = Math.hypot(dx, dy);
    const speed = org.traits.speed;
    if (len < 1e-8) {
      org.vx = Math.cos(org.heading) * speed;
      org.vy = Math.sin(org.heading) * speed;
    } else {
      org.vx = (dx / len) * speed;
      org.vy = (dy / len) * speed;
      org.heading = Math.atan2(dy, dx);
    }
    org.targetX = target.x;
    org.targetY = target.y;
  }

  move(org) {
    const cfg = this.config;
    // Biome speed penalty: mud slows organisms regardless of their traits.
    if (cfg.BIOMES_ENABLED) {
      const sm = speedMult(biomeAt(org.x, this.width));
      if (sm < 1) {
        org.x += org.vx * sm;
        org.y += org.vy * sm;
        this.applyEdges(org);
        return;
      }
    }
    org.x += org.vx;
    org.y += org.vy;
    this.applyEdges(org);
  }

  applyEdges(org) {
    if (this.config.EDGE_MODE === 'wall') {
      this._bounce(org);
      return;
    }
    org.x = wrap(org.x, this.width);
    org.y = wrap(org.y, this.height);
  }

  _bounce(org) {
    const r = org.radius;
    let bounced = false;
    if (org.x < r) {
      org.x = r;
      org.heading = Math.PI - org.heading;
      bounced = true;
    } else if (org.x > this.width - r) {
      org.x = this.width - r;
      org.heading = Math.PI - org.heading;
      bounced = true;
    }
    if (org.y < r) {
      org.y = r;
      org.heading = -org.heading;
      bounced = true;
    } else if (org.y > this.height - r) {
      org.y = this.height - r;
      org.heading = -org.heading;
      bounced = true;
    }
    if (bounced) {
      const speed = org.traits.speed;
      org.vx = Math.cos(org.heading) * speed;
      org.vy = Math.sin(org.heading) * speed;
    }
  }

  spawnFood() {
    const cfg = this.config;
    // Events tick first (consumes no RNG on inactive tick) → returns multiplier.
    const eventMult = this.events.tick(this.tickCount);
    // Season multiplier (pure math, no RNG).
    let seasonMult = 1;
    if (cfg.SEASONS_ENABLED) {
      seasonMult = 1 + cfg.SEASON_AMPLITUDE * Math.sin(2 * Math.PI * this.tickCount / cfg.SEASON_LENGTH);
    }
    const rate = cfg.FOOD_SPAWN_RATE * eventMult * seasonMult;
    if (!(rate > 0)) return;
    const scale = cfg.FOOD_SPAWN_RESOLUTION;
    this.foodSpawnAcc += Math.round(rate * scale);
    const whole = Math.floor(this.foodSpawnAcc / scale);
    if (whole <= 0) return;
    this.foodSpawnAcc -= whole * scale;
    this._addFood(whole);
  }
}
