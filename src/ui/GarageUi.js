// Pure markup and data helpers for the Wreckfest-inspired Garage, Forza-style Map Chooser,
// and Title/Loading Start Gate. Kept DOM-free so tests can exercise sorting and formatting in Node.

import { MULTIPLAYER_COMING_SOON } from '../config.js';
import { CARS } from '../vehicle/cars.js';
import { DEFAULT_MAP, MAPS } from '../world/maps.js';
import { MAP_UNLOCKS } from '../meta/catalog.js';
import { ICON } from './icons.js';

// CrazyGames provides fullscreen itself and forbids in-game fullscreen buttons.
const IS_CRAZY = typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export const HUB_TABS = Object.freeze([
  Object.freeze({ id: 'home', label: 'HOME', crumb: 'WELCOME BACK', heading: 'HOME' }),
  Object.freeze({ id: 'map', label: 'DRIVE NOW', crumb: 'SELECT REGION', heading: 'DRIVE NOW' }),
  Object.freeze({ id: 'garage', label: 'MY GARAGE', crumb: 'VIEW CARS', heading: 'MY GARAGE' }),
  // Off the bar too: the daily / contracts / rivals board, opened from the challenge rows on Drive Now.
  Object.freeze({ id: 'events', label: 'EVENTS', crumb: 'EVENTS & DAILY', heading: 'EVENTS', bar: false }),
  Object.freeze({ id: 'achievements', label: 'CHALLENGES', crumb: 'DRIVER LOG', heading: 'CHALLENGES' }),
  Object.freeze({ id: 'party', label: 'DRIVER CLUB', crumb: MULTIPLAYER_COMING_SOON ? 'COMING SOON' : 'CONVOY LOBBY', heading: 'DRIVER CLUB' }),
  // Off the tab bar (bar: false): Leaderboard opens from World Tour and results, Options from the gear.
  Object.freeze({ id: 'leaderboard', label: 'LEADERBOARD', crumb: 'TIME SHEETS', heading: 'LEADERBOARD', bar: false }),
  Object.freeze({ id: 'settings', label: 'OPTIONS', crumb: 'TUNING & SETUP', heading: 'OPTIONS', bar: false }),
]);

export const CAR_SORT_MODES = Object.freeze([
  Object.freeze({ id: 'default', label: 'DEFAULT' }),
  Object.freeze({ id: 'class', label: 'BY CLASS' }),
  Object.freeze({ id: 'favorites', label: 'FAVORITES' }),
  Object.freeze({ id: 'name', label: 'BY NAME' }),
]);

const HAS_URL = typeof import.meta.url === 'string';
export const TITLE_BACKDROP_URL = HAS_URL ? new URL('../assets/ui/title-backdrop.webp', import.meta.url).href : '';

export const MAP_SUBTITLES = {
  paper: 'PaperRazzi · A Pop-up Storybook Countryside',
  lunar: 'Earthrise · Lunar Rally',
  clay: 'Doughnut Meadows · A Stop-Motion Orchard',
  tokyo: '<span lang="ja">東京・深夜</span> · Tokyo After Hours',
  hollow: 'Hollow Creek · The Forgotten Town',
  mussoorie: '<span lang="hi">मसूरी</span> · Mussoorie · Landour',
  alpine: 'Alpine Peak · High Summit Hairpins',
  jungle: 'Monsoon Run · Emerald Valley Pass',
  apex: 'APEX Grand Prix · International Motorsport Park',
};

export function mapSubtitleMarkup(mapId, map = null) {
  if (MAP_SUBTITLES[mapId]) return MAP_SUBTITLES[mapId];
  return escHtml(map?.label || mapId || MAPS[DEFAULT_MAP].label);
}

/** Sort vehicles cleanly according to the active Wreckfest-style garage sort mode. */
export function sortCars(cars = CARS, sortMode = 'default', favorites = []) {
  const favSet = new Set(Array.isArray(favorites) ? favorites : []);
  const list = cars.slice();
  if (sortMode === 'class') {
    return list.sort((a, b) => (b.classRank || 0) - (a.classRank || 0) || a.label.localeCompare(b.label));
  }
  if (sortMode === 'name') {
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }
  if (sortMode === 'favorites') {
    return list.sort((a, b) => Number(favSet.has(b.id)) - Number(favSet.has(a.id)) || (b.classRank || 0) - (a.classRank || 0));
  }
  return list;
}

/** Format the 4 primary rating bars shown in the Wreckfest-style Garage inspector. */
export function carRatingRows(car) {
  const r = car?.ratings || { acceleration: 6.5, topSpeed: 6.5, handling: 7.0, control: 7.5 };
  const fourthLabel = car?.drivetrain === 'AWD' ? 'TRAIL & GRIP' : 'DRIFT CONTROL';
  return [
    { id: 'acceleration', label: 'ACCELERATION', value: r.acceleration, icon: ICON.gauge },
    { id: 'topSpeed', label: 'MAX. SPEED', value: r.topSpeed, icon: ICON.speed },
    { id: 'handling', label: 'HANDLING', value: r.handling, icon: ICON.wheel },
    { id: 'control', label: fourthLabel, value: r.control, icon: ICON.shield },
  ];
}

