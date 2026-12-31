// An image of a look's art, laid flat on the board: `size` cells wide, as
// tall as its own proportions make it, with its `anchor` over a point. And a
// model of it, stood on a point.

import * as THREE from 'three';

/** The material every image is drawn with: what is clear in it shows what lies under. */
export const artMaterial = (texture: THREE.Texture, options: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, ...options });

/** Lays a mesh of a unit plane as an image, with the image's anchor at `(x, z)` and at a height. */
export function layArt(mesh: THREE.Mesh, texture: THREE.Texture, art: { size: number; anchor: [number, number] }, at: { x: number; y: number; z: number }): void {
  const image = texture.image as { width: number; height: number };
  const width = art.size;
  const height = (art.size * image.height) / Math.max(1, image.width);
  mesh.rotation.x = -Math.PI / 2;
  mesh.scale.set(width, height, 1);
  mesh.position.set(at.x + (0.5 - art.anchor[0]) * width, at.y, at.z + (0.5 - art.anchor[1]) * height);
}

/** Stands a copy of a model on a point: its base `size` cells wide, turned clockwise as seen from above. */
export function standArt(copy: THREE.Object3D, art: { size: number; model?: { turn: number } }, at: { x: number; y: number; z: number }, scale = 1): THREE.Object3D {
  copy.scale.setScalar(art.size * scale);
  copy.rotation.y = -((art.model?.turn ?? 0) * Math.PI) / 180;
  copy.position.set(at.x, at.y, at.z);
  return copy;
}

/** A see-through copy of each of a model copy's materials, which are the copy's own to discard. */
export function fadeArt(copy: THREE.Object3D, opacity: number): void {
  const own: THREE.Material[] = [];
  copy.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.material) return;
    const faded = [mesh.material].flat().map((material) => {
      const one = material.clone();
      one.transparent = true;
      one.opacity *= opacity;
      own.push(one);
      return one;
    });
    mesh.material = Array.isArray(mesh.material) ? faded : faded[0];
  });
  copy.userData.own = own;
}

/** Discards the materials of what was drawn. A model's copy keeps its materials, which are the look's, but for those made for it alone. */
export function discard(object: THREE.Object3D): void {
  if (object.userData.lent) {
    for (const material of (object.userData.own ?? []) as THREE.Material[]) material.dispose();
    return;
  }
  for (const material of [(object as THREE.Mesh).material ?? []].flat()) material.dispose();
  for (const child of object.children) discard(child);
}
