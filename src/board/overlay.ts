// The debug overlay's drawing (spec 8.1): the host calls behind a candidate,
// a gate or a param's domain, laid on the board. `cellsInRange` is a filled
// range, `adjacent` marked cells, `lineOfSight` a ray that is green when
// clear and red when broken, `distance` a labelled line. The host answers
// about the grid alone, so what blocks is laid over its answer here, as core
// lays it over them.

import * as THREE from 'three';
import { cellKey, neighborsOf, showCell, type HostCall, type Point, type SpaceMap } from '../core.ts';
import type { BoardKit } from '../forms/form.ts';
import { cutOf } from '../forms/relief.ts';
import { isAbove } from './level.ts';

const HEIGHT = 0.09;

/**
 * What core made of a call for cells: those a rule was given, and of the open
 * ones those it was not, which a closed corner cuts off.
 */
export function cellsOf(call: HostCall, map: SpaceMap): { given: Point[]; cut: Point[] } {
  const blocked = new Set(map.blocksMove.map(cellKey));
  const open = (call.result as Point[]).filter((cell) => !blocked.has(cellKey(cell)));
  if (call.fn !== 'adjacent') return { given: open, cut: [] };
  const given = neighborsOf({
    host: { adjacent: () => call.result as Point[] }, corners: map.corners, blocksMove: (cell: Point) => blocked.has(cellKey(cell)),
  } as unknown as Parameters<typeof neighborsOf>[0], call.args[0] as Point);
  return { given, cut: open.filter((cell) => !given.includes(cell)) };
}

/** One mark of a batch: where it lies, with its color or its words. */
interface Placed {
  matrix: THREE.Matrix4;
  color?: string;
  label?: THREE.Sprite;
}

/**
 * Draws the marks of host calls. Marks of one shape share one object, so that a
 * big domain stays quick. Within it they are drawn from the farthest to the
 * nearest of the camera that looks, tilted or not, and otherwise as called.
 */
export function drawOverlay(group: THREE.Group, calls: HostCall[], map: SpaceMap, kit: BoardKit, tilted = false): void {
  const theme = kit.theme();
  // Each thing lies at its cell's height; on a map cut at a level, what is above it is left out.
  const cut = cutOf(map);
  const high = (cell: Point) => cell.z ?? 0;
  const out = (...cells: Point[]) => cells.some((cell) => isAbove(cell.z, cut?.level));

  // The marks of one shape: what draws them, and each of them.
  const batches = new Map<string, { make(placed: Placed[]): [THREE.BufferGeometry, THREE.Material, number]; placed: Placed[] }>();
  const place = (key: string, mark: Placed, make: (placed: Placed[]) => [THREE.BufferGeometry, THREE.Material, number]) => {
    let batch = batches.get(key);
    if (!batch) batches.set(key, batch = { make, placed: [] });
    batch.placed.push(mark);
  };
  /** The line segments of one color, end to end. */
  const strokes = new Map<string, { name: string; color: string; points: number[] }>();
  const stroke = (name: string, color: string, points: number[]) => {
    const key = `${name}|${color}`;
    let held = strokes.get(key);
    if (!held) strokes.set(key, held = { name, color, points: [] });
    for (const value of points) held.points.push(value);
  };
  const flatways = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  const whole = new THREE.Vector3(1, 1, 1);
  const at = (x: number, y: number, z: number, turn = new THREE.Quaternion(), stretch = whole) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), turn, stretch);

  const flat = (cell: Point, color: string, opacity: number, inset = 0) => {
    if (out(cell)) return;
    place(`square|${color}|${opacity}|${inset}`, { matrix: at(cell.x + 0.5, high(cell) + HEIGHT, cell.y + 0.5, flatways) }, () => [
      new THREE.PlaneGeometry(1 - inset * 2, 1 - inset * 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }), 0,
    ]);
  };
  const frame = (cell: Point, color: string) => {
    if (out(cell)) return;
    const [a, b] = [0.06, 0.94];
    const up = high(cell) + HEIGHT;
    const corners = [[a, a], [b, a], [b, b], [a, b]].map(([x, y]) => [cell.x + x, up, cell.y + y]);
    stroke('frame', color, corners.flatMap((corner, index) => [...corner, ...corners[(index + 1) % 4]]));
  };
  const cross = (cell: Point, color: string) => {
    if (out(cell)) return;
    const [a, b] = [0.28, 0.72];
    const up = high(cell) + HEIGHT;
    stroke('cross', color, [
      cell.x + a, up, cell.y + a, cell.x + b, up, cell.y + b, cell.x + b, up, cell.y + a, cell.x + a, up, cell.y + b,
    ]);
  };
  const line = (a: Point, b: Point, color: string, text?: string) => {
    if (out(a, b)) return;
    // A bar, so the ray has a width a line would not get. It lies flat across and rises along its length.
    const [run, rise] = [Math.hypot(b.x - a.x, b.y - a.y), high(b) - high(a)];
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.atan2(b.y - a.y, b.x - a.x), Math.atan2(rise, run), 'YZX'));
    const long = new THREE.Vector3(Math.max(0.05, Math.hypot(run, rise)), 1, 1);
    place('bar', { color, matrix: at((a.x + b.x) / 2 + 0.5, (high(a) + high(b)) / 2 + HEIGHT + 0.02, (a.y + b.y) / 2 + 0.5, turn, long) }, () => [
      new THREE.PlaneGeometry(1, 0.09).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, side: THREE.DoubleSide }), 8,
    ]);
    for (const end of [a, b]) {
      place('dot', { color, matrix: at(end.x + 0.5, high(end) + HEIGHT + 0.03, end.y + 0.5, flatways) }, () => [
        new THREE.CircleGeometry(0.13, 16), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }), 9,
      ]);
    }
    if (text !== undefined) {
      const label = kit.label(text, { size: 0.34, color, plate: theme.background });
      const size = new THREE.Vector3(label.scale.x, label.scale.y, 1);
      place('label', { label, matrix: at((a.x + b.x) / 2 + 0.5, (high(a) + high(b)) / 2 + 0.6, (a.y + b.y) / 2 + 0.5, undefined, size) }, labelShape);
    }
  };

  for (const call of calls) {
    const [a, b] = call.args as [Point, Point | number];
    switch (call.fn) {
      case 'cellsInRange':
        for (const cell of cellsOf(call, cut?.full ?? map).given) flat(cell, theme.accent, 0.22);
        frame(a, theme.accent);
        break;
      case 'adjacent': {
        const { given, cut: barred } = cellsOf(call, cut?.full ?? map);
        for (const cell of given) flat(cell, theme.good, 0.4, 0.18);
        for (const cell of barred) cross(cell, theme.bad);
        frame(a, theme.accent);
        break;
      }
      case 'lineOfSight':
        line(a, b as Point, call.result ? theme.good : theme.bad);
        break;
      case 'distance':
        line(a, b as Point, theme.muted, String(call.result));
        break;
    }
  }

  // How near the camera a mark is: from straight above, its height alone; tilted, along the camera's line.
  const near = ({ matrix }: Placed) => (tilted ? 0.78 * matrix.elements[13] + 0.62 * matrix.elements[14] : matrix.elements[13]);
  for (const [key, { make, placed }] of batches) {
    placed.sort((a, b) => near(a) - near(b));
    const [geometry, material, order] = make(placed);
    const mesh = new THREE.InstancedMesh(geometry, material, placed.length);
    const tint = new THREE.Color();
    placed.forEach(({ matrix, color }, index) => {
      mesh.setMatrixAt(index, matrix);
      if (color) mesh.setColorAt(index, tint.set(color));
    });
    mesh.name = key.split('|')[0];
    mesh.renderOrder = order;
    group.add(mesh);
  }
  for (const { name, color, points } of strokes.values()) {
    const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color }));
    lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    lines.name = name;
    group.add(lines);
  }
}