/** Compact top-down schematic SVG highlighting the driven wheels (RWD vs AWD). */
export function driveUnitSvg(drivetrain = 'RWD') {
  const awd = drivetrain === 'AWD' || drivetrain === '4WD';
  const frontFill = awd ? 'var(--marigold)' : 'rgba(244,241,232,0.22)';
  const rearFill = 'var(--marigold)';
  return `
    <svg class="sdh-du-svg" viewBox="0 0 64 40" aria-hidden="true">
      <rect x="10" y="3" width="12" height="7" rx="1.5" fill="${frontFill}" stroke="var(--ink)" stroke-width="1.5"/>
      <rect x="42" y="3" width="12" height="7" rx="1.5" fill="${rearFill}" stroke="var(--ink)" stroke-width="1.5"/>
      <rect x="10" y="30" width="12" height="7" rx="1.5" fill="${frontFill}" stroke="var(--ink)" stroke-width="1.5"/>
      <rect x="42" y="30" width="12" height="7" rx="1.5" fill="${rearFill}" stroke="var(--ink)" stroke-width="1.5"/>
      <path d="M16 10v20M48 10v20M16 20h32" stroke="var(--chalk)" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="48" cy="20" r="3" fill="var(--marigold)" stroke="var(--ink)" stroke-width="1.4"/>
      ${awd ? '<circle cx="16" cy="20" r="3" fill="var(--marigold)" stroke="var(--ink)" stroke-width="1.4"/>' : ''}
      <path d="M4 20h6M5 17l-3 3 3 3" stroke="var(--marigold)" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
}

/** Category pill metadata for Forza-style event selector cards. */
export function eventCategoryBadge(mode) {
  if (!mode) return { tag: 'EVENT', cls: 'is-road' };
  if (mode.id === 'roam') return { tag: 'FREE ROAM', cls: 'is-roam' };
  if (mode.id === 'drift') return { tag: 'DRIFT ZONE', cls: 'is-drift' };
  if (mode.id === 'climb' || mode.id === 'peak') return { tag: 'HILL CLIMB', cls: 'is-climb' };
  if (mode.id === 'descent' || mode.id === 'peakdown') return { tag: 'TOUGE', cls: 'is-touge' };
  return { tag: 'CIRCUIT', cls: 'is-road' };
}

let partSvgSeq = 0;

/**
 * Shaded parts for the tuning cards. The engine illustration tracks the next upgrade.
 * Kits and colour accents mirror the available hardware.
 */
export function tuningPartSvg(slotId, stage = 0) {
  const accent = stage >= 3 ? '#6dff8b' : stage > 0 ? '#f2b01e' : '#8c96a1';
  // Gradient ids are unique per drawing: a duplicate id resolves to the first copy, which may sit in a hidden pane.
  const seq = (partSvgSeq += 1);
  const id = (name) => `sdp-${slotId}-${seq}-${name}`;
  const metal = (name, a, b, c) => `<linearGradient id="${id(name)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="0.5" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`;
  const radial = (name, a, b) => `<radialGradient id="${id(name)}" cx="0.38" cy="0.32" r="0.75"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`;
  const bounds = { tires: '37 2 85 86', engine: '21 2 126 86', nitro: '14 3 136 86', chassis: '15 0 123 90' };
  const wrap = (defs, body) => `<svg class="sdh-part-svg" viewBox="${bounds[slotId]}" aria-hidden="true"><defs>${defs}</defs>${body}</svg>`;

  if (slotId === 'tires') {
    const compound = ['#eaeef7','#3bdeff','#ffbe25'][Math.min(stage,2)];
    const spokes = [0, 72, 144, 216, 288].map((a) => `<path d="M0 -5.5 L-3.2 -19 Q0 -21 3.2 -19 Z" fill="url(#${id('rim')})" stroke="#4a525c" stroke-width="0.6" transform="rotate(${a})"/>`).join('');
    const tread = Array.from({ length: 13 }, (_, i) => {
      const t = -1.2 + (i / 12) * 2.4;
      const y = 45 + Math.sin(t) * 36;
      const w = Math.cos(t) * 13;
      return `<path d="M${(70 + w * 0.35).toFixed(1)} ${(y - 1.6).toFixed(1)} h${(w * 1.1).toFixed(1)} l2 3.2 h${(-w * 1.1).toFixed(1)} z" fill="#2c3036"/>`;
    }).join('');
    return wrap(
      `${radial('rim', '#f4f7fa', '#8f99a4')}${metal('tyre', '#30343a', '#16181c', '#0b0c0e')}${radial('disc', '#b9c0c8', '#5b636c')}`,
      `<ellipse cx="88" cy="45" rx="26" ry="38" fill="#0d0e10"/>
       <path d="M70 7 L88 7 A26 38 0 0 1 88 83 L70 83 Z" fill="url(#${id('tyre')})"/>
       ${stage<2 ? tread : ''}
       <ellipse cx="70" cy="45" rx="26" ry="38" fill="#121316" stroke="${compound}" stroke-width="2"/>
       <ellipse cx="70" cy="45" rx="20.5" ry="30" fill="#07080a"/>
       <text x="70" y="13.5" text-anchor="middle" font-size="4.2" font-weight="700" fill="${compound}" letter-spacing="0.6">SD ///</text>
       <g transform="translate(70 45) scale(0.86 1.26)">
         <circle r="22" fill="url(#${id('rim')})"/>
         <circle r="20.3" fill="#1b1e23"/>
         <circle r="16" fill="url(#${id('disc')})"/>
         <path d="M-13 -9 A16 16 0 0 1 -2 -15.8" fill="none" stroke="#cc2f2f" stroke-width="4.5"/>
         ${spokes}
         <circle r="20.6" fill="none" stroke="${accent}" stroke-width="1.3"/>
         <circle r="5.8" fill="#2a2f36" stroke="#9aa3ad" stroke-width="0.8"/>
         <circle r="2.6" fill="${accent}"/>
       </g>`,
    );
  }

  if (slotId === 'nitro') {
    if (stage > 0) {
      const cryo = stage >= 2;
      const tank = `<rect x="-16" y="21" width="32" height="62" rx="14" fill="url(#${id('tank')})"/>
        <rect x="-7" y="14" width="14" height="9" rx="2" fill="#db9d32"/>
        <rect x="-10" y="9" width="20" height="6" rx="2" fill="${cryo?'#25ccff':'#ed331b'}"/>
        <rect x="-16" y="40" width="32" height="18" fill="${cryo?'#172d50':'#f2f4f7'}"/>
        <text x="0" y="53" text-anchor="middle" font-size="11" font-weight="900" fill="${cryo?'#fff':'#123a86'}">N₂O</text>
        ${cryo ? '<path d="M-16 30 H16 M-16 35 H16 M-16 63 H16" stroke="#16dfff" stroke-width="3"/>' : ''}`;
      return wrap(
        metal('tank',cryo?'#eafcff':'#659bff',cryo?'#b8e0eb':'#234cc3',cryo?'#416c89':'#0c2456'),
        `<path d="M57 16 H110" stroke="#c5ceda" stroke-width="6"/>
        <g transform="translate(58 0)">${tank}</g><g transform="translate(108 0)">${tank}</g>
        <rect x="35" y="72" width="96" height="10" rx="3" fill="#444d60"/>
        ${cryo ? [48,62,76,90,104,118].map(x=>`<rect x="${x}" y="69" width="6" height="16" fill="#eda634"/>`).join('') : ''}`,
      );
    }
    return wrap(
      `<linearGradient id="${id('body')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b8fe8"/><stop offset="0.35" stop-color="#2a63c9"/><stop offset="1" stop-color="#123a86"/></linearGradient>
       ${metal('brass', '#f6d78a', '#c89a32', '#7d5b14')}${metal('steel', '#e9edf1', '#a5aeb8', '#5c656f')}${radial('gauge', '#ffffff', '#c9d0d8')}`,
      `<path d="M128 49 C142 50 146 62 138 72 C132 80 120 78 112 82" fill="none" stroke="#3a3f46" stroke-width="5" stroke-linecap="round"/>
       <path d="M128 49 C142 50 146 62 138 72 C132 80 120 78 112 82" fill="none" stroke="#8a929b" stroke-width="5" stroke-linecap="round" stroke-dasharray="1.6 1.6" opacity="0.8"/>
       <rect x="106" y="78" width="9" height="8" rx="1.5" fill="url(#${id('brass')})"/>
       <rect x="20" y="28" width="94" height="36" rx="18" fill="url(#${id('body')})" stroke="#0b2559" stroke-width="1"/>
       <rect x="26" y="31" width="80" height="5" rx="2.5" fill="#ffffff" opacity="0.22"/>
       <rect x="44" y="34" width="44" height="24" rx="2" fill="#f2f4f7"/>
       <rect x="44" y="34" width="44" height="4" fill="${accent}"/>
       <text x="66" y="52.5" text-anchor="middle" font-size="12" font-weight="900" font-style="italic" fill="#123a86">N₂O</text>
       <rect x="113" y="39" width="10" height="14" rx="2" fill="url(#${id('steel')})"/>
       <rect x="122" y="42" width="8" height="8" rx="1.5" fill="url(#${id('brass')})"/>
       <rect x="116" y="30" width="4" height="9" fill="url(#${id('brass')})"/>
       <circle cx="118" cy="22" r="9.5" fill="#2b2f35"/>
       <circle cx="118" cy="22" r="7.8" fill="url(#${id('gauge')})"/>
       <path d="M112.6 25 A6 6 0 1 1 123.4 25" fill="none" stroke="#7c858f" stroke-width="0.9" stroke-dasharray="0.8 1.6"/>
       <path d="M118 22 L${stage >= 3 ? '123 18' : stage > 0 ? '121 16.5' : '114 17.5'}" stroke="${stage > 0 ? '#d23a2a' : '#555'}" stroke-width="1.4" stroke-linecap="round"/>
       <circle cx="118" cy="22" r="1.4" fill="#222"/>`,
    );
  }

  if (slotId === 'chassis') {
    const ceramic = stage >= 2;
    const tone = ['#f79533','#ee3625','#ffc13c'][Math.min(2,stage)];
    const holes = Array.from({length:ceramic ? 15 : stage ? 13 : 8},(_,i) =>
      ceramic ? `<g transform="rotate(${i*24})"><circle cy="-19" r="1.7"/><circle cx="2" cy="-25" r="1.7"/></g>`
        : `<path d="M0 -16 L5 -27" stroke="#46505c" stroke-width="1.6" transform="rotate(${360*i/(stage?13:8)})"/>`).join('');
    const piston = (cy) => `<circle cx="105" cy="${cy}" r="8" fill="#171b23" opacity=".65"/>
      <circle cx="105" cy="${cy}" r="5.5" fill="${tone}"/><circle cx="105" cy="${cy}" r="2" fill="#33241d"/>`;
    return wrap(
      `${radial('disc',ceramic?'#a1a9bc':'#f0f4f7',ceramic?'#515966':'#838e9e')}${metal('brake',tone,'#fff3cf',tone)}`,
      `<g transform="translate(54 45)">
        <circle r="35" fill="#404853"/>
        <circle r="33" fill="url(#${id('disc')})" stroke="#bec6ce"/>
        <g fill="#17191e">${holes}</g>
        <circle r="14" fill="#3c444f"/><circle r="6" fill="#181d27"/>
        ${[0,72,144,216,288].map(a=>`<circle cy="-10" r="1.75" fill="#ddd" transform="rotate(${a})"/>`).join('')}
      </g>
      <rect x="86" y="12" width="31" height="66" rx="10" fill="#30363e"/>
      <rect x="90" y="15" width="35" height="60" rx="10" fill="${tone}"/>
      <path d="M118 23 V66" stroke="url(#${id('brake')})" stroke-width="5"/>
      ${(stage ? [26,45,64] : [34,56]).map(piston).join('')}`
    );
  }

  // The engine card illustrates the next purchase. At maximum stage it keeps the forged kit.
  if (slotId === 'engine' && stage === 0) {
    const pleats = Array.from({length:12}, (_,i) =>
      `<path d="M40 ${24+i*3.7} L88 ${15+i*5.3}" stroke="#680f18" stroke-width="2"/>`).join('');
    return wrap(
      `${metal('rubber','#222632','#4b5464','#0e1016')}${metal('cotton','#9c1016','#ff5148','#830e16')}
       ${metal('steel','#6a7787','#f5fcff','#556174')}`,
      `<g transform="rotate(-9 84 46)">
        <path d="M84 45 H114 Q126 45 126 32 V17" fill="none" stroke="#424e60" stroke-width="30"/>
        <path d="M84 45 H114 Q126 45 126 32 V17" fill="none" stroke="url(#${id('steel')})" stroke-width="26"/>
        <rect x="108" y="12" width="36" height="10" rx="3" fill="url(#${id('rubber')})"/>
        <rect x="94" y="28" width="9" height="34" rx="2" fill="url(#${id('steel')})"/>
        <path d="M40 22 L90 12 V76 L40 66Z" fill="url(#${id('cotton')})"/>${pleats}
        <rect x="84" y="10" width="11" height="68" rx="4" fill="url(#${id('rubber')})"/>
        <path d="M86 13 V75" stroke="#d5deec" stroke-width="2"/>
        <ellipse cx="40" cy="44" rx="13" ry="25" fill="url(#${id('rubber')})"/>
        <ellipse cx="39" cy="44" rx="10" ry="20" fill="url(#${id('steel')})"/>
        <ellipse cx="38" cy="44" rx="6" ry="13" fill="#1b202b"/>
      </g>`,
    );
  }
  if (slotId === 'engine' && stage >= 2) {
    const piston = `<path d="M-7 23 L-10 56 H10 L7 23" fill="url(#${id('rod')})" stroke="#734524" stroke-width="2"/>
      <path d="M0 30 V50" stroke="#8b4c24" stroke-width="4"/>
      <circle cy="62" r="13" fill="url(#${id('rod')})" stroke="#764120" stroke-width="1.5"/>
      <circle cy="62" r="8" fill="#202431" stroke="#b0bbcc" stroke-width="2"/>
      <rect x="-22" width="44" height="28" rx="4" fill="url(#${id('piston')})" stroke="#66707a"/>
      <ellipse rx="22" ry="4" fill="#e0e7ee" stroke="#818c97"/>
      <path d="M-22 6 Q0 12 22 6 M-22 11 Q0 17 22 11" fill="none" stroke="#303744" stroke-width="2"/>
      <circle cy="21" r="5" fill="#222937" stroke="#b8c5d1" stroke-width="2"/>`;
    return wrap(
      `<linearGradient id="${id('piston')}"><stop stop-color="#78838f"/><stop offset=".35" stop-color="#fff"/>
       <stop offset=".8" stop-color="#8a99ad"/><stop offset="1" stop-color="#343f51"/></linearGradient>
       ${metal('rod','#eeaf63','#ffc574','#8e5125')}`,
      `<g transform="translate(53 15) rotate(-17)">${piston}</g><g transform="translate(115 15) rotate(17)">${piston}</g>`,
    );
  }

  // Engine & turbo: compressor snail with its wheel, centre housing, heat-tinted turbine side, wastegate.
  const blades = Array.from({ length: 10 }, (_, i) => `<path d="M0 0 Q4 -6 1.5 -13" fill="none" stroke="#c2cad3" stroke-width="1.5" stroke-linecap="round" transform="rotate(${i * 36})"/>`).join('');
  return wrap(
    `${radial('comp', '#f1f4f7', '#7f8994')}${metal('pipe', '#e8ecf0', '#a3acb6', '#59626c')}
     <radialGradient id="${id('hot')}" cx="0.4" cy="0.35" r="0.8"><stop offset="0" stop-color="#b7a07a"/><stop offset="0.55" stop-color="#6d5a45"/><stop offset="1" stop-color="#3b3a52"/></radialGradient>
     ${metal('chra', '#9aa3ad', '#5f6771', '#363c43')}`,
    `<path d="M50 30 V17 Q50 13 54 13 H108" fill="none" stroke="#7d8791" stroke-width="13" stroke-linejoin="round"/>
     <path d="M50 30 V17 Q50 13 54 13 H108" fill="none" stroke="#c3cbd3" stroke-width="9" stroke-linejoin="round"/>
     <path d="M46.5 28 V17 Q46.5 9.8 54 9.8 H108" fill="none" stroke="#f1f4f7" stroke-width="1.6" stroke-linejoin="round" opacity="0.8"/>
     <rect x="106" y="4.5" width="7" height="17" rx="1.5" fill="#6f7882"/>
     <circle cx="112" cy="52" r="21" fill="url(#${id('hot')})" stroke="#2a2a33" stroke-width="1"/>
     <path d="M112 52 m-14 0 a14 14 0 1 0 28 0" fill="none" stroke="#000" stroke-opacity="0.3" stroke-width="3"/>
     <rect x="126" y="44" width="16" height="16" rx="2" fill="#4c4a55" stroke="#2a2a33"/>
     ${[0, 1, 2, 3].map((i) => `<circle cx="${129 + (i % 2) * 10}" cy="${47 + Math.floor(i / 2) * 10}" r="1.4" fill="#9aa3ad"/>`).join('')}
     <rect x="80" y="40" width="22" height="24" rx="3" fill="url(#${id('chra')})"/>
     <rect x="86" y="62" width="6" height="12" rx="1.5" fill="#4a5159"/>
     <circle cx="128" cy="24" r="7" fill="url(#${id('pipe')})" stroke="#4a5159"/>
     <path d="M128 31 L122 40" stroke="#6f7882" stroke-width="2"/>
     <path d="M56 52 m-29 0 a29 29 0 1 1 29 29 L56 81 L40 81 A29 29 0 0 1 27 52 Z" fill="url(#${id('comp')})" stroke="#4d5660" stroke-width="1.1"/>
     <path d="M56 26 A26 26 0 0 1 82 52" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="2"/>
     <circle cx="56" cy="52" r="17" fill="#1a1d22" stroke="${accent}" stroke-width="2.4"/>
     <circle cx="56" cy="52" r="14.5" fill="#2a2f36"/>
     <g transform="translate(56 52)">${blades}</g>
     <circle cx="56" cy="52" r="3.6" fill="#d8dee5" stroke="#4a5159"/>
     ${[0, 60, 120, 180, 240, 300].map((a) => `<circle cx="56" cy="31.5" r="1.3" fill="#5a636d" transform="rotate(${a} 56 52)"/>`).join('')}`,
  );
}

