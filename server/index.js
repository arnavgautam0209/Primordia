// server/index.js  –  Primordia multiplayer server
// Node ESM, no DOM. Imports sim modules from ../src unchanged.
import { createServer } from 'http';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import express from 'express';
import { Server as IOServer } from 'socket.io';
import { CONFIG, MP_CONFIG_OVERRIDES } from '../src/config.js';
import { World } from '../src/world.js';
import { createRng } from '../src/random.js';
import { Organism as _Organism } from '../src/organism.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const app = express();
app.set('trust proxy', 1);             // trust X-Forwarded-For from nginx
app.use(express.static(ROOT));           // serve existing single-player client
app.use(express.json());
const httpServer = createServer(app);
const io = new IOServer(httpServer, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;

// ── Match constants ──────────────────────────────────────────────────────────
const MAX_PLAYERS       = 6;
const ORGS_PER_SPECIES  = 25;
const TICK_RATE         = 20;          // server ticks per second
const SNAP_RATE         = 10;          // snapshots per second (every 2 ticks)
const MATCH_TICKS       = 20 * 60 * 10; // 10 minutes at 20 tps
const BUDGET_TOTAL      = 10;
const BUDGET_MAX_EACH   = 5;
const SPECIES_HUES      = [0, 60, 120, 180, 240, 300]; // 6 distinct hues
const MAX_ROOMS         = 20;          // hard cap; create_room rejected beyond this

// ── Health endpoint ──────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) });
});

// ── Simple rate limiter (create/join): max 10 req per 10 s per IP ─────────────
const rateLimits = new Map(); // ip → { count, resetAt }
function checkRate(ip) {
  const now = Date.now();
  let entry = rateLimits.get(ip);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + 10_000 };
    rateLimits.set(ip, entry);
  }
  entry.count++;
  return entry.count <= 10;
}
// Prune old entries every minute
setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of rateLimits) if (now > e.resetAt) rateLimits.delete(ip);
}, 60_000);

// ── Room registry ────────────────────────────────────────────────────────────
const rooms = new Map(); // code → Room

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); }
  while (rooms.has(code));
  return code;
}

class Room {
  constructor(code, hostId) {
    this.code     = code;
    this.hostId   = hostId;
    this.state    = 'lobby';   // 'lobby' | 'running' | 'ended'
    this.players  = new Map(); // socketId → Player
    this.spectators = new Set();
    this.world    = null;
    this.tickInterval = null;
    this.tickCount = 0;
    this.extinctOrder = []; // { speciesId, playerId, name, tick }
    this.startTick = 0;
    this.seed     = Math.floor(Math.random() * 0xffffffff);
    this.popHistory = []; // [{ tick, counts: Map<id,pop> }] sampled every 100 ticks
  }

  addPlayer(socketId, name) {
    if (this.players.size >= MAX_PLAYERS) return { error: 'Room full' };
    // Rejoin by name
    for (const [id, p] of this.players) {
      if (p.name === name) {
        p.socketId = socketId;
        p.disconnected = false;
        return { ok: true, playerId: p.id, rejoined: true };
      }
    }
    const id = this.players.size;
    const hue = SPECIES_HUES[id % SPECIES_HUES.length];
    this.players.set(socketId, { id, socketId, name, hue, budget: null, ready: false, disconnected: false });
    return { ok: true, playerId: id };
  }

  submitBudget(socketId, budget) {
    const player = this.players.get(socketId);
    if (!player) return { error: 'Not in room' };
    const err = validateBudget(budget);
    if (err) return { error: err };
    player.budget = budget;
    player.ready = true;
    return { ok: true };
  }

  allReady() {
    if (this.players.size < 1) return false;
    for (const p of this.players.values()) {
      if (!p.disconnected && !p.ready) return false;
    }
    return true;
  }

