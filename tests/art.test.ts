// A look's art (`docs/studio.md`): which image a piece gets, what a mistake
// costs, when a file is read, and the two bundled `illustrated` looks.

import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { FILES } from '../dev/art/make.mjs';
import { ArtStore, type Decode } from '../src/board/art.ts';
import { play } from '../src/engine/session.ts';
import { cardsForm, type BoundCards, type CardsItem } from '../src/forms/cards.ts';
import type { BoardKit } from '../src/forms/form.ts';
import type { TokenItem } from '../src/forms/token.ts';
import { StateCache } from '../src/log/cursor.ts';
import type { ArtImage } from '../src/present/art.ts';
import { bindPresentation } from '../src/present/presentation.ts';
import type { PresentationDoc } from '../src/present/types.ts';
import { viewFor } from '../src/present/view.ts';
import { MemoryFiles, assetReads } from '../src/project/files.ts';
import { Project } from '../src/project/project.ts';
import { checkDoc } from '../src/project/schemas.ts';
import { compiledOf, exampleArt, exampleFiles } from './helpers.ts';

const PF = 'pathfinder-2e-slice';
const art = exampleArt();
const files = new MemoryFiles(exampleFiles(), 'Examples', {}, art);
const project = await Project.open(files);
const lookAt = (ruleset: string, look: string) => `studio/presentation/${ruleset}/${look}.yaml`;
const lookOf = (ruleset: string, look: string) => project.doc<PresentationDoc>(lookAt(ruleset, look))!;
const citadel = compiledOf(project, PF, 'citadel');
const roadside = compiledOf(project, PF, '@roadside');
const start = (compiled = citadel) => new StateCache(play(compiled, 1).log).at(compiled.scenario.setup.length);

/** The Citadel's `default` look with art of its own. */
const withArt = (given: unknown, compiled = citadel) => bindPresentation({ ...lookOf(PF, 'default'), art: given } as PresentationDoc, compiled, 'tried');
const pieces = (presentation: ReturnType<typeof withArt>, compiled = citadel) =>
  Object.fromEntries(presentation.layout(start(compiled)).flatMap(({ items }) => items as TokenItem[]).filter((item) => item.entity).map((item) => [item.entity!, item.art?.asset]));

describe('which art a piece gets', () => {
  const creature = { image: 'art/any.png', by: 'self.name', values: { Fighter: { image: 'art/fighter.png' } }, entities: { cleric: { image: 'art/her.png' }, fighter: { image: 'art/him.png' } } };
  const ids = Object.keys(start().entities).filter((id) => start().entities[id].kind === 'creature');
  const goblin = ids.find((id) => start().entities[id].fields.name === 'Goblin Warrior')!;

  test('its own entry under `entities`, before the value `by` gives', () => {
    const found = pieces(withArt({ scenarios: ['citadel'], instruments: { creature } }));
    expect(found.fighter).toBe('art/him.png');
    expect(found.cleric).toBe('art/her.png');
  });

  test('else the entry of `values` that `by` gives', () => {
    const found = pieces(withArt({ scenarios: ['citadel'], instruments: { creature: { ...creature, entities: { cleric: creature.entities.cleric } } } }));
    expect(found.fighter).toBe('art/fighter.png');
  });

  test('else the instrument\'s own', () => {
    expect(pieces(withArt({ scenarios: ['citadel'], instruments: { creature } }))[goblin]).toBe('art/any.png');
  });

  test('else the plain form', () => {
    const presentation = withArt({ scenarios: ['citadel'], instruments: { creature: { by: 'self.name', values: creature.values } } });
    expect(pieces(presentation)[goblin]).toBeUndefined();
    expect(pieces(presentation).fighter).toBe('art/fighter.png');
    expect(presentation.issues).toEqual([]);
  });

  test('an entry takes the instrument\'s `size` and `anchor` unless it gives its own', () => {
    const presentation = withArt({ scenarios: ['citadel'], instruments: { creature: { size: 1.5, anchor: [0.5, 0.8], by: 'self.name', values: { Fighter: { image: 'art/fighter.png' }, Cleric: { image: 'art/cleric.png', size: 2 } } } } });
    const items = presentation.layout(start()).flatMap(({ items: all }) => all as TokenItem[]);
    expect(items.find((item) => item.entity === 'fighter')!.art).toMatchObject({ size: 1.5, anchor: [0.5, 0.8] });
    expect(items.find((item) => item.entity === 'cleric')!.art).toMatchObject({ size: 2, anchor: [0.5, 0.8] });
  });
});

