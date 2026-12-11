// DOM-free event system. Modifies world.config.FOOD_SPAWN_RATE multipliers.
// The world's spawnFood reads world.effectiveFoodRate() instead of config directly.

export const EVENT_FAMINE = 'famine';
export const EVENT_BOOM   = 'boom';

export class EventSystem {
  constructor(config, rng) {
    this.config = config;
    this.rng = rng;
    // Active event: { type, remaining } or null
    this.active = null;
    // Log of { tick, type, action:'start'|'end' } for chart markers
    this.log = [];
    // Countdown to next random event (ticks)
    this._nextRandom = this._rollNext(rng, config);
  }

  _rollNext(rng, config) {
    if (!config.RANDOM_EVENTS) return Infinity;
    return Math.round(rng.float(config.RANDOM_EVENT_MIN, config.RANDOM_EVENT_MAX));
  }

  /** Call once per tick before spawnFood. Returns current food-rate multiplier. */
  tick(tickCount) {
    const cfg = this.config;
    // Random event countdown
    if (cfg.RANDOM_EVENTS && this.active === null) {
      this._nextRandom--;
      if (this._nextRandom <= 0) {
        const type = this.rng.random() < 0.5 ? EVENT_FAMINE : EVENT_BOOM;
        this.trigger(type, tickCount);
        this._nextRandom = this._rollNext(this.rng, cfg);
      }
    }
    if (this.active === null) return 1;
    this.active.remaining--;
    if (this.active.remaining <= 0) {
      this.log.push({ tick: tickCount, type: this.active.type, action: 'end' });
      this.active = null;
      return 1;
    }
    return this.active.type === EVENT_FAMINE ? cfg.FAMINE_MULTIPLIER : cfg.BOOM_MULTIPLIER;
  }

  /** Manually trigger an event (from UI button or random). */
  trigger(type, tickCount) {
    const cfg = this.config;
    const duration = type === EVENT_FAMINE ? cfg.FAMINE_DURATION : cfg.BOOM_DURATION;
    this.active = { type, remaining: duration };
    this.log.push({ tick: tickCount, type, action: 'start' });
  }

  /** Human-readable label for HUD. */
  hudLabel() {
    if (!this.active) return null;
    const t = this.active.type === EVENT_FAMINE ? 'Famine' : 'Food Boom';
    return `${t} (${this.active.remaining} ticks left)`;
  }

  /** Serialise for save/load. */
  toJSON() {
    return { active: this.active, log: this.log, _nextRandom: this._nextRandom };
  }

  fromJSON(data) {
    this.active      = data.active;
    this.log         = data.log;
    this._nextRandom = data._nextRandom;
  }
}
