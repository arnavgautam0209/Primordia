// Hash grid, rebuilt each tick. Nearest-neighbour uses parallel number
// arrays so the sense loop does not chase object fields.

export class SpatialGrid {
  constructor(width, height, cellSize) {
    this.width = width;
    this.height = height;
    this.cellSize = cellSize;
    this.cols = Math.ceil(width / cellSize);
    this.rows = Math.ceil(height / cellSize);
    const n = this.cols * this.rows;
    this.orgBuckets = new Array(n);
    this.foodBuckets = new Array(n);
    for (let i = 0; i < n; i++) {
      this.orgBuckets[i] = [];
      this.foodBuckets[i] = [];
    }
    this.stamp = new Int32Array(n);
    this.stampId = 1;
    this.xs = new Float64Array(0);
    this.ys = new Float64Array(0);
    this.sizes = new Float64Array(0);
    this.ids = new Float64Array(0);
    this.refs = [];
    this.nOrg = 0;
    this._orgs = [];
    this._foods = [];
  }

  _ensure(n) {
    if (this.xs.length >= n) return;
    const cap = Math.max(n, this.xs.length * 2, 64);
    this.xs = new Float64Array(cap);
    this.ys = new Float64Array(cap);
    this.sizes = new Float64Array(cap);
    this.ids = new Float64Array(cap);
  }

  rebuild(organisms, foods) {
    const orgBuckets = this.orgBuckets;
    const foodBuckets = this.foodBuckets;
    for (let i = 0; i < orgBuckets.length; i++) {
      orgBuckets[i].length = 0;
      foodBuckets[i].length = 0;
    }
    const n = organisms.length;
    this._ensure(n);
    this.nOrg = n;
    const cs = this.cellSize;
    const cols = this.cols;
    const rows = this.rows;
    const xs = this.xs;
    const ys = this.ys;
    const sizes = this.sizes;
    const ids = this.ids;
    const refs = this.refs;
    for (let i = 0; i < n; i++) {
      const o = organisms[i];
      xs[i] = o.x;
      ys[i] = o.y;
      sizes[i] = o.traits.size;
      ids[i] = o.id;
      refs[i] = o;
      orgBuckets[this._cell(o.x, o.y, cs, cols, rows)].push(i);
    }
    for (let i = 0; i < foods.length; i++) {
      const f = foods[i];
      foodBuckets[this._cell(f.x, f.y, cs, cols, rows)].push(f);
    }
  }

  _cell(x, y, cs, cols, rows) {
    let cx = Math.floor(x / cs);
    let cy = Math.floor(y / cs);
    if (cx < 0) cx = 0;
    else if (cx >= cols) cx = cols - 1;
    if (cy < 0) cy = 0;
    else if (cy >= rows) cy = rows - 1;
    return cy * cols + cx;
  }

  query(x, y, radius) {
    const orgs = this._orgs;
    const foods = this._foods;
    orgs.length = 0;
    foods.length = 0;
    const refs = this.refs;
    const r2 = radius * radius;
    const w = this.width;
    const h = this.height;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const keep = (e) => {
      let dx = e.x - x;
      let dy = e.y - y;
      if (dx > halfW) dx -= w;
      else if (dx < -halfW) dx += w;
      if (dy > halfH) dy -= h;
      else if (dy < -halfH) dy += h;
      return dx * dx + dy * dy < r2;
    };
    this._cells(x, y, radius, (key) => {
      const oi = this.orgBuckets[key];
      for (let i = 0; i < oi.length; i++) {
        const e = refs[oi[i]];
        if (keep(e)) orgs.push(e);
      }
      const fi = this.foodBuckets[key];
      for (let i = 0; i < fi.length; i++) {
        if (keep(fi[i])) foods.push(fi[i]);
      }
    });
    return { organisms: orgs, foods };
  }