  startMatch() {
    if (this.state !== 'lobby') return;
    this.state = 'running';
    this.startTick = 0;

    const cfg = Object.assign({}, CONFIG, MP_CONFIG_OVERRIDES, {
      INITIAL_ORGANISMS: 0,
      INITIAL_FOOD: 150,
      MAX_POPULATION: 3000,
      FOOD_SPAWN_RATE: 2,
      SENSE_INTERVAL: 2,
    });
    this.world = new World({ seed: this.seed, config: cfg });
    // Spawn species
    const rng = createRng(this.seed + 1);
    for (const player of this.players.values()) {
      if (player.disconnected) continue;
      const traits = budgetToTraits(player.budget, cfg);
      const zone = { x: rng.float(0, cfg.WORLD_WIDTH), y: rng.float(0, cfg.WORLD_HEIGHT) };
      for (let i = 0; i < ORGS_PER_SPECIES; i++) {
        const angle = rng.float(0, Math.PI * 2);
        const r = rng.float(0, 80);
        this.world.organisms.push(makeOrganism(this.world, traits, player, zone, angle, r));
      }
    }

    // Tick loop
    this.tickInterval = setInterval(() => this._tick(), 1000 / TICK_RATE);
    console.log('[startMatch] organisms spawned:', this.world.organisms.length);
  }

  _tick() {
    if (!this.world || this.state !== 'running') return;
    try {
      this.world.tick();
      this.tickCount++;

      // Check extinctions
      this._checkExtinctions();

      // Sample population history every 100 ticks
      if (this.tickCount % 100 === 0) {
        const counts = {};
        for (const org of this.world.organisms) counts[org.speciesId] = (counts[org.speciesId] || 0) + 1;
        this.popHistory.push({ tick: this.tickCount, counts });
      }

      // Check win condition
      const alive = this._aliveSpecies();
      const timeUp = this.tickCount >= MATCH_TICKS;
      if (alive.length <= 1 || timeUp) {
        this._endMatch(alive, timeUp);
        return;
      }

      // Broadcast snapshot every other tick (10/s)
      if (this.tickCount % 2 === 0) {
        const snap = buildSnapshot(this.world, this.tickCount);
        io.to(this.code).emit('snap', snap);
      }
    } catch (e) {
      console.error('[tick] error in room', this.code, e);
      clearInterval(this.tickInterval);
      this.tickInterval = null;
      this.state = 'ended';
      io.to(this.code).emit('server_error', { message: String(e) });
    }
  }

  _checkExtinctions() {
    const counts = new Map();
    for (const org of this.world.organisms) {
      counts.set(org.speciesId, (counts.get(org.speciesId) || 0) + 1);
    }
    for (const player of this.players.values()) {
      if (player.disconnected) continue;
      const isExtinct = !counts.has(player.id);
      if (isExtinct && !this.extinctOrder.find(e => e.playerId === player.id)) {
        this.extinctOrder.push({ speciesId: player.id, playerId: player.id, name: player.name, tick: this.tickCount });
        io.to(this.code).emit('extinction', { name: player.name, tick: this.tickCount });
      }
    }
  }

  _aliveSpecies() {
    const counts = new Map();
    for (const org of this.world.organisms) {
      counts.set(org.speciesId, (counts.get(org.speciesId) || 0) + 1);
    }
    return [...counts.entries()].map(([id, pop]) => ({ id, pop }));
  }

  _endMatch(aliveSpecies, timeUp) {
    clearInterval(this.tickInterval);
    this.tickInterval = null;
    this.state = 'ended';

    // Determine winner
    let winner = null;
    if (aliveSpecies.length === 1) {
      winner = aliveSpecies[0].id;
    } else if (aliveSpecies.length > 1) {
      // Time limit: largest population
      winner = aliveSpecies.reduce((a, b) => a.pop > b.pop ? a : b).id;
    }

    // Build end-of-match trait summary per species
    const traitSummary = computeEndTraits(this.world, this.players);

    const result = {
      winner,
      timeUp,
      extinctOrder: this.extinctOrder,
      traitSummary,
      tick: this.tickCount,
      popHistory: this.popHistory,
    };
    this.endResult = result;
    io.to(this.code).emit('match_end', result);
  }

