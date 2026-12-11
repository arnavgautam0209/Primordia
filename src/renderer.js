// Draws a world snapshot. Knows nothing about rules — only positions,
// radii, and colors. Safe to skip entirely during a fast-forward.

import { BIOME_TINTS } from './biomes.js';

export class Renderer {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.setWorld(world);
  }

  setWorld(world) {
    this.world = world;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = this.world;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw() {
    const ctx = this.ctx;
    const world = this.world;
    ctx.clearRect(0, 0, world.width, world.height);
    ctx.fillStyle = '#141815';
    ctx.fillRect(0, 0, world.width, world.height);
    if (world.config.BIOMES_ENABLED) this._drawBiomes(ctx, world);
    this._drawGrid(ctx, world);
    this._drawFood(ctx, world);
    this._drawOrganisms(ctx, world);
    this._drawSelection(ctx, world);
  }

  _drawSelection(ctx, world) {
    if (world.selectedId == null) return;
    let org = null;
    for (let i = 0; i < world.organisms.length; i++) {
      if (world.organisms[i].id === world.selectedId) {
        org = world.organisms[i];
        break;
      }
    }
    if (!org) return;
    ctx.beginPath();
    ctx.arc(org.x, org.y, org.traits.sense, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(224, 161, 90, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (org.targetX == null) return;
    let dx = org.targetX - org.x;
    let dy = org.targetY - org.y;
    if (dx > world.width * 0.5) dx -= world.width;
    else if (dx < -world.width * 0.5) dx += world.width;
    if (dy > world.height * 0.5) dy -= world.height;
    else if (dy < -world.height * 0.5) dy += world.height;
    ctx.beginPath();
    ctx.moveTo(org.x, org.y);
    ctx.lineTo(org.x + dx, org.y + dy);
    ctx.strokeStyle = 'rgba(232, 236, 220, 0.8)';
    ctx.stroke();
  }

  _drawBiomes(ctx, world) {
    const w3 = world.width / 3;
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = BIOME_TINTS[i];
      ctx.fillRect(i * w3, 0, w3, world.height);
    }
  }

  _drawGrid(ctx, world) {
    ctx.save();
    ctx.strokeStyle = 'rgba(232, 224, 204, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 100; x < world.width; x += 100) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, world.height);
    }
    for (let y = 100; y < world.height; y += 100) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(world.width, y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawFood(ctx, world) {
    const r = world.config.FOOD_RADIUS;
    ctx.fillStyle = world.config.FOOD_COLOR;
    ctx.beginPath();
    for (const food of world.foods) {
      this._traceDisc(ctx, food.x, food.y, r, world);
    }
    ctx.fill();
  }

  _drawOrganisms(ctx, world) {
    for (const org of world.organisms) {
      this._paintOrganism(ctx, org, world);
    }
  }

  _paintOrganism(ctx, org, world) {
    const r = org.radius;
    // Copies near the border so a wrapped creature doesn't blink out.
    const spots = ghostSpots(org.x, org.y, r, world.width, world.height, world.config.EDGE_MODE);

    ctx.fillStyle = org.color;
    ctx.beginPath();
    for (const spot of spots) {
      ctx.moveTo(spot.x + r, spot.y);
      ctx.arc(spot.x, spot.y, r, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.strokeStyle = 'rgba(8, 10, 8, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 248, 230, 0.7)';
    ctx.beginPath();
    const nose = Math.max(1.15, r * 0.22);
    for (const spot of spots) {
      const nx = spot.x + Math.cos(org.heading) * r * 0.55;
      const ny = spot.y + Math.sin(org.heading) * r * 0.55;
      ctx.moveTo(nx + nose, ny);
      ctx.arc(nx, ny, nose, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // One path, several discs. moveTo breaks the subpath so fill stays separate.
  _traceDisc(ctx, x, y, r, world) {
    const spots = ghostSpots(x, y, r, world.width, world.height, world.config.EDGE_MODE);
    for (const spot of spots) {
      ctx.moveTo(spot.x + r, spot.y);
      ctx.arc(spot.x, spot.y, r, 0, Math.PI * 2);
    }
  }
}

function ghostSpots(x, y, r, width, height, edgeMode) {
  const spots = [{ x, y }];
  if (edgeMode !== 'wrap') return spots;
  const left = x < r;
  const right = x > width - r;
  const top = y < r;
  const bottom = y > height - r;
  if (left) spots.push({ x: x + width, y });
  if (right) spots.push({ x: x - width, y });
  if (top) spots.push({ x, y: y + height });
  if (bottom) spots.push({ x, y: y - height });
  if (left && top) spots.push({ x: x + width, y: y + height });
  if (right && top) spots.push({ x: x - width, y: y + height });
  if (left && bottom) spots.push({ x: x + width, y: y - height });
  if (right && bottom) spots.push({ x: x - width, y: y - height });
  return spots;
}
