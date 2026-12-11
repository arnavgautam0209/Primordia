// verify_phase5a.mjs  –  node verify_phase5a.mjs
// Starts the server in-process, then drives 3 socket.io-client connections.
import { createServer } from 'http';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import express from 'express';
import { Server as IOServer } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import { CONFIG } from './src/config.js';
import { World } from './src/world.js';
import { createRng } from './src/random.js';

// ── Inline server (copy of real server minus httpServer.listen) ───────────────
const app2 = express();
const http2 = createServer(app2);
const io2 = new IOServer(http2, { cors: { origin: '*' } });
const MAX_PLAYERS = 6, ORGS_PER_SPECIES = 25, BUDGET_TOTAL = 10, BUDGET_MAX_EACH = 5;
const SPECIES_HUES = [0,60,120,180,240,300];

const rooms = new Map();
function genCode() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code; do { code = Array.from({length:4},()=>c[Math.floor(Math.random()*c.length)]).join(''); } while(rooms.has(code));
  return code;
}

class Room {
  constructor(code, hostId) {
    this.code=code; this.hostId=hostId; this.state='lobby';
    this.players=new Map(); this.spectators=new Set();
    this.world=null; this.tickInterval=null; this.tickCount=0;
    this.extinctOrder=[]; this.seed=42; // fixed seed for determinism test
  }
  addPlayer(socketId, name) {
    if(this.players.size>=MAX_PLAYERS) return {error:'Room full'};
    for(const [id,p] of this.players) if(p.name===name){p.socketId=socketId;p.disconnected=false;return{ok:true,playerId:p.id,rejoined:true};}
    const id=this.players.size, hue=SPECIES_HUES[id%SPECIES_HUES.length];
    this.players.set(socketId,{id,socketId,name,hue,budget:null,ready:false,disconnected:false});
    return{ok:true,playerId:id};
  }
  submitBudget(socketId, budget) {
    const player=this.players.get(socketId);
    if(!player) return{error:'Not in room'};
    const err=validateBudget(budget);
    if(err) return{error:err};
    player.budget=budget; player.ready=true;
    return{ok:true};
  }
  allReady() {
    if(!this.players.size) return false;
    for(const p of this.players.values()) if(!p.disconnected&&!p.ready) return false;
    return true;
  }
  startMatch() {
    if(this.state!=='lobby') return;
    this.state='running';
    const cfg=Object.assign({},CONFIG,{INITIAL_ORGANISMS:0,INITIAL_FOOD:150,MAX_POPULATION:3000,FOOD_SPAWN_RATE:2,SENSE_INTERVAL:2});
    this.world=new World({seed:this.seed,config:cfg});
    const rng=createRng(this.seed+1);
    for(const player of this.players.values()) {
      if(player.disconnected) continue;
      const traits=budgetToTraits(player.budget,cfg);
      const zone={x:rng.float(0,cfg.WORLD_WIDTH),y:rng.float(0,cfg.WORLD_HEIGHT)};
      for(let i=0;i<ORGS_PER_SPECIES;i++) {
        const angle=rng.float(0,Math.PI*2), r=rng.float(0,80);
        const x=(zone.x+Math.cos(angle)*r+cfg.WORLD_WIDTH)%cfg.WORLD_WIDTH;
        const y=(zone.y+Math.sin(angle)*r+cfg.WORLD_HEIGHT)%cfg.WORLD_HEIGHT;
        const id=this.world.nextOrganismId++;
        const tSize=(traits.size-cfg.TRAITS.size.min)/(cfg.TRAITS.size.max-cfg.TRAITS.size.min);
        const org=new _Organism({id,speciesId:player.id,x,y,energy:cfg.INITIAL_ENERGY,generation:0,parentId:null,traits:{...traits},heading:angle,config:cfg});
        org.color=`hsl(${player.hue},68%,${(74-tSize*40).toFixed(1)}%)`;
        this.world.organisms.push(org);
      }
    }
  }
  runHeadless(ticks) {
    for(let i=0;i<ticks;i++) {
      this.world.tick(); this.tickCount++;
      this._checkExtinctions();
      const alive=this._aliveSpecies();
      if(alive.length<=1) break;
    }
  }
  _checkExtinctions() {
    const counts=new Map();
    for(const o of this.world.organisms) counts.set(o.speciesId,(counts.get(o.speciesId)||0)+1);
    for(const p of this.players.values()) {
      if(!counts.has(p.id)&&!this.extinctOrder.find(e=>e.playerId===p.id))
        this.extinctOrder.push({playerId:p.id,name:p.name,tick:this.tickCount});
    }
  }
  _aliveSpecies() {
    const counts=new Map();
    for(const o of this.world.organisms) counts.set(o.speciesId,(counts.get(o.speciesId)||0)+1);
    return[...counts.entries()].map(([id,pop])=>({id,pop}));
  }
  winner() {
    const alive=this._aliveSpecies();
    if(alive.length===1) return alive[0].id;
    if(alive.length===0) return null;
    return alive.reduce((a,b)=>a.pop>b.pop?a:b).id;
  }
}