describe('opting in', () => {
  test('a scenario the look lists gets its art, and another of the same ruleset gets the same look without it', () => {
    const doc = lookOf(PF, 'illustrated');
    const listed = bindPresentation(doc, citadel, 'illustrated');
    const other = bindPresentation(doc, roadside, 'illustrated');
    expect(listed.art?.background?.asset).toBe('art/citadel/floor.webp');
    expect(Object.values(pieces(listed)).filter(Boolean).length).toBe(5);
    expect(other.art).toBeUndefined();
    expect(Object.values(pieces(other, roadside)).filter(Boolean)).toEqual([]);
    expect(other.issues).toEqual([]);
    // But for the art, the two are the look that `default` is.
    const plain = bindPresentation(lookOf(PF, 'default'), roadside);
    expect(other.layout(start(roadside)).map(({ items }) => items)).toEqual(plain.layout(start(roadside)).map(({ items }) => items));
    expect(other.components.map((one) => one.name)).toEqual(plain.components.map((one) => one.name));
  });

  test('art with no `scenarios` is drawn in none, and says so', () => {
    const presentation = withArt({ background: { image: 'art/citadel/floor.webp' } });
    expect(presentation.art).toBeUndefined();
    expect(presentation.issues.map((issue) => issue.path)).toEqual(['art.scenarios']);
  });
});

