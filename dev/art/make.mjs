// Draws the art of the bundled `illustrated` looks (`docs/examples.md`) and
// writes it under `examples/studio/presentation/`. Every image is drawn here,
// for this repo, on a canvas in the Chromium that Playwright installs:
//
//   node dev/art/make.mjs
//
// Chromium's encoders decide the bytes, so another version of it may write
// files that differ and look the same. `FILES` lists what is written.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../examples/studio/presentation/', import.meta.url));
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['C', 'D', 'H', 'S'];

/** Every file the script writes, from `examples/studio/presentation/`, with what draws it. */
export const FILES = [
  { path: 'pathfinder-2e-slice/art/citadel/floor.webp', draw: 'floor', size: [1040, 560] },
  { path: 'pathfinder-2e-slice/art/citadel/rug.jpg', draw: 'rug', size: [256, 256] },
  { path: 'pathfinder-2e-slice/art/fighter.png', draw: 'piece', size: [256, 256], with: { color: '#3a6fb5', emblem: 'sword' } },
  { path: 'pathfinder-2e-slice/art/cleric.png', draw: 'piece', size: [256, 256], with: { color: '#3a6fb5', emblem: 'sun' } },
  { path: 'pathfinder-2e-slice/art/goblin.png', draw: 'piece', size: [256, 256], with: { color: '#b5483a', emblem: 'goblin' } },
  { path: 'gin-rummy/art/cards/back.webp', draw: 'back', size: [248, 344] },
  ...SUITS.flatMap((suit) => RANKS.map((rank) => ({ path: `gin-rummy/art/cards/${rank}${suit}.png`, draw: 'card', size: [248, 344], with: { rank, suit } }))),
];

const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

