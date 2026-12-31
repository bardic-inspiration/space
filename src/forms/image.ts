// An image of a look's art, laid flat on the board: `size` cells wide, as
// tall as its own proportions make it, with its `anchor` over a point.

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
