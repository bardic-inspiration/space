// A board's hold on a look's art (`docs/studio.md`): each image is read once,
// when something first draws it, and let go when the look changes or the
// board is disposed. What can't be read is an issue of the look, and whatever
// named it is drawn as it is without art. Here too are the two things only
// the board draws: a map's background and its scenery.

import * as THREE from 'three';
import type { SpaceMap } from '../core.ts';
import { artMaterial, layArt } from '../forms/image.ts';
import { cutOf, heightOf } from '../forms/relief.ts';
import { refusal, type Art, type ArtImage } from '../present/art.ts';

/** What a file's bytes are drawn from. One that is no image is refused. */
export type Decode = (blob: Blob) => Promise<{ width: number; height: number; close?(): void }>;

// As the board's planes have it: the first row of the picture is its top.
const decodeBitmap: Decode = (blob) => createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });

export class ArtStore {
  private art: Art | undefined;
  private readonly held = new Map<string, { texture?: THREE.Texture }>();
  /** Goes up when the look changes: a file still being read for the last one is dropped as it arrives. */
  private turn = 0;
  /** Goes up whenever a file is read or refused, so that what drew without it knows to draw again. */
  version = 0;
  private readonly ready: () => void;
  private readonly decode: Decode;

  constructor(ready: () => void, decode: Decode = decodeBitmap) {
    this.ready = ready;
    this.decode = decode;
  }

  /** Takes the art of a look. Another look's is let go of. */
  use(art: Art | undefined): void {
    if (art === this.art) return;
    this.clear();
    this.art = art;
  }

  get current(): Art | undefined {
    return this.art;
  }

  /** How many images are held as textures. */
  get count(): number {
    return [...this.held.values()].filter((entry) => entry.texture).length;
  }

  /** The texture of an image, once it is read. Null until then, and for good when it can't be. */
  texture(image: ArtImage): THREE.Texture | null {
    const art = this.art;
    if (!art) return null;
    let entry = this.held.get(image.asset);
    if (!entry) {
      this.held.set(image.asset, entry = {});
      void this.read(art, image, entry);
    }
    return entry.texture ?? null;
  }

  private async read(art: Art, image: ArtImage, entry: { texture?: THREE.Texture }): Promise<void> {
    const turn = this.turn;
    // A card's file is named by the card, so its path is checked when it is drawn.
    let why = refusal(image.asset) ?? undefined;
    let decoded: Awaited<ReturnType<Decode>> | undefined;
    if (!why) {
      let blob: Blob | undefined;
      try {
        blob = await art.open(image.asset);
      } catch {
        blob = undefined;
      }
      if (!blob) why = 'is not in the look\'s folder';
      else {
        try {
          decoded = await this.decode(blob);
        } catch {
          why = 'can\'t be read as an image';
        }
      }
    }
    if (turn !== this.turn) return decoded?.close?.();
    if (decoded) {
      const texture = new THREE.Texture(decoded as unknown as TexImageSource);
      texture.flipY = false;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      entry.texture = texture;
    } else art.fail(image, why!);
    this.version += 1;
    this.ready();
  }

  /** Lets go of every image. */
  clear(): void {
    this.turn += 1;
    for (const { texture } of this.held.values()) {
      (texture?.image as { close?(): void } | undefined)?.close?.();
      texture?.dispose();
    }
    this.held.clear();
    this.art = undefined;
    this.version += 1;
  }
}

/** How far over the ground a background lies: under the paint of a layer, which is 0.02 high. */
const BACKGROUND = 0.006;
/** Scenery lies on a layer's paint, and under a heatmap and the pieces. */
const SCENERY = 0.024;

/** Draws a map's background and scenery into a group, with what has been read of them. */
export function drawGroundArt(group: THREE.Group, art: Art, map: SpaceMap, store: ArtStore, square: THREE.PlaneGeometry): void {
  const lay = (texture: THREE.Texture, placed: { size: number; anchor: [number, number] }, at: { x: number; y: number; z: number }, stretch?: number) => {
    const mesh = new THREE.Mesh(square, artMaterial(texture));
    layArt(mesh, texture, placed, at);
    if (stretch !== undefined) mesh.scale.y = stretch;
    mesh.renderOrder = -2;
    group.add(mesh);
  };
  if (art.background && map.levels === undefined) {
    const texture = store.texture(art.background);
    const [x, y, width, height] = art.background.cells ?? [0, 0, map.width, map.height];
    if (texture) lay(texture, { size: width, anchor: [0.5, 0.5] }, { x: x + width / 2, y: BACKGROUND, z: y + height / 2 }, height);
  }
  for (const item of art.scenery) {
    const texture = store.texture(item);
    if (!texture) continue;
    const [x, y, z] = item.at;
    const up = map.levels === undefined ? 0 : z ?? heightOf(map, Math.floor(x), Math.floor(y));
    // What stands above the level a map is cut at is left out, as a piece is.
    if (up > (cutOf(map)?.level ?? up)) continue;
    lay(texture, item, { x: x + item.size / 2, y: up + SCENERY, z: y + item.size / 2 });
  }
}
