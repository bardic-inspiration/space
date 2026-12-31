// A look's model, read into the scene (`docs/board.md`): a `.glb`, a `.gltf`
// with its buffer and textures beside it, or an `.obj` with its `.mtl`. Every
// byte comes through the look's own `open`, so nothing is fetched by a URL
// and the site's content security policy is left as it is. What a model
// carries besides its shape is left out: no animation plays, and its lights
// and cameras are dropped.

import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { beside, typeOf } from '../present/art.ts';

/** What a file's bytes are drawn from. One that is no image is refused. `upright` keeps the picture's first row its top, as glTF counts. */
export type Decode = (blob: Blob, upright?: boolean) => Promise<{ width: number; height: number; close?(): void }>;

/** Why a model can't stand on the board, to follow its path in a sentence. */
export class Refused extends Error {}

export interface Model {
  /** A copy to put in the scene: its base fits one cell, centered over its origin, with its lowest point on the ground. It shares the model's geometry and materials, which are not the copy's to dispose of. */
  copy(): THREE.Object3D;
  /** Gives back every geometry, material and texture the model brought. */
  release(): void;
}

type Open = (asset: string) => Promise<Blob | undefined>;

const short = (text: string) => (text.length > 80 ? `${text.slice(0, 77)}...` : text);

