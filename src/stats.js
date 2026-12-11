// Ring buffer of simulation snapshots. Record every STATS_INTERVAL ticks.
// Max STATS_BUFFER_SIZE samples; oldest are dropped when full.

const STATS_BUFFER_SIZE = 1000;

export class Stats {
  constructor(config) {
    this.config = config;
    this.interval = config.STATS_INTERVAL;
    this.samples = [];   // ring buffer as a plain array; we slice from the front when full
    this._head = 0;
    this._size = 0;
  }

  /** Call once per tick with the world summary object. */
  record(summary) {
    if (summary.tick % this.interval !== 0) return false;
    const s = {
      tick:         summary.tick,
      population:   summary.population,
      food:         summary.food,
      avgSpeed:     summary.avgSpeed,
      avgSize:      summary.avgSize,
      avgSense:     summary.avgSense,
      avgAggression:summary.avgAggression,
      maxGeneration:summary.highestGeneration,
      kills:        summary.predationKills,
    };
    if (this._size < STATS_BUFFER_SIZE) {
      this.samples.push(s);
      this._size++;
    } else {
      // Overwrite oldest
      this.samples[this._head] = s;
      this._head = (this._head + 1) % STATS_BUFFER_SIZE;
    }
    return true;
  }

  /** Returns samples in chronological order. */
  ordered() {
    if (this._size < STATS_BUFFER_SIZE) return this.samples.slice();
    return this.samples.slice(this._head).concat(this.samples.slice(0, this._head));
  }

  reset(config) {
    this.config = config;
    this.interval = config.STATS_INTERVAL;
    this.samples = [];
    this._head = 0;
    this._size = 0;
  }
}
