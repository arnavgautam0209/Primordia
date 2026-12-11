// One seeded stream for the whole run. Same seed + same settings => same world.
// Mulberry32 is small and has a long enough period for a simulation session.

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(seed) {
  const random = mulberry32(seed >>> 0);
  // Expose state for save/load. The closure holds `state`; we expose it via a wrapper.
  let _stateRef = { value: seed >>> 0 };
  // Rebuild to get a state-tracking version.
  let _state = seed >>> 0;
  const trackingRandom = function() {
    _state = (_state + 0x6d2b79f5) | 0;
    let t = Math.imul(_state ^ (_state >>> 15), 1 | _state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    random: trackingRandom,

    float(min, max) {
      return min + trackingRandom() * (max - min);
    },

    gaussian(mean = 0, stddev = 1) {
      let u = 0;
      let v = 0;
      while (u === 0) u = trackingRandom();
      while (v === 0) v = trackingRandom();
      const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      return mean + z * stddev;
    },

    chance(probability) {
      return trackingRandom() < probability;
    },

    _state()         { return _state; },
    _restore(s)      { _state = s | 0; },
  };
}
