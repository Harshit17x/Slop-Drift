// Small, seeded material tiles. Paint once at map load, then let mipmaps retire detail before it shimmers.
// The origin is the lower left, as on a BoxGeometry face. Coordinates wrap so the paving joins at the seams.
import * as THREE from 'three';
import { createRandom } from '../../world/noise.js';

function paint(w, h, base, draw) {
  const bytes = new Uint8Array(w * h * 4);
  function rect(x, y, width, height, hex) {
    for (let v = y; v < y + height; v++) {
      const row = ((v + h) % h) * w;
      for (let u = x; u < x + width; u++) {
        const p = (row + (u + w) % w) * 4;
        bytes[p] = hex >> 16;
        bytes[p + 1] = hex >> 8;
        bytes[p + 2] = hex;
        bytes[p + 3] = 255;
      }
    }
  }
  rect(0, 0, w, h, base);
  draw(rect, createRandom(731 + w + h));
  const texture = new THREE.DataTexture(bytes, w, h);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// Staggered courses. A nick out of one corner, a broken light edge and a short fleck cut into each stone.
// A tile of setts takes the place of a nine-neighbour Voronoi search on every road fragment.
function masonry(w, h, stepX, stepY, tones) {
  return paint(w, h, tones[0], (rect, random) => {
    const roll = (n) => Math.floor(random() * n);
    for (let y = 0; y < h; y += stepY) {
      const offset = roll(stepX);
      let left = offset;
      for (let x = stepX; x <= w; x += stepX) {
        const end = offset + x + (x === w ? 0 : roll(7) - 3);
        const size = end - left - 1, high = stepY - 1, nick = 1 + roll(3);
        const stone = tones[1 + roll(3)];
        rect(left + 1, y, size - 2, high, stone);
        rect(left, y + 1, size, high - 2, stone);
        rect(left, y, nick, nick, tones[0]);
        rect(left + 1, y + high - 1, 3 + roll(size - 5), 1, tones[4]);
        rect(left, y + 2, 1, 2 + roll(high - 4), tones[4]);
        rect(left + 2 + roll(size - 6), y + 2 + roll(high - 4), 1 + roll(3), 1, tones[1]);
        left = end;
      }
    }
  });
}

export function cobbles() {
  const tile = masonry(512, 512, 32, 16, [0x625b66, 0x89818a, 0x989493, 0xa8a09b, 0xc4b9a9]);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  return tile;
}

export function gateStone() {
  return masonry(48, 192, 24, 16, [0x767084, 0xcac4ca, 0xe1dede, 0xf4f2e9, 0xfffdf3]);
}

export function plaster() {
  return paint(192, 112, 0xfff8ed, (rect, random) => {
    for (let i = 0; i < 100; i++) {
      const x = Math.floor(random() * 182), y = Math.floor(random() * 90);
      rect(x, y, 2 + Math.floor(random() * 8), 2, y < 24 ? 0xc3a7a1 : 0xe5d4c5);
    }
    // Dark oak frame, slanting braces and the deep eaves' shadow.
    rect(0, 90, 192, 22, 0xc5ada4);
    for (const x of [0, 64, 121, 185]) {
      rect(x, 0, 7, 112, 0x573e46);
      rect(x + 1, 0, 1, 110, 0xb6865c);
    }
    for (const x of [7, 71, 128]) {
      for (let i = 0; i < 23; i++) {
        rect(x + i, 84 + i, 5, 2, 0x68494a);
        rect(x + 51 - i, 84 + i, 5, 2, 0x68494a);
      }
    }
    for (const y of [10, 78, 103]) {
      rect(0, y, 192, 5, 0x634748);
      rect(0, y + 4, 192, 1, 0xc19162);
    }
  });
}

export function shingles() {
  return paint(192, 96, 0x705365, (rect, random) => {
    for (let y = 0; y < 96; y += 6) {
      for (let x = (y % 12 ? -4 : 0); x < 192 - (y % 12 ? 4 : 0); x += 8) {
        const tint = random() < 0.2 ? 0xfce9cd : random() < 0.4 ? 0xbcabbc : 0xe3d5d4;
        rect(x, y + 2, 7, 4, tint);
        rect(x + 1, y + 1, 5, 1, tint);
        if (random() < 0.4) rect(x + 1, y + 1, 4, 1, 0xffefce);
      }
    }
    rect(0, 92, 192, 4, 0xffefcc);
  });
}

export function leadedGlass() {
  return paint(32, 32, 0x331f30, (rect) => {
    for (const x of [3, 17]) for (const y of [3, 17]) {
      rect(x, y, 12, 12, 0xfff8ea);
      rect(x, y + 8, 12, 4, 0xd3b0a0);
      rect(x, y, 2, 12, 0xad92a4);
      rect(x + 3, y + 5, 1, 5, 0xffffff);
      rect(x + 4, y + 10, 3, 1, 0xffffff);
    }
    rect(2, 1, 28, 1, 0xc79775);
  });
}

// A checkerboard inlay and the castle's little gold crown, legible from both directions.
export function gateSign() {
  return paint(96, 24, 0x2e2030, (rect) => {
    for (const y of [1, 22]) rect(1, y, 94, 1, 0xffbf59);
    for (const x of [1, 93]) rect(x, 2, 2, 20, 0xc58640);
    for (const start of [7, 65]) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      if ((i + j) % 2 === 0) rect(start + i * 4, 6 + j * 4, 4, 4, 0xfff1c4);
    }
    rect(39, 5, 18, 2, 0xffb83b);
    rect(39, 8, 18, 4, 0xffde72);
    for (let i = 0; i < 6; i++) {
      rect(38, 12 + i, 6 - i, 1, 0xffcb50);
      rect(52 + i, 12 + i, 6 - i, 1, 0xffcb50);
      rect(43 + Math.floor(i / 2), 12 + i, 10 - 2 * Math.floor(i / 2), 1, 0xffea9a);
    }
    rect(46, 17, 4, 3, 0xfff1ca);
  });
}