  nearest(x, y, radius, self, preyCut, predCut) {
    const selfId = self.id;
    const xs = this.xs;
    const ys = this.ys;
    const sizes = this.sizes;
    const ids = this.ids;
    const refs = this.refs;
    const r2 = radius * radius;
    const w = this.width;
    const h = this.height;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    let food = null, foodD = Infinity, foodId = 0;
    let prey = null, preyD = Infinity, preyId = 0;
    let predator = null, predD = Infinity, predId = 0;

    // Inline cell iteration (avoids closure allocation in _cells).
    const cs = this.cellSize;
    const cols = this.cols;
    const rows = this.rows;
    let minCx = Math.floor((x - radius) / cs);
    let maxCx = Math.floor((x + radius) / cs);
    let minCy = Math.floor((y - radius) / cs);
    let maxCy = Math.floor((y + radius) / cs);
    const wrapX = maxCx - minCx >= cols;
    const wrapY = maxCy - minCy >= rows;
    if (wrapX) { minCx = 0; maxCx = cols - 1; }
    if (wrapY) { minCy = 0; maxCy = rows - 1; }
    const stamp = this.stamp;
    let stampId = ++this.stampId;
    if (stampId === 0x7fffffff) { stamp.fill(0); stampId = this.stampId = 1; }

    for (let cy = minCy; cy <= maxCy; cy++) {
      const wy = (!wrapY && cy >= 0 && cy < rows) ? cy : ((cy % rows) + rows) % rows;
      const row = wy * cols;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const wx = (!wrapX && cx >= 0 && cx < cols) ? cx : ((cx % cols) + cols) % cols;
        const key = row + wx;
        if (stamp[key] === stampId) continue;
        stamp[key] = stampId;

        const oi = this.orgBuckets[key];
        for (let i = 0; i < oi.length; i++) {
          const j = oi[i];
          const id = ids[j];
          if (id === selfId) continue;
          let dx = xs[j] - x;
          let dy = ys[j] - y;
          if (dx > halfW) dx -= w;
          else if (dx < -halfW) dx += w;
          if (dy > halfH) dy -= h;
          else if (dy < -halfH) dy += h;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;
          const size = sizes[j];
          if (size <= preyCut) {
            if (d2 < preyD || (d2 === preyD && id < preyId)) {
              prey = refs[j]; preyD = d2; preyId = id;
            }
          } else if (size >= predCut && (d2 < predD || (d2 === predD && id < predId))) {
            predator = refs[j]; predD = d2; predId = id;
          }
        }
        const fi = this.foodBuckets[key];
        for (let i = 0; i < fi.length; i++) {
          const f = fi[i];
          if (f.eaten) continue;
          let dx = f.x - x;
          let dy = f.y - y;
          if (dx > halfW) dx -= w;
          else if (dx < -halfW) dx += w;
          if (dy > halfH) dy -= h;
          else if (dy < -halfH) dy += h;
          const d2 = dx * dx + dy * dy;
          if (d2 < r2 && (d2 < foodD || (d2 === foodD && f.id < foodId))) {
            food = f; foodD = d2; foodId = f.id;
          }
        }
      }
    }
    return { food, prey, predator };
  }

  _cells(x, y, radius, fn) {
    const cs = this.cellSize;
    const cols = this.cols;
    const rows = this.rows;
    let minCx = Math.floor((x - radius) / cs);
    let maxCx = Math.floor((x + radius) / cs);
    let minCy = Math.floor((y - radius) / cs);
    let maxCy = Math.floor((y + radius) / cs);
    const wrapX = maxCx - minCx >= cols;
    const wrapY = maxCy - minCy >= rows;
    if (wrapX) { minCx = 0; maxCx = cols - 1; }
    if (wrapY) { minCy = 0; maxCy = rows - 1; }
    const stamp = this.stamp;
    let stampId = ++this.stampId;
    if (stampId === 0x7fffffff) { stamp.fill(0); stampId = this.stampId = 1; }
    // Fast path: no wrapping needed (common case for small radii away from edges)
    if (!wrapX && minCx >= 0 && maxCx < cols && !wrapY && minCy >= 0 && maxCy < rows) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const row = cy * cols;
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = row + cx;
          if (stamp[key] === stampId) continue;
          stamp[key] = stampId;
          fn(key);
        }
      }
      return;
    }
    for (let cy = minCy; cy <= maxCy; cy++) {
      const wy = cy < 0 || cy >= rows ? ((cy % rows) + rows) % rows : cy;
      const row = wy * cols;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const wx = cx < 0 || cx >= cols ? ((cx % cols) + cols) % cols : cx;
        const key = row + wx;
        if (stamp[key] === stampId) continue;
        stamp[key] = stampId;
        fn(key);
      }
    }
  }
}
