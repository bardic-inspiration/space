// The printed ground is a single texture in map coordinates. It moves with
// the camera and shares the same origin as cell picking and layer geometry.
import * as THREE from 'three';
import type { SpaceMap } from '../core.ts';
import type { BoardKit } from './form.ts';

export function plan(map: SpaceMap, kit: BoardKit, checker?: string): THREE.Mesh {
  const { width: w, height: h } = map;
  const theme = kit.theme();
  const scale = Math.min(112, 4096 / (Math.max(w, h) + 2));
  const texture = kit.texture(`plan|${w}|${h}|${checker}`, Math.ceil((w + 2) * scale), Math.ceil((h + 2) * scale), (ctx, width, height) => {
    ctx.scale(width / (w + 2), height / (h + 2));
    ctx.translate(1, 1);
    ctx.fillStyle = theme.background;
    ctx.fillRect(-1, -1, w + 2, h + 2);
    ctx.fillStyle = theme.plane;
    ctx.fillRect(0, 0, w, h);
    if (checker) {
      ctx.fillStyle = checker;
      for (let y = 0; y < h; y++) for (let x = y % 2; x < w; x += 2) ctx.fillRect(x, y, 1, 1);
    }
    const line = (x: number, y: number, dx: number, dy: number) => {
      ctx.moveTo(x, y);
      ctx.lineTo(x + dx, y + dy);
    };
    ctx.beginPath();
    for (let i = 1; i < w; i++) line(i, 0, 0, h);
    for (let i = 1; i < h; i++) line(0, i, w, 0);
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 0.018;
    ctx.stroke();
    ctx.fillStyle = theme.muted;
    if (!checker) {
      ctx.globalAlpha = 0.65;
      for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) ctx.fillRect(x - 0.022, y - 0.022, 0.044, 0.044);
      ctx.globalAlpha = 1;
    }

    // Marginal coordinates, ticks and registration marks.
    ctx.font = '0.27px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      ctx.fillText(String(x).padStart(2, '0'), x + 0.5, -0.71);
      line(x + 0.5, -0.15, 0, 0.15);
      line(x + 0.5, h, 0, 0.15);
    }
    for (let y = 0; y < h; y++) {
      ctx.fillText(String(y).padStart(2, '0'), -0.67, y + 0.5);
      line(-0.15, y + 0.5, 0.15, 0);
      line(w, y + 0.5, 0.15, 0);
    }
    ctx.strokeStyle = theme.muted;
    ctx.lineWidth = 0.018;
    ctx.stroke();
    ctx.strokeRect(0, 0, w, h);
    ctx.beginPath();
    for (const x of [-0.67, w + 0.67]) for (const y of [-0.71, h + 0.71]) {
      line(x - 0.13, y, 0.26, 0);
      line(x, y - 0.13, 0, 0.26);
    }
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 0.026;
    ctx.stroke();
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w + 2, h + 2), new THREE.MeshBasicMaterial({ map: texture }));
  sheet.rotation.x = -Math.PI / 2;
  sheet.position.set(w / 2, -0.01, h / 2);
  return sheet;
}

// Project two edges of each raised cell onto the ground. A strict depth
// test inks overlapping shadows only once, even around interior corners.
export function castShadow(points: number[], x: number, y: number, height: number) {
  const dx = height * 0.58;
  const dy = height * 0.78;
  const edge = (a: number, b: number, c: number, d: number) => {
    points.push(a, 0, b, c, 0, d, a + dx, 0, b + dy, c, 0, d, c + dx, 0, d + dy, a + dx, 0, b + dy);
  };
  edge(x + 1, y, x + 1, y + 1);
  edge(x, y + 1, x + 1, y + 1);
}

export function shadows(points: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.MeshBasicMaterial({
    color: '#15130f', side: THREE.DoubleSide, transparent: true, opacity: 0.23, depthFunc: THREE.LessDepth,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0.027;
  mesh.renderOrder = -1;
  return mesh;
}