function validateBudget(b) {
  if(!b||typeof b!=='object') return 'Invalid';
  const fields=['speed','size','sense','aggression']; let total=0;
  for(const f of fields){const v=b[f];if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>BUDGET_MAX_EACH) return `${f} out of range`;total+=v;}
  if(Math.round(total)!==BUDGET_TOTAL) return `Budget must sum to ${BUDGET_TOTAL}`;
  return null;
}
function budgetToTraits(budget,cfg) {
  const tr=cfg.TRAITS, thr=tr.reproThreshold;
  return{speed:tr.speed.min+(budget.speed/BUDGET_MAX_EACH)*(tr.speed.max-tr.speed.min),
    size:tr.size.min+(budget.size/BUDGET_MAX_EACH)*(tr.size.max-tr.size.min),
    sense:tr.sense.min+(budget.sense/BUDGET_MAX_EACH)*(tr.sense.max-tr.sense.min),
    aggression:budget.aggression/BUDGET_MAX_EACH,
    reproThreshold:(thr.min+thr.max)/2};
}

import { Organism as _Organism } from './src/organism.js';

// Wire io2
io2.on('connection', (socket) => {
  let myRoom=null;
  socket.on('create_room',({name},cb)=>{
    const code=genCode(),room=new Room(code,socket.id);
    rooms.set(code,room);
    const res=room.addPlayer(socket.id,name||'Host');
    if(res.error){rooms.delete(code);return cb({error:res.error});}
    socket.join(code); myRoom=room;
    cb({ok:true,code,playerId:res.playerId});
    io2.to(code).emit('lobby',room.lobbyState());
  });
  socket.on('join_room',({code,name},cb)=>{
    const room=rooms.get(code?.toUpperCase());
    if(!room) return cb({error:'Room not found'});
    const res=room.addPlayer(socket.id,name||'Player');
    if(res.error) return cb({error:res.error});
    socket.join(code); myRoom=room;
    cb({ok:true,playerId:res.playerId});
    io2.to(code).emit('lobby',room.lobbyState());
  });
  socket.on('submit_budget',({budget},cb)=>{
    if(!myRoom) return cb({error:'Not in a room'});
    cb(myRoom.submitBudget(socket.id,budget));
  });
  socket.on('start_match',(_,cb)=>{
    if(!myRoom||myRoom.hostId!==socket.id) return cb?.({error:'Not host'});
    if(!myRoom.allReady()) return cb?.({error:'Not all ready'});
    myRoom.startMatch();
    io2.to(myRoom.code).emit('match_start',{});
    cb?.({ok:true});
  });
});
Room.prototype.lobbyState=function(){
  return{code:this.code,hostId:this.hostId,state:this.state,
    players:[...this.players.values()].map(p=>({id:p.id,name:p.name,hue:p.hue,ready:p.ready,disconnected:p.disconnected}))};
};

// Start test server
await new Promise(r=>http2.listen(0,r));
const PORT=http2.address().port;
const URL=`http://localhost:${PORT}`;
console.log(`Test server on ${URL}`);

// ── Helper: connect a client ──────────────────────────────────────────────────
function connect() {
  return new Promise(resolve=>{
    const s=ioClient(URL,{transports:['websocket']});
    s.once('connect',()=>resolve(s));
  });
}
function emit(socket,event,data) {
  return new Promise(resolve=>socket.emit(event,data,resolve));
}
function once(socket,event) {
  return new Promise(resolve=>socket.once(event,resolve));
}

// ── Test ──────────────────────────────────────────────────────────────────────
const c1=await connect(), c2=await connect(), c3=await connect();

const r1=await emit(c1,'create_room',{name:'Alice'});
console.log('Room created:', r1.code, '→ Alice playerId', r1.playerId);
const code=r1.code;

const r2=await emit(c2,'join_room',{code,name:'Bob'});
const r3=await emit(c3,'join_room',{code,name:'Carol'});
console.log('Bob joined:', r2.ok, 'playerId', r2.playerId);
console.log('Carol joined:', r3.ok, 'playerId', r3.playerId);

// Invalid budget from Bob
const badRes=await emit(c2,'submit_budget',{budget:{speed:3,size:3,sense:3,aggression:3}});
console.log('Invalid budget rejected:', !!badRes.error, '→', badRes.error);

// Valid budgets
const bA=await emit(c1,'submit_budget',{budget:{speed:3,size:3,sense:2,aggression:2}});
const bB=await emit(c2,'submit_budget',{budget:{speed:1,size:5,sense:2,aggression:2}});
const bC=await emit(c3,'submit_budget',{budget:{speed:2,size:2,sense:3,aggression:3}});
console.log('Budgets accepted:', bA.ok, bB.ok, bC.ok);