  lobbyState() {
    return {
      code: this.code,
      hostId: this.hostId,
      players: [...this.players.values()].map(p => ({
        id: p.id, name: p.name, hue: p.hue, ready: p.ready, disconnected: p.disconnected,
      })),
      state: this.state,
    };
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function validateBudget(b) {
  if (!b || typeof b !== 'object') return 'Invalid budget';
  const fields = ['speed', 'size', 'sense', 'aggression'];
  let total = 0;
  for (const f of fields) {
    const v = b[f];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > BUDGET_MAX_EACH) return `${f} out of range`;
    total += v;
  }
  if (Math.round(total) !== BUDGET_TOTAL) return `Budget must sum to ${BUDGET_TOTAL}, got ${total}`;
  const minSpd = MP_CONFIG_OVERRIDES.MP_SPEED_MIN_PTS || 0;
  if (minSpd > 0 && b.speed < minSpd) return `speed must be at least ${minSpd} point(s)`;
  return null;
}

function budgetToTraits(budget, cfg) {
  const tr = cfg.TRAITS;
  const thr = tr.reproThreshold;
  return {
    speed:          tr.speed.min  + (budget.speed  / BUDGET_MAX_EACH) * (tr.speed.max  - tr.speed.min),
    size:           tr.size.min   + (budget.size   / BUDGET_MAX_EACH) * (tr.size.max   - tr.size.min),
    sense:          tr.sense.min  + (budget.sense  / BUDGET_MAX_EACH) * (tr.sense.max  - tr.sense.min),
    aggression:     budget.aggression / BUDGET_MAX_EACH,
    reproThreshold: (thr.min + thr.max) / 2,
  };
}

let _orgIdCounter = 100000; // avoid colliding with world's counter on first tick
function makeOrganism(world, traits, player, zone, angle, r) {
  const { Organism } = world.constructor._deps || {};
  // We import Organism at top level via dynamic use
  const x = (zone.x + Math.cos(angle) * r + world.width)  % world.width;
  const y = (zone.y + Math.sin(angle) * r + world.height) % world.height;
  const id = world.nextOrganismId++;
  // Build the color using species hue + size lightness
  const tSize = (traits.size - world.config.TRAITS.size.min) / (world.config.TRAITS.size.max - world.config.TRAITS.size.min);
  const lightness = 74 - tSize * 40;
  const color = `hsl(${player.hue}, 68%, ${lightness.toFixed(1)}%)`;
  const org = new _Organism({
    id,
    speciesId: player.id,
    x, y,
    energy: world.config.INITIAL_ENERGY,
    generation: 0,
    parentId: null,
    traits: { ...traits },
    heading: angle,
    config: world.config,
  });
  org.color = color; // override auto-color with species hue
  return org;
}

/** Compact snapshot: mixed-type binary, 11 bytes per organism.
 *  Header: tick (uint32), n (uint16) = 6 bytes
 *  Per org: id (uint32), x (uint16, 0–65535 ↔ 0–WORLD_W),
 *           y (uint16), size*1000 (uint16), speciesId (uint8) = 11 bytes
 */
function buildSnapshot(world, tick) {
  const orgs = world.organisms;
  const n = orgs.length;
  const W = world.width, H = world.height;
  const HEADER = 6, PER_ORG = 11;
  const ab = new ArrayBuffer(HEADER + n * PER_ORG);
  const dv = new DataView(ab);
  dv.setUint32(0, tick, true);
  dv.setUint16(4, n, true);
  for (let i = 0; i < n; i++) {
    const o = orgs[i];
    const off = HEADER + i * PER_ORG;
    dv.setUint32(off,     o.id,                                       true);
    dv.setUint16(off + 4, Math.round(o.x / W * 65535),                true);
    dv.setUint16(off + 6, Math.round(o.y / H * 65535),                true);
    dv.setUint16(off + 8, Math.round(o.traits.size * 1000),            true);
    dv.setUint8 (off + 10, o.speciesId & 0xff);
  }
  return ab;
}

function computeEndTraits(world, players) {
  const acc = new Map();
  for (const p of players.values()) acc.set(p.id, { count: 0, speed: 0, size: 0, sense: 0, aggression: 0 });
  for (const org of world.organisms) {
    const a = acc.get(org.speciesId);
    if (!a) continue;
    a.count++;
    a.speed      += org.traits.speed;
    a.size       += org.traits.size;
    a.sense      += org.traits.sense;
    a.aggression += org.traits.aggression;
  }
  const result = {};
  for (const [id, a] of acc) {
    const n = a.count || 1;
    result[id] = { avgSpeed: a.speed/n, avgSize: a.size/n, avgSense: a.sense/n, avgAggression: a.aggression/n, count: a.count };
  }
  return result;
}

// ── Socket handlers ──────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  let myRoom = null;
  let mySocketRoomCode = null;
  const ip = (socket.handshake.headers['x-forwarded-for'] || '')
              .split(',')[0].trim()
              || socket.handshake.address;