// Runs in the page: draws one file and gives it back as a data URL.
function drawIn({ draw, size: [w, h], with: given, type }) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d');
  // A small seeded generator, so that every run draws the same picture.
  let seed = 20250;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const suitPath = (suit, x, y, size) => {
    const s = size / 2;
    c.beginPath();
    if (suit === 'D') {
      c.moveTo(x, y - s);
      c.lineTo(x + s * 0.75, y);
      c.lineTo(x, y + s);
      c.lineTo(x - s * 0.75, y);
    } else if (suit === 'H' || suit === 'S') {
      const flip = suit === 'S' ? -1 : 1;
      c.moveTo(x, y + flip * s);
      c.bezierCurveTo(x - s * 1.6, y - flip * s * 0.1, x - s * 0.7, y - flip * s * 1.3, x, y - flip * s * 0.45);
      c.bezierCurveTo(x + s * 0.7, y - flip * s * 1.3, x + s * 1.6, y - flip * s * 0.1, x, y + flip * s);
      if (suit === 'S') {
        c.moveTo(x, y);
        c.lineTo(x + s * 0.4, y + s);
        c.lineTo(x - s * 0.4, y + s);
      }
    } else {
      for (const [dx, dy] of [[0, -0.45], [-0.48, 0.15], [0.48, 0.15]]) {
        c.moveTo(x + dx * s + s * 0.42, y + dy * s);
        c.arc(x + dx * s, y + dy * s, s * 0.42, 0, Math.PI * 2);
      }
      c.moveTo(x, y);
      c.lineTo(x + s * 0.35, y + s);
      c.lineTo(x - s * 0.35, y + s);
    }
    c.closePath();
    c.fill();
  };

  if (draw === 'floor') {
    // Flagstones, one to a cell of the Citadel's 26 by 14, with worn edges.
    const cell = w / 26;
    c.fillStyle = '#6f695f';
    c.fillRect(0, 0, w, h);
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 26; x++) {
        const tone = 168 + Math.floor(random() * 34);
        c.fillStyle = `rgb(${tone + 8}, ${tone + 2}, ${tone - 12})`;
        c.beginPath();
        c.roundRect(x * cell + 1.5, y * cell + 1.5, cell - 3, cell - 3, 4);
        c.fill();
        c.strokeStyle = 'rgba(60, 52, 40, 0.28)';
        c.lineWidth = 1;
        for (let crack = 0; crack < 2; crack++) {
          if (random() < 0.6) continue;
          c.beginPath();
          c.moveTo(x * cell + random() * cell, y * cell + random() * cell);
          c.lineTo(x * cell + random() * cell, y * cell + random() * cell);
          c.stroke();
        }
      }
    }
  } else if (draw === 'rug') {
    c.fillStyle = '#7b2d26';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#d9b25f';
    c.lineWidth = 8;
    c.strokeRect(14, 14, w - 28, h - 28);
    c.lineWidth = 3;
    c.strokeRect(30, 30, w - 60, h - 60);
    c.fillStyle = '#d9b25f';
    for (let i = 0; i < 4; i++) {
      c.save();
      c.translate(w / 2, h / 2);
      c.rotate((i * Math.PI) / 2);
      c.beginPath();
      c.moveTo(0, -78);
      c.lineTo(22, -30);
      c.lineTo(0, -8);
      c.lineTo(-22, -30);
      c.closePath();
      c.fill();
      c.restore();
    }
    c.fillStyle = '#24395c';
    c.beginPath();
    c.arc(w / 2, h / 2, 14, 0, Math.PI * 2);
    c.fill();
  } else if (draw === 'piece') {
    // A round counter as wide as the board's own, clear outside it.
    const r = w * 0.437;
    const shade = c.createRadialGradient(w * 0.4, h * 0.36, r * 0.1, w / 2, h / 2, r);
    shade.addColorStop(0, '#ffffff');
    shade.addColorStop(0.2, given.color);
    shade.addColorStop(1, '#1b1c22');
    c.fillStyle = shade;
    c.beginPath();
    c.arc(w / 2, h / 2, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#f3e6c0';
    c.lineWidth = 7;
    c.beginPath();
    c.arc(w / 2, h / 2, r - 10, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#fbf6e6';
    c.strokeStyle = '#fbf6e6';
    c.lineCap = 'round';
    c.translate(w / 2, h / 2);
    if (given.emblem === 'sword') {
      c.rotate(Math.PI / 4);
      c.fillRect(-7, -78, 14, 104);
      c.beginPath();
      c.moveTo(-7, -78);
      c.lineTo(0, -96);
      c.lineTo(7, -78);
      c.fill();
      c.fillRect(-32, 22, 64, 11);
      c.fillRect(-6, 30, 12, 40);
      c.beginPath();
      c.arc(0, 76, 10, 0, Math.PI * 2);
      c.fill();
    } else if (given.emblem === 'sun') {
      c.beginPath();
      c.arc(0, 0, 30, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = 9;
      for (let ray = 0; ray < 8; ray++) {
        const angle = (ray * Math.PI) / 4;
        c.beginPath();
        c.moveTo(Math.cos(angle) * 44, Math.sin(angle) * 44);
        c.lineTo(Math.cos(angle) * (ray % 2 ? 62 : 76), Math.sin(angle) * (ray % 2 ? 62 : 76));
        c.stroke();
      }
    } else {
      // A goblin's head: wide ears, a narrow chin, two slanted eyes.
      c.beginPath();
      c.moveTo(-34, -30);
      c.lineTo(-84, -52);
      c.lineTo(-44, 6);
      c.quadraticCurveTo(-30, 58, 0, 70);
      c.quadraticCurveTo(30, 58, 44, 6);
      c.lineTo(84, -52);
      c.lineTo(34, -30);
      c.quadraticCurveTo(0, -52, -34, -30);
      c.fill();
      c.fillStyle = '#3a1512';
      for (const side of [-1, 1]) {
        c.beginPath();
        c.moveTo(side * 8, 0);
        c.lineTo(side * 32, -14);
        c.lineTo(side * 28, 6);
        c.closePath();
        c.fill();
      }
      c.fillRect(-14, 36, 28, 5);
    }
  } else if (draw === 'back') {
    c.beginPath();
    c.roundRect(4, 4, w - 8, h - 8, 22);
    c.fillStyle = '#1f4d3a';
    c.fill();
    c.save();
    c.clip();
    c.strokeStyle = '#3c7a5e';
    c.lineWidth = 3;
    for (let i = -h; i < w + h; i += 26) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + h, h);
      c.moveTo(i, h);
      c.lineTo(i + h, 0);
      c.stroke();
    }
    c.restore();
    c.strokeStyle = '#d9b25f';
    c.lineWidth = 6;
    c.beginPath();
    c.roundRect(18, 18, w - 36, h - 36, 12);
    c.stroke();
    c.fillStyle = '#d9b25f';
    c.beginPath();
    c.arc(w / 2, h / 2, 30, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#1f4d3a';
    suitPath('S', w / 2, h / 2, 34);
  } else {
    const { rank, suit } = given;
    const ink = suit === 'D' || suit === 'H' ? '#a3271f' : '#1d2230';
    c.beginPath();
    c.roundRect(4, 4, w - 8, h - 8, 22);
    c.fillStyle = '#fbf3df';
    c.fill();
    c.strokeStyle = '#8a7a55';
    c.lineWidth = 4;
    c.stroke();
    c.strokeStyle = ink;
    c.globalAlpha = 0.35;
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(20, 20, w - 40, h - 40, 10);
    c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '700 104px Georgia, "Times New Roman", serif';
    c.fillText(rank, w / 2, h * 0.31);
    suitPath(suit, w / 2, h * 0.68, 104);
    // The rank and suit again in two corners, the lower one turned about.
    for (const turn of [0, Math.PI]) {
      c.save();
      c.translate(w / 2, h / 2);
      c.rotate(turn);
      c.font = '700 30px Georgia, "Times New Roman", serif';
      c.fillText(rank, -w / 2 + 44, -h / 2 + 46);
      suitPath(suit, -w / 2 + 44, -h / 2 + 78, 24);
      c.restore();
    }
  }
  return canvas.toDataURL(type, 0.86);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const file of FILES) {
    const type = TYPES[file.path.slice(file.path.lastIndexOf('.') + 1)];
    const url = await page.evaluate(drawIn, { ...file, type });
    if (!url.startsWith(`data:${type};base64,`)) throw new Error(`${file.path} was not written as ${type}`);
    mkdirSync(dirname(`${ROOT}${file.path}`), { recursive: true });
    writeFileSync(`${ROOT}${file.path}`, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  }
  await browser.close();
  console.log(`wrote ${FILES.length} files under ${ROOT}`);
}