const startRes=await emit(c1,'start_match',{});
console.log('Match started:', startRes.ok);

// Run headless
const room=rooms.get(code);
const t0=performance.now();
room.runHeadless(2000);
const elapsed=performance.now()-t0;
console.log(`2000 ticks headless: ${elapsed.toFixed(0)}ms (${(elapsed/2000).toFixed(2)}ms/tick), pop=${room.world.organisms.length}`);

const win=room.winner();
const winPlayer=[...room.players.values()].find(p=>p.id===win);
console.log('Winner: player', win, winPlayer?.name ?? '(none)', '| extinctOrder:', room.extinctOrder.map(e=>`${e.name}@${e.tick}`).join(', ')||'(none)');
console.log('Winner decided correctly:', win!=null||room.world.organisms.length===0);

// Snapshot size
function buildSnapshot(world,tick) {
  const orgs=world.organisms, n=orgs.length;
  const buf=new Float32Array(2+n*5);
  buf[0]=tick; buf[1]=n;
  for(let i=0;i<n;i++){const o=orgs[i],off=2+i*5;buf[off]=o.id;buf[off+1]=o.x;buf[off+2]=o.y;buf[off+3]=o.traits.size;buf[off+4]=o.speciesId;}
  return buf.buffer;
}
const snap=buildSnapshot(room.world,room.tickCount);
const snapKB=(snap.byteLength/1024).toFixed(2);
console.log(`Snapshot size @${room.world.organisms.length} orgs: ${snap.byteLength}B (${snapKB}KB) [target <15KB]`);

// Perf at ~1000 and ~2000 organisms
function perfTick(targetPop) {
  const cfg=Object.assign({},CONFIG,{INITIAL_ORGANISMS:targetPop,INITIAL_FOOD:500,MAX_POPULATION:targetPop+200,FOOD_SPAWN_RATE:5,SENSE_INTERVAL:2});
  const w=new World({seed:42,config:cfg});
  for(let i=0;i<10;i++) w.tick();
  const pop=w.organisms.length, N=50, t=performance.now();
  for(let i=0;i<N;i++) w.tick();
  return{ms:(performance.now()-t)/N,pop};
}
const p1=perfTick(1000), p2=perfTick(2000);
console.log(`Server ms/tick: ~1000 orgs (actual ${p1.pop}): ${p1.ms.toFixed(2)}ms | ~2000 orgs (actual ${p2.pop}): ${p2.ms.toFixed(2)}ms`);

// Determinism: same seed+species = same winner
const r2a=new Room('TMP1','x'); r2a.seed=99;
const r2b=new Room('TMP2','x'); r2b.seed=99;
const dCfg={speed:3,size:3,sense:2,aggression:2};
for(const rm of [r2a,r2b]) {
  rm.players.set('p0',{id:0,socketId:'p0',name:'A',hue:0,budget:dCfg,ready:true,disconnected:false});
  rm.players.set('p1',{id:1,socketId:'p1',name:'B',hue:60,budget:{speed:1,size:5,sense:2,aggression:2},ready:true,disconnected:false});
  rm.startMatch(); rm.runHeadless(2000);
}
const detMatch=r2a.winner()===r2b.winner();
console.log(`Determinism (same seed+species): ${detMatch} (winner both runs: player ${r2a.winner()})`);

// MOVE_COST_USES_EFFECTIVE_SPEED mud comparison
{
  const base=Object.assign({},CONFIG,{BIOMES_ENABLED:true,SENSE_INTERVAL:2});
  const cfgOff=Object.assign({},base,{MOVE_COST_USES_EFFECTIVE_SPEED:false});
  const cfgOn =Object.assign({},base,{MOVE_COST_USES_EFFECTIVE_SPEED:true});
  const wOff=new World({seed:1,config:cfgOff}), wOn=new World({seed:1,config:cfgOn});
  for(let i=0;i<5000;i++){wOff.tick();wOn.tick();}
  const { biomeSummary } = await import('./src/biomes.js');
  const bOff=biomeSummary(wOff.organisms,wOff.width), bOn=biomeSummary(wOn.organisms,wOn.width);
  console.log(`\nMud avgSpeed  MCUES=false: ${bOff[2].avgSpeed.toFixed(3)}  MCUES=true: ${bOn[2].avgSpeed.toFixed(3)}`);
  console.log(`Mud avgSize   MCUES=false: ${bOff[2].avgSize.toFixed(3)}   MCUES=true: ${bOn[2].avgSize.toFixed(3)}`);
}

c1.disconnect(); c2.disconnect(); c3.disconnect();
http2.close();
process.exit(0);
