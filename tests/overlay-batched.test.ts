// The debug overlay on a domain with thousands of host calls
// (`docs/inspecting.md`): the scene objects are counted, not the time.

import * as THREE from 'three';
import { expect, test } from 'vitest';
import { cellsOf, drawOverlay } from '../src/board/overlay.ts';
import type { HostCall, Point } from '../src/core.ts';
import { explanationAt, play } from '../src/engine/session.ts';
import type { BoardKit } from '../src/forms/form.ts';
import { Project } from '../src/project/project.ts';
import { compiledOf, exampleProject } from './helpers.ts';

const compiled = compiledOf(await Project.open(exampleProject()), 'dnd-5e-2024', '@sunken-crypt');
const played = play(compiled, 1);
const calls = explanationAt(compiled, played.log, 475, played.snapshots).intents
  .filter((intent) => intent.intent === 'castAt').flatMap((intent) => intent.domains)
  .find((domain) => domain.calls.length === 13498)!.calls;
const map = compiled.scenario.map!;

const kit = {
  theme: () => ({ accent: '#000001', good: '#000002', bad: '#000003', muted: '#000004', background: '#ffffff' }),
  label: (text: string) => new THREE.Sprite(new THREE.SpriteMaterial({ name: text })),
} as unknown as BoardKit;

const draw = (given: HostCall[]) => {
  const group = new THREE.Group();
  drawOverlay(group, given, map, kit);
  return group.children;
};
const marks = (children: THREE.Object3D[], name: string) => children.filter((child) => child.name === name).reduce((sum, child) => sum + (child as THREE.InstancedMesh).count, 0);
const of = (...fns: HostCall['fn'][]) => calls.filter((call) => fns.includes(call.fn));

test('a domain of 13,498 host calls is drawn with a number of objects that doesn’t grow with them', () => {
  const once = draw(calls);
  // One for the squares, the frames, the bars, the dots and the labels, give or take a color.
  expect(once.length).toBeLessThan(10);
  expect(draw([...calls, ...calls, ...calls]).length).toBe(once.length);
});

test('every call keeps its marks', () => {
  const drawn = draw(calls);
  const rays = of('lineOfSight', 'distance');
  expect(rays.length).toBeGreaterThan(5000);
  expect(marks(drawn, 'bar')).toBe(rays.length);
  expect(marks(drawn, 'dot')).toBe(rays.length * 2);
  expect(marks(drawn, 'label')).toBe(of('distance').length);
  expect(marks(drawn, 'square')).toBe(of('cellsInRange', 'adjacent').reduce((sum, call) => sum + cellsOf(call, map).given.length, 0));
  const corners = drawn.filter((child) => child.name === 'frame').reduce((sum, child) => sum + (child as THREE.LineSegments).geometry.getAttribute('position').count, 0);
  expect(corners).toBe(of('cellsInRange', 'adjacent').length * 8);
});

test('a mark lies where its call puts it', () => {
  const [call] = of('distance');
  const [a, b] = call.args as Point[];
  const drawn = draw([call]);
  const placed = (name: string, index = 0) => {
    const matrix = new THREE.Matrix4();
    (drawn.find((child) => child.name === name) as THREE.InstancedMesh).getMatrixAt(index, matrix);
    const [position, turn, stretch] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    matrix.decompose(position, turn, stretch);
    return { position, stretch };
  };
  const middle = [(a.x + b.x) / 2 + 0.5, (a.y + b.y) / 2 + 0.5];
  for (const name of ['bar', 'label']) expect([placed(name).position.x, placed(name).position.z]).toEqual(middle.map((value) => expect.closeTo(value, 5)));
  expect(placed('bar').stretch.x).toBeCloseTo(Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0)), 5);
  expect([placed('dot', 1).position.x, placed('dot', 1).position.z]).toEqual([b.x + 0.5, b.y + 0.5].map((value) => expect.closeTo(value, 5)));
});
