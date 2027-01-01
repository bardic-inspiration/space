export interface Mesh {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}
/** A shape turned about the vertical axis: `profile` is `[radius, height]` from the bottom up. */
export function lathe(profile: [number, number][], segments?: number, wraps?: number): Mesh;
export function box(low: [number, number, number], high: [number, number, number]): Mesh;
export interface GltfOptions {
  name?: string;
  color?: [number, number, number, number];
  metallic?: number;
  roughness?: number;
  /** A file beside the model, or a picture carried in its buffer. */
  texture?: { uri: string } | { bytes: Uint8Array; mimeType: string };
  /** Adds an animation that moves the mesh. */
  animated?: boolean;
  /** The buffer's file; a `.glb` has none. */
  buffer?: string;
}
export function gltf(mesh: Mesh, options?: GltfOptions): { json: any; bin: Uint8Array };
export function gltfText(json: unknown): Uint8Array;
export function glb(parts: { json: unknown; bin: Uint8Array }): Uint8Array;
export function obj(mesh: Mesh, options?: { name?: string; mtl?: string; texture?: string; color?: [number, number, number] }): { obj: Uint8Array; mtl: Uint8Array };
export function models(): { path: string; bytes: Uint8Array }[];