function dynoSmoothPath(values, maxVal, x0 = 26, x1 = 216, y0 = 86, y1 = 10) {
  const n = Math.max(2, values.length);
  const pts = values.map((v, idx) => {
    const x = x0 + ((x1 - x0) * idx) / (n - 1);
    const y = y0 - ((y0 - y1) * Math.max(0, Math.min(1, v / maxVal)));
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i += 1) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const mx = ((px + cx) / 2).toFixed(1);
    const my = ((py + cy) / 2).toFixed(1);
    d += ` Q ${px} ${py} ${mx} ${my}`;
  }
  const [lx, ly] = pts[pts.length - 1];
  d += ` L ${lx} ${ly}`;
  return { line: d, area: `${d} L ${lx} ${y0} L ${pts[0][0]} ${y0} Z`, end: pts[pts.length - 1] };
}

// Every value comes from the same fitted and next-stage physics used by the car.
const TUNE_PARTS = {
  engine: {
    parts: ['High-flow intake', 'Twin-scroll turbo', 'Forged pistons'], short: ['Intake', 'Twin-scroll', 'Forged build'],
    title: 'Engine', icon: 'piston',
    stats: [['Est. power', 'peakHp', ' hp'], ['Torque', 'peakTorqueNm', ' Nm'], ['Redline', 'redlineRpm', ' rpm']],
  },
  tires: {
    parts: ['Semi-slick tread', 'Wide angle kit', 'Pro compound'], short: ['Semi-slick', 'Wide angle', 'Pro spec'],
    title: 'Tyres', icon: 'wheel',
    stats: [['Tyre grip', 'grip', ' μ', 2], ['Steering angle', 'lockDeg', '°']],
  },
  nitro: {
    parts: ['Dry shot kit', 'Dual purge kit', 'Direct-port cryo'], short: ['Dry shot', 'Dual purge', 'Cryo'],
    title: 'Nitrous', icon: 'bottle',
    stats: [['Tank size', 'nitroTank', ''], ['Extra thrust', 'nitroThrustPct', '%'], ['Drift refill', 'driftRefill', '/s', 1]],
  },
  chassis: {
    parts: ['Sport pads', 'Six-piston calipers', 'Carbon ceramic'], short: ['Sport pads', 'Six-pot', 'Ceramic'],
    title: 'Brakes', icon: 'brakeDisc',
    stats: [['Weight', 'massKg', ' kg'], ['Brake force', 'brakeForceN', ' N']],
  },
};