/** The empty pixels round each label in the sheet they share, so that none bleeds into the next. */
const GUTTER = 8;
const SHEET = 2048;

/** The pictures of labels side by side on one canvas, and where on it each is, as `[u, v, width, height]`. */
function sheetOf(labels: THREE.Sprite[]): { texture: THREE.Texture | null; spots: Map<THREE.Texture | null, number[]> } {
  const found = [...new Set(labels.map((label) => label.material.map))];
  const images = found.map((map) => map?.image as HTMLCanvasElement | undefined);
  // Nothing to paint with outside a page.
  if (images.some((image) => !image)) return { texture: null, spots: new Map() };
  let [x, y, tall, wide] = [0, 0, 0, 0];
  const corners = (images as HTMLCanvasElement[]).map(({ width, height }) => {
    if (x + width > SHEET) [x, y, tall] = [0, y + tall + GUTTER, 0];
    const corner = [x, y];
    [x, tall] = [x + width + GUTTER, Math.max(tall, height)];
    wide = Math.max(wide, x);
    return corner;
  });
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [wide, y + tall];
  const context = canvas.getContext('2d')!;
  const spots = new Map(found.map((map, index) => {
    const image = images[index]!;
    const [left, top] = corners[index];
    context.drawImage(image, left, top);
    return [map, [left / canvas.width, 1 - (top + image.height) / canvas.height, image.width / canvas.width, image.height / canvas.height]];
  }));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, spots };
}

/**
 * Every label as one instanced mesh, each facing the camera where it lies at
 * its matrix's size, as a sprite would: sprites can't be instanced.
 */
function labelShape(placed: Placed[]): [THREE.BufferGeometry, THREE.Material, number] {
  const labels = placed.map(({ label }) => label!);
  const { texture, spots } = sheetOf(labels);
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(new Float32Array(labels.flatMap((label) => spots.get(label.material.map) ?? [0, 0, 1, 1])), 4));
  // Each sprite was only asked for its picture and its size.
  for (const label of labels) label.material.dispose();
  const material = new THREE.MeshBasicMaterial({ map: texture, depthTest: false, transparent: true });
  material.addEventListener('dispose', () => texture?.dispose());
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute vec4 spot;\n${shader.vertexShader
      .replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = spot.xy + uv * spot.zw;`)
      .replace('#include <project_vertex>', `
      vec4 mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
      mvPosition.xy += position.xy * vec2(instanceMatrix[0][0], instanceMatrix[1][1]);
      gl_Position = projectionMatrix * mvPosition;`)}`;
  };
  return [geometry, material, 10];
}

/** A host call in words, for the overlay's list. */
export function describeCall(call: HostCall): string {
  const show = (value: Point | number) => (typeof value === 'number' ? String(value) : showCell(value));
  const result = Array.isArray(call.result) ? `${call.result.length} cells` : String(call.result);
  return `${call.fn}(${call.args.map(show).join(', ')}) → ${result}`;
}