  socket.on('create_room', ({ name }, cb) => {
    if (!checkRate(ip)) return cb({ error: 'Too many requests' });
    if (rooms.size >= MAX_ROOMS) return cb({ error: 'Server full' });
    const code = genCode();
    const room = new Room(code, socket.id);
    rooms.set(code, room);
    const res = room.addPlayer(socket.id, name || 'Host');
    if (res.error) { rooms.delete(code); return cb({ error: res.error }); }
    socket.join(code);
    myRoom = room;
    mySocketRoomCode = code;
    cb({ ok: true, code, playerId: res.playerId });
    io.to(code).emit('lobby', room.lobbyState());
  });

  socket.on('join_room', ({ code, name }, cb) => {
    if (!checkRate(ip)) return cb({ error: 'Too many requests' });
    const room = rooms.get(code?.toUpperCase());
    if (!room) return cb({ error: 'Room not found' });
    if (room.state === 'ended') return cb({ error: 'Match ended' });
    if (room.state === 'running') {
      // Spectator or rejoin
      const res = room.addPlayer(socket.id, name);
      if (res.rejoined) {
        socket.join(code);
        myRoom = room; mySocketRoomCode = code;
        return cb({ ok: true, playerId: res.playerId, rejoined: true, state: room.state });
      }
      // Spectate
      room.spectators.add(socket.id);
      socket.join(code);
      myRoom = room; mySocketRoomCode = code;
      return cb({ ok: true, spectator: true, state: room.state });
    }
    const res = room.addPlayer(socket.id, name || 'Player');
    if (res.error) return cb({ error: res.error });
    socket.join(code);
    myRoom = room; mySocketRoomCode = code;
    cb({ ok: true, playerId: res.playerId });
    io.to(code).emit('lobby', room.lobbyState());
  });

  socket.on('submit_budget', ({ budget }, cb) => {
    if (!myRoom) return cb?.({ error: 'Not in a room' });  // ignore non-members
    const res = myRoom.submitBudget(socket.id, budget);
    if (res.error) return cb({ error: res.error });
    cb({ ok: true });
    io.to(myRoom.code).emit('lobby', myRoom.lobbyState());
  });

  socket.on('start_match', (_, cb) => {
    if (!myRoom) return cb?.({ error: 'Not in a room' });
    if (myRoom.hostId !== socket.id) return cb?.({ error: 'Not host' });
    if (!myRoom.allReady()) return cb?.({ error: 'Not all players ready' });
    if (myRoom.state !== 'lobby') return cb?.({ error: 'Already started' });
    myRoom.startMatch();
    io.to(myRoom.code).emit('match_start', { seed: myRoom.seed, tick: 0 });
    cb?.({ ok: true });
  });

  socket.on('disconnect', () => {
    if (!myRoom) return;
    const player = myRoom.players.get(socket.id);
    if (player) {
      player.disconnected = true;
      io.to(myRoom.code).emit('lobby', myRoom.lobbyState());
    }
    myRoom.spectators.delete(socket.id);
  });
});

httpServer.listen(PORT, () => {
  console.log(`Primordia server on http://localhost:${PORT}`);
});

export { io, rooms }; // for test import