export function tunePartInfo(slotId) {
  return TUNE_PARTS[slotId];
}

function partComparison(slot, fitted, previewStage, stockName) {
  const { title, short } = tunePartInfo(slot.id);
  const current = fitted ? `S${fitted} ${short[fitted-1]}` : stockName;
  const next = slot.stages[fitted];
  const preview = next.stage === previewStage;
  return `<div class="sdh-tune-compare" role="group" aria-label="${title} view">
    <button type="button" data-act="tune-compare" data-slot="${slot.id}" data-stage="0" aria-pressed="${!preview}" aria-label="Show fitted ${escHtml(current)}">
      ${ICON.check} ${escHtml(current)}
    </button>
    <button type="button" data-act="tune-compare" data-slot="${slot.id}" data-stage="${next.stage}" aria-pressed="${preview}" aria-label="Preview ${escHtml(next.label)}">
      Preview · ${short[fitted]}
    </button>
  </div>`;
}

export function tuneComparison(slot, { upgrades, now, next }, car, previewStage = null) {
  const engine = slot.id === 'engine' ? car?.engineLabel : null;
  const heading = engine || (next ? 'Performance' : 'Fully upgraded');
  const { icon, stats } = tunePartInfo(slot.id);
  const fitted = upgrades[slot.id];
  const part = slot.stages[next ? fitted : fitted - 1];
  const rows = stats.map(([name, key, unit, digits = 0]) => {
    const value = data => slot.id === 'nitro' && !data.nitroFitted ? 'None'
      : data[key].toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + unit;
    return `<tr><th scope="row">${name}</th><td>${value(now)}</td>${next ? `<td>${value(next)}</td>` : ''}</tr>`;
  }).join('');
  const stockName = slot.id === 'nitro' && !now.nitroFitted ? 'No kit' : 'Stock';
  const title = next ? partComparison(slot, fitted, previewStage, stockName)
    : `<div class="sdh-tune-heading">${ICON[icon]}<b>${escHtml(part.label.replace('N2O', 'N₂O'))}</b></div>`;
  return `${title}
    <table class="sdh-tune-stats${next ? '' : ' is-max'}">
      <thead><tr><th scope="col">${escHtml(heading)}</th><th scope="col">${engine && !next ? 'Fully upgraded' : 'Fitted'}</th>${next ? `<th scope="col">Stage ${part.stage}</th>` : ''}</tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/** Dual-curve SVG Torque / Horsepower dyno chart for the Garage Tuning inspector. */
export function dynoGraphSvg(telemetry) {
  const maxVal = telemetry?.maxDynoVal || 400;
  const now = telemetry?.curveNow || { torque: [220, 310, 360, 340], hp: [110, 190, 290, 330] };
  const next = telemetry?.curveNext || null;
  const tqNow = dynoSmoothPath(now.torque, maxVal);
  const hpNow = dynoSmoothPath(now.hp, maxVal);
  const tqNext = next ? dynoSmoothPath(next.torque, maxVal) : null;
  const hpNext = next ? dynoSmoothPath(next.hp, maxVal) : null;

  const ticks = [1, 0.75, 0.5, 0.25, 0].map((f) => {
    const y = (86 - (76 * f)).toFixed(1);
    const val = Math.round(maxVal * f);
    return `
      <line x1="26" y1="${y}" x2="216" y2="${y}" stroke="rgba(244,241,232,0.12)" stroke-width="0.9"/>
      <text x="22" y="${Number(y) + 2.5}" text-anchor="end" fill="rgba(244,241,232,0.52)" font-family="monospace" font-size="6.8">${val}</text>`;
  }).join('');

  return `
    <svg class="sdh-dyno-svg" viewBox="0 0 224 100" aria-hidden="true">
      <defs>
        <linearGradient id="sdhDynoTqFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f2b01e" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#f2b01e" stop-opacity="0.02"/>
        </linearGradient>
        <linearGradient id="sdhDynoHpFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#a8f028" stop-opacity="0.38"/>
          <stop offset="100%" stop-color="#a8f028" stop-opacity="0.03"/>
        </linearGradient>
      </defs>
      ${ticks}
      <line x1="73" y1="10" x2="73" y2="86" stroke="rgba(244,241,232,0.08)" stroke-width="0.9"/>
      <line x1="121" y1="10" x2="121" y2="86" stroke="rgba(244,241,232,0.08)" stroke-width="0.9"/>
      <line x1="168" y1="10" x2="168" y2="86" stroke="rgba(244,241,232,0.08)" stroke-width="0.9"/>
      <path d="${tqNow.area}" fill="url(#sdhDynoTqFill)"/>
      <path d="${hpNow.area}" fill="url(#sdhDynoHpFill)"/>
      <path d="${tqNow.line}" fill="none" stroke="#f2b01e" stroke-width="2" stroke-linecap="round"/>
      <path d="${hpNow.line}" fill="none" stroke="#b6f536" stroke-width="2.2" stroke-linecap="round"/>
      ${tqNext ? `<path d="${tqNext.line}" fill="none" stroke="#ffd86b" stroke-width="1.6" stroke-dasharray="4 3"/>` : ''}
      ${hpNext ? `<path d="${hpNext.line}" fill="none" stroke="#53ecff" stroke-width="1.8" stroke-dasharray="4 3"/>` : ''}
      <circle cx="${hpNow.end[0]}" cy="${hpNow.end[1]}" r="2.6" fill="#b6f536"/>
      ${hpNext ? `<circle cx="${hpNext.end[0]}" cy="${hpNext.end[1]}" r="2.8" fill="#53ecff"/>` : ''}
      <text x="28" y="96" fill="#f2b01e" font-family="monospace" font-size="6.6" letter-spacing="0.8">TORQUE NM</text><text x="80" y="96" fill="#b6f536" font-family="monospace" font-size="6.6" letter-spacing="0.8">POWER HP</text>
      <text x="216" y="96" text-anchor="end" fill="#b6f536" font-family="monospace" font-size="6.8">${Math.round((now.redlineRpm || 7000) / 100) / 10}K RPM</text>
    </svg>`;
}

/** Knurled rotary boost pressure dial SVG for the Dyno Rack switchplate. */
export function boostDialSvg(dialNorm = 0.25) {
  const angle = Math.round(-125 + Math.max(0, Math.min(1, dialNorm)) * 250);
  return `
    <svg class="sdh-dial-svg" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="23" fill="none" stroke="rgba(244,241,232,0.22)" stroke-width="3" stroke-dasharray="2.5 3.5"/>
      <circle cx="28" cy="28" r="16" fill="#171a20" stroke="#7d8792" stroke-width="2"/>
      <g transform="rotate(${angle} 28 28)">
        <line x1="28" y1="28" x2="28" y2="14" stroke="var(--marigold)" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      <circle cx="28" cy="28" r="3" fill="#c5cdd6"/>
    </svg>`;
}

/**
 * Vector spoke showcase icon for each wheel design in the Garage Rims tray.
 * Renders distinct spoke silhouettes, caliper glimpse, lugs/center-lock, and finish accent.
 */
export function rimShowcaseSvg(spokeStyle = 'five-spoke', color = 0xbfc4ca, { className = 'sdh-rim-svg', centerLock = false } = {}) {
  const hex = typeof color === 'number'
    ? `#${Math.max(0, Math.min(0xffffff, Math.round(color))).toString(16).padStart(6, '0')}`
    : (typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#bfc4ca');
  const ring = (n, fn) => Array.from({ length: n }, (_, i) => fn((i * 360) / n, i)).join('');
  let spokes = '';
  if (spokeStyle === 'six-spoke') {
    spokes = ring(6, (a) => `<g transform="rotate(${a} 32 32)"><rect x="29.4" y="13.5" width="5.2" height="14" rx="1.4" fill="${hex}" stroke="#111318" stroke-width="0.7"/></g>`);
  } else if (spokeStyle === 'mesh') {
    spokes = ring(8, (a) => `<g transform="rotate(${a} 32 32)"><path d="M32 25 L26.2 13 M32 25 L37.8 13" stroke="${hex}" stroke-width="2.3" stroke-linecap="round"/></g>`);
  } else if (spokeStyle === 'y-spoke') {
    spokes = ring(5, (a) => `<g transform="rotate(${a} 32 32)"><path d="M30.5 27 L30.5 21 L25.6 13.5 M33.5 27 L33.5 21 L38.4 13.5" fill="none" stroke="${hex}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></g>`);
  } else if (spokeStyle === 'turbofan') {
    const vanes = ring(12, (a) => `<line x1="32" y1="15.5" x2="35.5" y2="12.6" stroke="#c8321e" stroke-width="1.6" stroke-linecap="round" transform="rotate(${a} 32 32)"/>`);
    spokes = `<circle cx="32" cy="32" r="17.5" fill="${hex}" fill-opacity="0.92" stroke="#111318" stroke-width="0.9"/><circle cx="32" cy="32" r="12.5" fill="none" stroke="#111318" stroke-opacity="0.35" stroke-width="1.2"/>${vanes}`;
  } else if (spokeStyle === 'twin-six') {
    spokes = ring(6, (a) => `<g transform="rotate(${a} 32 32)"><line x1="30.2" y1="26" x2="29" y2="13" stroke="${hex}" stroke-width="1.8" stroke-linecap="round"/><line x1="33.8" y1="26" x2="35" y2="13" stroke="${hex}" stroke-width="1.8" stroke-linecap="round"/></g>`);
  } else if (spokeStyle === 'beadlock') {
    const bolts = ring(14, (a) => `<circle cx="32" cy="11.2" r="1.1" fill="${hex}" transform="rotate(${a} 32 32)"/>`);
    const holes = ring(8, (a) => `<circle cx="32" cy="19.8" r="2.7" fill="#0d0f14" stroke="${hex}" stroke-width="1.1" transform="rotate(${a} 32 32)"/>`);
    spokes = `<circle cx="32" cy="32" r="15.5" fill="#23262e" stroke="${hex}" stroke-width="1.4"/>${holes}${bolts}`;
  } else if (spokeStyle === 'turbine') {
    spokes = ring(10, (a) => `<path d="M31 27 Q27.5 19 35.8 13.2" fill="none" stroke="${hex}" stroke-width="2.5" stroke-linecap="round" transform="rotate(${a} 32 32)"/>`);
  } else if (spokeStyle === 'split-ten') {
    spokes = ring(10, (a) => `<line x1="32" y1="26" x2="32" y2="12.8" stroke="${hex}" stroke-width="2" stroke-linecap="round" transform="rotate(${a} 32 32)"/>`);
  } else {
    spokes = ring(5, (a) => `<g transform="rotate(${a} 32 32)"><path d="M28.8 27.5 L27.6 13.5 Q32 12.2 36.4 13.5 L35.2 27.5 Z" fill="${hex}" stroke="#111318" stroke-width="0.7"/></g>`);
  }
  const hub = centerLock
    ? '<polygon points="32,27.2 36.2,29.6 36.2,34.4 32,36.8 27.8,34.4 27.8,29.6" fill="#e5a928" stroke="#111318" stroke-width="0.9"/><circle cx="32" cy="32" r="1.7" fill="#111318"/>'
    : `<circle cx="32" cy="32" r="5.4" fill="#181b22" stroke="${hex}" stroke-width="1.1"/>${ring(5, (a) => `<circle cx="32" cy="28.6" r="0.85" fill="#e6ecf4" transform="rotate(${a} 32 32)"/>`)}`;
  return `
    <svg class="${className}" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="28" fill="#14171d" stroke="#2c313b" stroke-width="3.2"/>
      <circle cx="32" cy="32" r="21.5" fill="#0d0f14" stroke="${hex}" stroke-opacity="0.78" stroke-width="1.8"/>
      <path d="M16 25 A17 17 0 0 1 25 16" fill="none" stroke="#c8321e" stroke-width="3.2" stroke-linecap="round" opacity="0.85"/>
      <circle cx="32" cy="32" r="17" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
      ${spokes}
      ${hub}
    </svg>`;
}

/** Top bar shared by every hub screen: back, logo, section tabs, credits, XP and driver. */
export function hubHeaderMarkup(uid, chaiGlass) {
  const tabs = HUB_TABS.filter((t) => t.bar !== false).map((t) => `
    <button type="button" class="sdh-hub-tab${t.id === 'party' && MULTIPLAYER_COMING_SOON ? ' is-soon' : ''}" data-act="hub-tab" data-hub-tab="${escHtml(t.id)}" aria-selected="false">
      <span>${escHtml(t.label)}</span>
      ${t.id === 'party' && MULTIPLAYER_COMING_SOON ? '<em class="sdh-soon-badge">SOON</em>' : ''}
      <i class="sdh-tab-count sdh-num" data-tab-count="${escHtml(t.id)}" hidden></i>
    </button>`).join('');
  return `
    <header class="sdh-hub-top" aria-label="Starting navigation">
      <div class="sdh-hub-crumb">
        <span class="sdh-hub-eyebrow" data-hub="crumb">WELCOME BACK</span>
        <h1 class="sdh-hub-heading" data-hub="heading">HOME</h1>
      </div>
      <div class="sdh-hub-bar">
        <button type="button" class="sdh-hub-back" data-act="hub-tab" data-hub-tab="home" aria-label="Back to home" title="Home">${ICON.chevronLeft}</button>
        <div class="sdh-hub-brand">
          <div class="sdh-brand sdh-brand-hub"><span>SLOP <em>DRIFT</em></span><i class="sdh-slashes" aria-hidden="true"></i>${chaiGlass}</div>
          <span class="sdh-hub-tagline">ASPHALT CULTURE</span>
        </div>
        <nav class="sdh-hub-nav" aria-label="Main sections">
          <button type="button" class="sdh-hub-bumper" data-act="hub-prev" aria-label="Previous section" title="Previous tab (Q)"><kbd>Q</kbd></button>
          <div class="sdh-hub-tabs" role="tablist">${tabs}</div>
          <button type="button" class="sdh-hub-bumper" data-act="hub-next" aria-label="Next section" title="Next tab (E)"><kbd>E</kbd></button>
        </nav>
        ${MULTIPLAYER_COMING_SOON ? '' : `<button type="button" class="sdh-hub-convoy" data-act="hub-tab" data-hub-tab="party" title="Online drivers & Party">
          <span class="sdh-hub-convoy-dots" data-hub="convoyDots"></span>
          <span class="sdh-hub-convoy-plus">+</span>
          <span class="sdh-hub-convoy-txt"><i class="sdh-dot"></i><span data-p="connText">Offline</span></span>
        </button>`}
        <div class="sdh-hub-pills">
          <button type="button" class="sdh-hub-stat sdh-hub-mapstat" data-act="hub-tab" data-hub-tab="map" title="Current region">
            ${ICON.map}<span class="sdh-num" data-hub="mapName">MUSSOORIE</span>
          </button>
          <button type="button" class="sdh-hub-stat" data-act="hub-tab" data-hub-tab="achievements" title="Medals earned">
            ${ICON.trophy}<span class="sdh-num" data-hub="medalCount">0</span>
          </button>
          <button type="button" class="sdh-hub-stat sdh-hub-credits" data-act="hub-tab" data-hub-tab="garage" title="Chai Credits — spend in Garage & Map">
            ${ICON.chai}<span class="sdh-hub-statcol"><small>CHAI CREDITS</small><span class="sdh-num" data-p="credits">200</span></span>
          </button>
          <button type="button" class="sdh-checkin-chip" data-act="open-checkin" title="7-Day Daily Check-In Rewards" hidden>
            <span data-checkin="chipText">DAY 1</span>
            <em class="sdh-checkin-dot" data-checkin="dot" hidden></em>
          </button>
          <span class="sdh-weekend-pill" data-p="weekend" title="Weekend Flash: +25% XP & CR (Fri-Sun UTC)" hidden>+25% WKND</span>
          <div class="sdh-hub-xpbox" title="Driver XP progress">
            <div class="sdh-hub-xprow">
              <b class="sdh-hub-xplv">XP LV <span class="sdh-num" data-p="level">1</span></b>
              <span class="sdh-num" data-hub="xpFraction">0 / 220 XP</span>
            </div>
            <div class="sdh-xp sdh-hub-xpbar"><i data-p="xp"></i></div>
          </div>
          <div class="sdh-hub-driver">
            <img class="sdh-driver-avatar" data-p="avatar" alt="" hidden>
            <div class="sdh-hub-driver-meta">
              <div class="sdh-hub-driver-row">
                ${IS_CRAZY
                  // CrazyGames: the name is the account's username (or a guest name) and can't be edited.
                  ? '<span class="sdh-pb-name is-fixed" title="Your CrazyGames name"><span data-p="name">Guest</span></span>'
                  : `<button type="button" class="sdh-pb-name" data-act="rename" title="Rename driver">
                  <span data-p="name">Driver</span>${ICON.pencil}
                </button>`}
                <button type="button" class="sdh-guest-save" data-act="cg-login" title="Log in to save progress across devices" hidden>Log in</button>
              </div>
              ${IS_CRAZY ? '' : '<input class="sdh-pb-input" type="text" maxlength="16" autocomplete="off" spellcheck="false" aria-label="Driver name" hidden>'}
              <span class="sdh-hub-level">LEVEL <b class="sdh-num" data-p="level">1</b></span>
            </div>
            <span class="sdh-lv-badge sdh-num" data-p="level">1</span>
          </div>
          <button type="button" class="sdh-hub-settings" data-act="hub-tab" data-hub-tab="settings" title="Settings">${ICON.sliders}<span>SETTINGS</span></button>
          ${IS_CRAZY ? '' : `<button type="button" class="sdh-icon sdh-icon-plain sdh-fs" data-act="fullscreen" aria-label="Fullscreen" title="Fullscreen (F)">${ICON.expand}${ICON.shrink}</button>`}
        </div>
      </div>
    </header>`;
}

/** Home: the big slanted menu on the left, your car turning in place on the right (Game.js spins it). */
export function homeHubMarkup() {
  const btn = (tab, icon, label, extra = '') => `
        <button type="button" class="sdh-home-btn${extra}" data-act="hub-tab" data-hub-tab="${tab}">
          <span class="sdh-home-ico">${icon}</span><span class="sdh-home-label">${label}</span>
        </button>`;
  return `
    <section class="sdh-hub-view sdh-home-view" data-hub-view="home" aria-label="Home">
      <div class="sdh-home-left">
        <p class="sdh-home-hello">WELCOME BACK, <b data-p="name">DRIVER</b></p>
        <h2 class="sdh-home-logo"><span>SLOP</span><em>DRIFT</em></h2>
        <p class="sdh-home-tag">DRIFT <i>/</i> RALLY <i>/</i> ASCEND <span class="sdh-slashes" aria-hidden="true"></span></p>
        <nav class="sdh-home-menu" aria-label="Main menu">
          <button type="button" class="sdh-home-btn is-primary" data-act="hub-tab" data-hub-tab="map">
            <span class="sdh-home-label">DRIVE NOW</span><span class="sdh-home-chev" aria-hidden="true">&raquo;</span><kbd>ENTER</kbd>
          </button>
          ${btn('garage', ICON.spanner, 'MY GARAGE')}
          ${btn('achievements', ICON.flag || ICON.trophy, 'CHALLENGES', ' is-veteran')}
          ${btn('party', ICON.party, MULTIPLAYER_COMING_SOON ? 'DRIVER CLUB <em class="sdh-soon-badge">SOON</em>' : 'DRIVER CLUB', MULTIPLAYER_COMING_SOON ? ' is-veteran is-soon' : ' is-veteran')}
          ${btn('settings', ICON.sliders, 'SETTINGS', ' is-minor')}
        </nav>
      </div>
      <div class="sdh-home-stage" data-home-stage aria-label="Your car: drag to spin it">
        <span class="sdh-stage-hint">DRAG TO SPIN 360°</span>
      </div>
      <footer class="sdh-home-foot">
        <button type="button" class="sdh-home-region" data-act="hub-tab" data-hub-tab="map">
          <span class="sdh-home-k">FEATURED REGION</span>
          <b data-home="region">MUSSOORIE</b>
          <svg class="sdh-home-peak" viewBox="0 0 64 28" aria-hidden="true"><path d="M2 26 22 6l8 9 7-6 25 17" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M18 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2"/></svg>
          <small data-home="regionSub">HIMALAYAN HILL DRIFT</small>
        </button>
        <button type="button" class="sdh-home-car" data-act="hub-tab" data-hub-tab="garage">
          <span class="sdh-home-k">CURRENT CAR</span>
          <b data-home="car">RALLY HATCH</b>
          <em class="sdh-num" data-home="carClass">B185</em>
        </button>
        <button type="button" class="sdh-home-next" data-act="title-roam" data-kind="roam">
          <span class="sdh-hn-top">
            <span class="sdh-hn-pulse" aria-hidden="true"></span>
            <span class="sdh-home-k" data-home="nextKind">QUICK DRIVE</span>
            <em class="sdh-hn-streak" data-home="streak" hidden></em>
          </span>
          <b class="sdh-hn-title" data-home="nextLabel">FREE ROAM</b>
          <span class="sdh-hn-goals" data-home="goals"></span>
          <span class="sdh-hn-reward sdh-num" data-home="reward" hidden></span>
          <span class="sdh-home-chev" aria-hidden="true">&raquo;</span>
        </button>
      </footer>
    </section>`;
}

/**
 * Garage: one car at a time (‹ › to change), its name, tier and four stat bars on the left, then
 * PAINT / RIMS / NEON / UPGRADES tabs over a tray. Locked cars show in grey-black (MetaLayer.applyLook).
 */
export function garageHubMarkup(uid = 'garage') {
  const row = (slot) => `
    <div class="sdh-gtray-row">
      <button type="button" class="sdh-tray-step" data-act="tray-step" data-dir="-1" aria-label="Previous ${slot} options">${ICON.chevronLeft}</button>
      <div class="sdh-cos-grid" data-slot-grid="${slot}"></div>
      <button type="button" class="sdh-tray-step" data-act="tray-step" data-dir="1" aria-label="Next ${slot} options">${ICON.chevronRight}</button>
    </div>`;
  const tab = (id, icon, label) => `
          <button type="button" class="sdh-gtab" data-act="garage-mode" data-gmode="${id}" role="tab" aria-selected="false">
            <span class="sdh-gtab-ico">${icon}</span><span>${label}</span>
          </button>`;
  return `
    <section class="sdh-hub-view sdh-garage-view" data-hub-view="garage" aria-label="Garage">
      <div class="sdh-tune-banner" data-g="tuneBanner" hidden>
        <div class="sdh-tune-banner-row">
          <span class="sdh-tune-banner-title">GARAGE <em>//</em> TUNING</span>
          <span class="sdh-tune-banner-hazard" aria-hidden="true"></span>
        </div>
      </div>

      <div class="sdh-garage-main">
        <div class="sdh-garage-left">
          <div class="sdh-garage-inspect" data-gpanel="view">
            <div class="sdh-car-titlerow">
              <h2 class="sdh-car-hero" data-g="title">RALLY HATCH</h2>
              <span class="sdh-tier" title="Performance class"><span>TIER</span><b data-g="tier">B</b></span>
              <button type="button" class="sdh-model-info" aria-label="Model information" popovertarget="${uid}-model" hidden>${ICON.info}</button>
              <div popover class="sdh-model-note" id="${uid}-model">
                <button type="button" aria-label="Close model information" popovertarget="${uid}-model" popovertargetaction="hide">×</button>
                <b></b>
                <p></p>
                <small>creativecommons.org/licenses/by/4.0/</small>
              </div>
            </div>
            <p class="sdh-car-sub"><span data-g="category">DRIFT SPEC</span> · <span data-g="drivetrain">RWD</span> · <span data-g="gearbox">6-SPD</span></p>
            <div class="sdh-car-lock-note" data-g="lockNote" hidden></div>
            <div class="sdh-stat-list" aria-label="Estimated ratings out of ten" data-g="stats"></div>
            <div class="sdh-tune-pins" data-g="tunePins" aria-live="polite" hidden></div>
            <div class="sdh-garage-cta-stack">
              <button type="button" class="sdh-btn sdh-btn-primary sdh-garage-go" data-act="goto-map">
                <span>DRIVE THIS CAR</span><span class="sdh-home-chev" aria-hidden="true">&raquo;</span>
              </button>
              <button type="button" class="sdh-btn sdh-btn-primary sdh-garage-buy-car" data-act="car-buy-early" hidden>
                ${ICON.lock}<span>UNLOCK</span>
              </button>
              <button type="button" class="sdh-btn sdh-garage-trial" data-act="car-test-drive" hidden>
                ${ICON.play}<span>TEST DRIVE · 1 RUN${typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__ ? ' (AD)' : ''}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="sdh-garage-stage" data-garage-stage aria-label="3D vehicle showcase — drag to rotate">
          <img class="sdh-garage-fallback-img" alt="" decoding="async">
          <div class="sdh-car-load" role="status" hidden>
            <img alt=""><span></span>
            <button type="button" data-act="car-retry" hidden>Retry</button>
          </div>
          <button type="button" class="sdh-stage-arrow is-prev" data-act="car-prev" aria-label="Previous car" title="Previous car (←)">${ICON.chevronLeft}</button>
          <button type="button" class="sdh-stage-arrow is-next" data-act="car-next" aria-label="Next car" title="Next car (→)">${ICON.chevronRight}</button>
          <div class="sdh-garage-lockmark" data-g="lockMark" hidden>${ICON.lock}<b data-g="lockLevel">LEVEL 6</b></div>
          <div class="sdh-garage-lighting" role="group" aria-label="Car preview">
            <button type="button" class="sdh-light-btn sdh-tune-view" data-act="tune-view" hidden>${ICON.shrink}<span>FULL CAR</span></button>
            <button type="button" class="sdh-light-btn" data-act="garage-rev" title="Rev the engine and hear the exhaust" hidden>REV</button>
            <button type="button" class="sdh-light-btn" data-act="garage-engine" aria-pressed="false" title="Open hood and inspect engine" hidden>ENGINE</button>
            <button type="button" class="sdh-light-btn" data-act="garage-time" data-time="dawn">DAWN</button>
            <button type="button" class="sdh-light-btn" data-act="garage-time" data-time="day">DAY</button>
            <button type="button" class="sdh-light-btn" data-act="garage-time" data-time="sunset">DUSK</button>
            <button type="button" class="sdh-light-btn" data-act="garage-time" data-time="night">NIGHT</button>
            <button type="button" class="sdh-light-btn sdh-light-lamps" data-act="garage-lights" aria-pressed="false" title="Toggle headlights (H)">LAMPS</button>
          </div>
          <div class="sdh-garage-count sdh-num" data-g="carCount">1 / 8</div>
          <div class="sdh-stage-hint">DRAG TO ROTATE 360°</div>
        </div>

      </div>

      <div class="sdh-garage-bottom">
        <div class="sdh-gtabs" role="tablist" aria-label="Customise">
          ${tab('paint', ICON.paint, 'PAINT')}
          ${tab('rim', ICON.wheel, 'RIMS')}
          ${tab('neon', ICON.flame, 'NEON')}
          ${tab('smoke', ICON.wheel, 'DETAILS')}
          ${tab('upgrades', ICON.spanner, 'TUNING')}
        </div>
        <div class="sdh-gtray">
          <div class="sdh-gtray-pane" data-gtray="paint">
            <div class="sdh-gtray-head">
              <span class="sdh-gtray-k">PAINT</span>
              <div class="sdh-wrap-filters" role="group" aria-label="Filter wraps">
                <button type="button" class="sdh-subpill is-on" data-act="wrap-filter" data-wrap-cat="all">ALL</button>
                <button type="button" class="sdh-subpill" data-act="wrap-filter" data-wrap-cat="GLOSS">GLOSS</button>
                <button type="button" class="sdh-subpill" data-act="wrap-filter" data-wrap-cat="SATIN">SATIN</button>
                <button type="button" class="sdh-subpill" data-act="wrap-filter" data-wrap-cat="FLIP">FLIP</button>
                <button type="button" class="sdh-subpill" data-act="wrap-filter" data-wrap-cat="CARBON">CARBON</button>
                <button type="button" class="sdh-subpill" data-act="wrap-filter" data-wrap-cat="METAL">METAL</button>
              </div>
              <button type="button" class="sdh-btn sdh-btn-bonus sdh-try-wrap-btn" data-act="paint-try-ad" hidden>
                ${ICON.play}<span>Try Locked Wrap${typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__ ? ' (Ad)' : ''}</span>
              </button>
            </div>
            ${row('paint')}
          </div>
          <div class="sdh-gtray-pane" data-gtray="rim" hidden>
            <div class="sdh-gtray-head">
              <span class="sdh-gtray-k">RIMS</span>
              <div class="sdh-rim-showcase" data-g="rimShowcase"></div>
            </div>
            ${row('rim')}
          </div>
          <div class="sdh-gtray-pane" data-gtray="neon" hidden>
            <div class="sdh-gtray-head"><span class="sdh-gtray-k">NEON UNDERGLOW</span><small class="sdh-group-hint">shines at night · G toggles</small></div>
            ${row('neon')}
          </div>
          <div class="sdh-gtray-pane sdh-details" data-gtray="smoke" hidden>
            <div class="sdh-number-field">
              <label for="sdh-number" class="sdh-gtray-k">DOOR NUMBER</label>
              <input id="sdh-number" class="sdh-number-input" inputmode="numeric" pattern="[0-9]{1,2}" autocomplete="off" aria-describedby="sdh-number-note">
              <button type="button" class="sdh-subpill" data-act="number-save">SAVE</button>
              <button type="button" class="sdh-subpill" data-act="number-cancel">CANCEL</button>
              <span class="sdh-number-note" id="sdh-number-note" aria-live="polite"></span>
            </div>
            <div class="sdh-smoke-panel">
              <span class="sdh-gtray-k">TYRE SMOKE</span>
              ${row('smoke')}
            </div>
          </div>
          <div class="sdh-gtray-pane sdh-garage-upgrades" data-gtray="upgrades" data-gpanel="upgrades" hidden>
            <div class="sdh-gtray-head">
              <span class="sdh-gtray-k">SELECT A PART TO PREVIEW</span>
              <span class="sdh-upgrades-cr"><b class="sdh-num" data-p="credits">200</b> CR</span>
              <button type="button" class="sdh-btn sdh-btn-bonus sdh-ad-cr-btn" data-act="garage-ad-credits" hidden>
                ${ICON.play}<span>+100 CR${typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__ ? ' (AD)' : ''}</span>
              </button>
            </div>
            <div class="sdh-upgrades-list" data-g="upgradesList"></div>
          </div>
        </div>
      </div>
    </section>`;
}

/** Forza Horizon-inspired Mountain Map & Event Route Chooser. */
export function forzaMapHubMarkup() {
  // Keep the mobile picker, keyboard order and region cards in career order.
  const ordered = Object.values(MAPS).sort((a, b) => MAP_UNLOCKS[a.id].level - MAP_UNLOCKS[b.id].level);
  const regions = ordered.map((map) => `
    <button type="button" class="sdh-forza-region" data-act="map-preview" data-map="${escHtml(map.id)}" aria-pressed="false">
      ${map.preview ? `<img class="sdh-forza-region-img" src="${escHtml(map.preview)}" alt="" decoding="async">` : ''}
      <span class="sdh-forza-region-body">
        <span class="sdh-forza-region-top">
          <b>${escHtml(map.label)}</b>
          <span class="sdh-forza-region-badge" data-fmap-badge="${escHtml(map.id)}">PREVIEW</span>
        </span>
        <small>${escHtml(map.tagline)}</small>
      </span>
    </button>`).join('');

  const count = Object.keys(MAPS).length;
  return `
    <section class="sdh-hub-view sdh-forza-view" data-hub-view="map" aria-label="Choose region and stage" hidden>
      <div class="sdh-forza-backdrop" aria-hidden="true"><img class="sdh-forza-bgimg" alt="" decoding="async"></div>
      <aside class="sdh-forza-side">
        <div class="sdh-region-picker">
          <button type="button" data-act="region-step" data-dir="-1" aria-label="Previous region">${ICON.chevronLeft}</button>
          <select aria-label="Choose region" data-region-select>
            ${ordered.map(map => `<option value="${escHtml(map.id)}">${escHtml(map.label)}</option>`).join('')}
          </select>
          <button type="button" data-act="region-step" data-dir="1" aria-label="Next region">${ICON.chevronRight}</button>
        </div>
        <header class="sdh-tour-head">
          <h2 class="sdh-tour-title">SELECT<br>REGION <span class="sdh-slashes" aria-hidden="true"></span></h2>
          <p class="sdh-tour-sub">A DRIFT JOURNEY ACROSS ${count} REGIONS</p>
        </header>
        <div class="sdh-forza-regions" role="group" aria-label="Regions">
          <div class="sdh-region-group" data-group="open">Unlocked</div>
          ${regions}
          <div class="sdh-region-group" data-group="locked">Locked · level &amp; credits to open</div>
        </div>
      </aside>

      <div class="sdh-forza-grid">
        <div class="sdh-forza-info">
          <header class="sdh-forza-title">
            <span class="sdh-map-stage-status">Driving now</span>
            <h2 class="sdh-map-stage-name">${escHtml(MAPS[DEFAULT_MAP].label)}</h2>
            <p class="sdh-map-stage-tag"></p>
          </header>
          <div class="sdh-stage-pick" role="group" aria-label="Choose stage">
            <button type="button" class="sdh-stage-step" data-act="forza-step" data-dir="-1" aria-label="Previous stage">${ICON.chevronLeft}</button>
            <div class="sdh-stage-plate" data-forza="plate" aria-live="polite"></div>
            <button type="button" class="sdh-stage-step" data-act="forza-step" data-dir="1" aria-label="Next stage">${ICON.chevronRight}</button>
          </div>
          <div class="sdh-stage-pips" data-forza="pips" role="group" aria-label="Stages"></div>
          <dl class="sdh-stage-rows" data-forza="rows"></dl>
          <div class="sdh-stage-medals" data-forza="medals"></div>
        </div>

        <div class="sdh-forza-stage">
          <div class="sdh-forza-stage-tools">
            <button type="button" class="sdh-subpill is-on" data-act="forza-view" data-fview="map">ROUTE</button>
            <button type="button" class="sdh-subpill" data-act="forza-view" data-fview="drone">DRONE PREVIEW</button>
          </div>
          <div class="sdh-forza-canvas-wrap">
            <div class="sdh-stage-route" data-forza="route"></div>
            <div class="sdh-map-frame sdh-forza-drone" hidden>
              <img class="sdh-map-shot" alt="" decoding="async">
              <video class="sdh-map-clip" muted loop playsinline preload="none" tabindex="-1" aria-hidden="true"></video>
            </div>
          </div>
          <div class="sdh-forza-row">
            <div class="sdh-forza-car-pill">
              <span>CAR</span>
              <b data-forza="activeCar">RALLY HATCH · B185</b>
              <button type="button" class="sdh-subpill" data-act="hub-tab" data-hub-tab="garage">CHANGE</button>
            </div>
          </div>
          <div class="sdh-forza-launch">
            <button type="button" class="sdh-btn sdh-forza-roam" data-act="forza-roam">
              ${ICON.compass || ICON.map}<span>FREE ROAM</span>
            </button>
            <button type="button" class="sdh-btn sdh-btn-primary sdh-forza-start" data-act="forza-start">
              <span data-forza="startLabel">DRIVE STAGE</span><span class="sdh-home-chev" aria-hidden="true">&raquo;</span>
            </button>
            <button type="button" class="sdh-btn sdh-btn-primary sdh-map-buy" data-act="map-buy" hidden></button>
            <button type="button" class="sdh-btn sdh-btn-primary sdh-map-go" data-act="map-go" hidden></button>
          </div>
        </div>
      </div>
    </section>`;
}