describe('what goes wrong when the look is read', () => {
  const sound = { image: 'art/fighter.png' };
  const tried = (given: Record<string, unknown>, compiled = citadel) => withArt({ scenarios: [compiled.scenario.doc.scenario.id], ...given }, compiled);

  test.each([
    ['an unsupported extension', 'art/hero.gif', /not an image the board draws/],
    ['a path that climbs out of the look\'s folder', '../chess/art/king.png', /outside the look's folder/],
    ['a path from the root', '/art/hero.png', /outside the look's folder/],
    ['a URL', 'https://example.com/hero.png', /is a URL/],
  ])('%s is an issue that names the key and the asset, and only that piece falls back', (_what, asset, why) => {
    const presentation = tried({ instruments: { creature: { by: 'self.name', values: { Fighter: { image: asset }, Cleric: sound } } } });
    expect(presentation.issues).toEqual([{ path: 'art.instruments.creature.values.Fighter.image', message: expect.stringMatching(why) }]);
    expect(presentation.issues[0].message).toContain(asset);
    expect(pieces(presentation)).toMatchObject({ fighter: undefined, cleric: 'art/fighter.png' });
  });

  test('a `background` on a map with levels is an issue, and the scenery is still drawn', () => {
    const bridge = compiledOf(project, 'dnd-5e-2024', '@ravine-bridge');
    const presentation = bindPresentation({ ...lookOf('dnd-5e-2024', 'default'), art: { scenarios: ['ravine-bridge'], background: { image: 'art/floor.webp' }, scenery: [{ image: 'art/rug.jpg', at: [2, 2] }] } } as PresentationDoc, bridge, 'tried');
    expect(presentation.issues).toEqual([{ path: 'art.background', message: expect.stringContaining('art/floor.webp') }]);
    expect(presentation.issues[0].message).toMatch(/has levels/);
    expect(presentation.art?.background).toBeUndefined();
    expect(presentation.art?.scenery.map((item) => item.asset)).toEqual(['art/rug.jpg']);
  });

  test('an instrument the look lacks is an issue, and the others keep their art', () => {
    const presentation = tried({ instruments: { ghost: { image: 'art/ghost.png' }, creature: sound } });
    expect(presentation.issues).toEqual([{ path: 'art.instruments.ghost', message: expect.stringContaining('art/ghost.png') }]);
    expect(presentation.issues[0].message).toMatch(/no instrument "ghost"/);
    expect(pieces(presentation).fighter).toBe('art/fighter.png');
  });

  test('the issue is placed in the look file, on the line of its key', () => {
    const path = lookAt(PF, 'broken');
    project.write(path, `${project.text(lookAt(PF, 'default'))}\nart:\n  scenarios: [citadel]\n  instruments:\n    creature:\n      image: art/hero.gif\n`);
    const { doc, issues } = project.studioDoc<PresentationDoc>('presentation', path);
    expect(issues).toEqual([]);
    const [issue] = bindPresentation(doc, citadel, 'broken').issues;
    const placed = project.place(path, issue.path.split('.'), issue);
    expect(placed.file).toBe(path);
    expect(project.text(path)!.split('\n')[placed.line! - 1]).toContain('art/hero.gif');
    project.remove(path);
  });

  test.each([
    ['is not a table of keys', 7],
    ['has a key it does not know', { scenarios: ['citadel'], models: [] }],
    ['gives scenery no place', { scenarios: ['citadel'], scenery: [{ image: 'art/rug.jpg' }] }],
    ['gives art to the map', { scenarios: ['citadel'], instruments: { ground: sound } }],
  ])('a mistake under `art` leaves the rest of the look working: one that %s', (_what, given) => {
    const doc = { ...lookOf(PF, 'default'), art: given } as PresentationDoc;
    // The schema leaves `art` to the binding, so the look is not set aside whole.
    expect(checkDoc('presentation', doc)).toEqual([]);
    const presentation = bindPresentation(doc, citadel, 'tried');
    const plain = bindPresentation(lookOf(PF, 'default'), citadel);
    expect(presentation.issues.length).toBeGreaterThan(0);
    expect(presentation.issues.every((issue) => issue.path.startsWith('art'))).toBe(true);
    expect(presentation.components.map((one) => one.name)).toEqual(plain.components.map((one) => one.name));
    expect(presentation.layout(start()).map(({ items }) => items)).toEqual(plain.layout(start()).map(({ items }) => items));
    expect([...presentation.sentences.intent.keys()]).toEqual([...plain.sentences.intent.keys()]);
  });
});

/** Reads a file as an image if its first bytes are an image's. */
const decode: Decode = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = String.fromCharCode(...bytes.slice(0, 12));
  if (!(text.startsWith('\x89PNG') || text.startsWith('\xff\xd8\xff') || (text.startsWith('RIFF') && text.slice(8) === 'WEBP'))) throw new Error('not an image');
  return { width: 2, height: 1 };
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('reading the files', () => {
  const open = (rel: string) => project.asset(`studio/presentation/${PF}/${rel}`);
  const bound = (given: unknown) => bindPresentation({ ...lookOf(PF, 'default'), art: given } as PresentationDoc, citadel, 'tried', open);

  test('no asset is read when a project opens, nor when a look that names some is bound', async () => {
    const before = assetReads.length;
    const opened = await Project.open(new MemoryFiles(exampleFiles(), 'Examples', {}, art));
    bindPresentation(opened.doc<PresentationDoc>(lookAt(PF, 'illustrated')), citadel, 'illustrated', open).layout(start());
    expect(assetReads.length).toBe(before);
  });

  test('PNG, JPEG and WebP are each read once, when first drawn, and let go with the look', async () => {
    const presentation = bindPresentation(lookOf(PF, 'illustrated'), citadel, 'illustrated', open);
    let ready = 0;
    const store = new ArtStore(() => { ready += 1; }, decode);
    store.use(presentation.art);
    const images: ArtImage[] = [presentation.art!.background!, ...presentation.art!.scenery.filter((item) => !item.model), { asset: 'art/fighter.png', key: 'k' }];
    const before = assetReads.length;
    expect(images.map((image) => store.texture(image))).toEqual([null, null, null]);
    for (const image of images) store.texture(image);
    await settled();
    expect(assetReads.slice(before)).toEqual(images.map((image) => `studio/presentation/${PF}/${image.asset}`));
    expect(images.map((image) => store.texture(image) instanceof THREE.Texture)).toEqual([true, true, true]);
    expect([ready, store.count, presentation.issues]).toEqual([3, 3, []]);
    store.use(undefined);
    expect(store.count).toBe(0);
  });

  test('a missing file and a corrupt one are each an issue that names the key and the asset, and the rest are drawn', async () => {
    files.assets.set(`studio/presentation/${PF}/art/torn.png`, new Blob(['not an image at all']));
    const presentation = bound({ scenarios: ['citadel'], background: { image: 'art/lost.webp' }, scenery: [{ image: 'art/torn.png', at: [1, 1] }, { image: 'art/citadel/rug.jpg', at: [4, 4] }] });
    const late: string[] = [];
    presentation.onIssue = (issue) => late.push(issue.path);
    const store = new ArtStore(() => {}, decode);
    store.use(presentation.art);
    const images = [presentation.art!.background!, ...presentation.art!.scenery];
    for (const image of images) store.texture(image);
    await settled();
    expect(presentation.issues).toEqual([
      { path: 'art.background.image', message: 'art/lost.webp is not in the look\'s folder' },
      { path: 'art.scenery.0.image', message: 'art/torn.png can\'t be read as an image' },
    ]);
    expect(late).toEqual(['art.background.image', 'art.scenery.0.image']);
    expect(images.map((image) => store.texture(image) !== null)).toEqual([false, false, true]);
    // Asked for again, a file that failed is neither read nor reported a second time.
    const reads = assetReads.length;
    for (const image of images) store.texture(image);
    await settled();
    expect([assetReads.length, presentation.issues.length]).toEqual([reads, 2]);
  });

  test('a file still being read when the look changes is dropped', async () => {
    const presentation = bound({ scenarios: ['citadel'], background: { image: 'art/citadel/floor.webp' } });
    let ready = 0;
    const store = new ArtStore(() => { ready += 1; }, decode);
    store.use(presentation.art);
    store.texture(presentation.art!.background!);
    store.use(undefined);
    await settled();
    expect([ready, store.count]).toEqual([0, 0]);
  });
});

describe('cards', () => {
  const GIN = 'gin-rummy';
  const gin = compiledOf(project, GIN, '@to-100');
  const { log } = play(gin, 1);
  const cache = new StateCache(log);
  const presentation = bindPresentation(lookOf(GIN, 'illustrated'), gin, 'illustrated');
  /** Mounts every cards instrument on a kit that notes each image asked for. */
  const asked = (state: ReturnType<typeof cache.at>): string[] => {
    const found: string[] = [];
    const kit: BoardKit = {
      group: new THREE.Group(), theme: () => ({ background: '#fff', plane: '#fff', grid: '#ccc', ink: '#000', muted: '#888', face: '#eee', accent: '#36b', good: '#393', bad: '#b43', dim: '#aaa' }),
      label: () => new THREE.Sprite(), texture: () => new THREE.Texture(), glide: () => {}, layerHidden: () => false,
      image: (image) => (found.push(image.asset), null),
      model: () => null,
    };
    for (const { instrument, items } of presentation.layout(state)) {
      if (instrument.form.id === 'cards') cardsForm.mount(instrument.bound as BoundCards, kit).update(items as CardsItem[], { animate: false });
    }
    return found;
  };
  const faceOf = (card: number) => `art/cards/${({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' } as Record<number, string>)[Math.floor(card / 4) + 2] ?? Math.floor(card / 4) + 2}${'CDHS'[card % 4]}.png`;
  const dealt = cache.at(log.findIndex((entry) => entry.t === 'intent'));
  const hands = Object.fromEntries(Object.entries(dealt.entities).filter(([, entity]) => entity.kind === 'player').map(([id, entity]) => [id, entity.fields.hand as number[]]));

  test('a face is the file its rank and suit name, and a pile face down is `back`', () => {
    const found = asked(dealt);
    for (const hand of Object.values(hands)) for (const card of hand) expect(found).toContain(faceOf(card));
    expect(found).toContain('art/cards/back.webp');
    // The stock's own cards are face down, so none of their faces is asked for.
    for (const card of dealt.game.stock as number[]) expect(found).not.toContain(faceOf(card));
    expect(new Set(found).size).toBe(22);
  });

  test('seen as one player, the faces the viewer can\'t see are never asked for: the other hand draws `back`', () => {
    const [viewer, other] = Object.keys(hands);
    const found = asked(viewFor(gin, dealt, viewer));
    for (const card of hands[viewer]) expect(found).toContain(faceOf(card));
    for (const card of hands[other]) expect(found).not.toContain(faceOf(card));
    expect(found.filter((asset) => asset === 'art/cards/back.webp').length).toBe(2);
  });

  test('every face the deck holds has a file', () => {
    for (let card = 0; card < 52; card++) expect(art[`studio/presentation/${GIN}/${faceOf(card)}`], faceOf(card)).toBeDefined();
  });
});

describe('the bundled looks', () => {
  test.each([[PF, 'citadel', citadel], ['gin-rummy', '@to-100', undefined]] as const)('%s has an `illustrated` look that binds with no issue and names only files that are there', (ruleset, variant, compiled) => {
    const { doc, issues } = project.studioDoc<PresentationDoc>('presentation', lookAt(ruleset, 'illustrated'));
    const presentation = bindPresentation(doc, compiled ?? compiledOf(project, ruleset, variant), 'illustrated');
    expect([issues, presentation.issues]).toEqual([[], []]);
    expect(presentation.art).toBeDefined();
    const named = [...JSON.stringify((doc as { art: unknown }).art).matchAll(/"(art\/[^"{]+)"/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const asset of named) expect(art[`studio/presentation/${ruleset}/${asset}`], asset).toBeDefined();
  });

  test.each([PF, 'gin-rummy'])('%s: `illustrated` is the `default` look with `art` and a title of its own, and nothing else', (ruleset) => {
    const { art: added, presentation: titled, ...rest } = lookOf(ruleset, 'illustrated') as PresentationDoc & { art: unknown };
    const { presentation, ...plain } = lookOf(ruleset, 'default');
    expect(added).toBeDefined();
    expect(rest).toEqual(plain);
    expect({ ...titled, title: presentation.title }).toEqual(presentation);
  });

  test('every image is one the script in the repo writes, in each of the three formats', async () => {
    const written = FILES.map((file: { path: string }) => `studio/presentation/${file.path}`).sort();
    // The models beside them are held to the script in `tests/model.test.ts`.
    const images = Object.entries(art).filter(([path]) => /\.(png|jpe?g|webp)$/.test(path));
    expect(images.map(([path]) => path).sort()).toEqual(written);
    const kinds = new Set<string>();
    for (const [path, blob] of images) {
      await expect(decode(blob), path).resolves.toBeDefined();
      kinds.add(path.slice(path.lastIndexOf('.') + 1));
    }
    expect([...kinds].sort()).toEqual(['jpg', 'png', 'webp']);
  });
});