/** Reads a model and what it names beside it. Throws `Refused` with the reason when it can't. */
export async function readModel(asset: string, open: Open, decode: Decode): Promise<Model> {
  const textures: THREE.Texture[] = [];
  const pictures: { close?(): void }[] = [];
  let scene: THREE.Object3D | undefined;
  const release = () => {
    scene?.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const material of [mesh.material ?? []].flat()) material.dispose();
    });
    for (const texture of textures) texture.dispose();
    for (const picture of pictures) picture.close?.();
  };

  /** A file the model names, from the look's folder. */
  const companion = async (named: string): Promise<{ blob: Blob; asset: string }> => {
    const found = beside(asset, named);
    if ('why' in found) throw new Refused(`names ${short(named)}, which ${found.why}`);
    let blob: Blob | undefined;
    try {
      blob = await open(found.asset);
    } catch {
      blob = undefined;
    }
    if (!blob) throw new Refused(`needs ${found.asset}, which is not in the look's folder`);
    return { blob, asset: found.asset };
  };
  const picture = async (blob: Blob, upright: boolean, what: string) => {
    try {
      const decoded = await decode(blob, upright);
      pictures.push(decoded);
      return decoded;
    } catch {
      throw new Refused(`${what}, which can't be read as an image`);
    }
  };
  const textureOf = (image?: unknown): THREE.Texture => {
    const texture = new THREE.Texture(image as TexImageSource | undefined);
    // A decoded picture is already the way up its format wants.
    texture.flipY = false;
    if (image) texture.needsUpdate = true;
    textures.push(texture);
    return texture;
  };

  try {
    const blob = await open(asset).catch(() => undefined);
    if (!blob) throw new Refused('is not in the look\'s folder');
    scene = typeOf(asset) === 'obj' ? await readObj(await blob.text()) : await readGltf(await blob.arrayBuffer());
    for (const extra of scene.getObjectsByProperty('isLight', true).concat(scene.getObjectsByProperty('isCamera', true))) extra.removeFromParent();
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const base = Math.max(size.x, size.z);
    if (box.isEmpty() || !Number.isFinite(base + size.y) || base <= 0) throw new Refused('holds nothing that can stand on a cell');
    const middle = box.getCenter(new THREE.Vector3());
    const stand = new THREE.Group();
    scene.scale.multiplyScalar(1 / base);
    scene.position.sub(new THREE.Vector3(middle.x, box.min.y, middle.z)).divideScalar(base);
    stand.add(scene);
    scene = stand;
    return {
      copy: () => {
        const made = clone(stand);
        made.userData.lent = true;
        return made;
      },
      release,
    };
  } catch (error) {
    release();
    throw error instanceof Refused ? error : new Refused('can\'t be read as a model');
  }

  async function readGltf(bytes: ArrayBuffer): Promise<THREE.Object3D> {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    let refused: unknown;
    const noted = <T>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => {
      refused ??= error;
      throw error;
    });
    /** What a `uri` names: bytes written into it, or a file beside the model. */
    const named = async (uri: string, what: string): Promise<Blob> => {
      const inline = /^data:([^;,]*)((?:;[^;,]*)*),/i.exec(uri);
      if (!inline) return (await companion(decodeURIComponent(uri))).blob;
      try {
        const data = uri.slice(inline[0].length);
        const text = /;base64$/i.test(inline[2]) ? atob(data) : decodeURIComponent(data);
        return new Blob([Uint8Array.from(text, (one) => one.charCodeAt(0))], { type: inline[1] });
      } catch {
        throw new Refused(`holds ${what} that can't be read`);
      }
    };
    const loader = new GLTFLoader();
    // The loader would fetch each buffer and picture by its URL. Both are read here instead, from the look's folder.
    loader.register((parser: GLTFParser) => {
      const json = parser.json as { buffers?: { uri?: string }[]; images?: { uri?: string; bufferView?: number; mimeType?: string }[] };
      const own = parser as unknown as { loadBuffer(index: number): Promise<ArrayBuffer>; loadImageSource(index: number): Promise<THREE.Texture> };
      const carried = own.loadBuffer.bind(parser);
      own.loadBuffer = (index) => {
        const uri = json.buffers![index].uri;
        return uri === undefined ? carried(index) : noted(named(uri, 'a buffer').then((blob) => blob.arrayBuffer()));
      };
      const sources = new Map<number, Promise<unknown>>();
      own.loadImageSource = (index) => {
        const source = json.images![index];
        if (!sources.has(index)) {
          sources.set(index, noted((async () => {
            if (source.uri !== undefined && !/^data:/i.test(source.uri)) {
              const file = await companion(decodeURIComponent(source.uri));
              return picture(file.blob, true, `needs ${file.asset}`);
            }
            const blob = source.uri !== undefined ? await named(source.uri, 'a picture') : new Blob([await parser.getDependency('bufferView', source.bufferView!) as ArrayBuffer], { type: source.mimeType });
            return picture(blob, true, 'holds a picture');
          })()));
        }
        return sources.get(index)!.then((image) => textureOf(image));
      };
      return { name: 'STUDIO_look_folder' };
    });
    let gltf;
    try {
      gltf = await loader.parseAsync(bytes, '');
    } catch (error) {
      throw refused ?? error;
    }
    // A picture that failed leaves the loader a material without it: the model is refused all the same.
    if (refused) throw refused;
    const found = gltf.scene ?? gltf.scenes[0];
    if (!found) throw new Refused('holds no scene');
    return found;
  }

  async function readObj(text: string): Promise<THREE.Object3D> {
    if (!/^[ \t]*v[ \t]+\S/m.test(text)) throw new Refused('can\'t be read as a model');
    const [{ OBJLoader }, { MTLLoader }] = await Promise.all([import('three/examples/jsm/loaders/OBJLoader.js'), import('three/examples/jsm/loaders/MTLLoader.js')]);
    const loader = new OBJLoader();
    const libraries = [...text.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*$/gm)].map((match) => match[1]);
    let refused: unknown;
    const pending: Promise<void>[] = [];
    if (libraries.length > 0) {
      const materials = (await Promise.all(libraries.map(async (library) => (await companion(library)).blob.text()))).join('\n');
      // Each texture a material names is read from the look's folder, and is in place by the time the model is given.
      const manager = new THREE.LoadingManager();
      manager.addHandler(/[\s\S]*/, {
        load: (url: string) => {
          const texture = textureOf();
          pending.push((async () => {
            const file = await companion(url);
            texture.image = await picture(file.blob, false, `needs ${file.asset}`);
            texture.needsUpdate = true;
          })().catch((error: unknown) => {
            refused ??= error;
          }));
          return texture;
        },
      } as unknown as THREE.Loader);
      loader.setMaterials(new MTLLoader(manager).parse(materials, ''));
    }
    const object = loader.parse(text);
    await Promise.all(pending);
    if (refused) throw refused;
    return object;
  }
}
