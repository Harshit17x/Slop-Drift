// Racing HUD, menus, settings, results, loading screen and minimap.
// DOM is built once in the constructor. update(frame) runs every animation frame and only writes to the
// DOM when a displayed (quantised) value actually changed; it never reads layout.

import { DEFAULT_MAP, MAPS } from '../world/maps.js';
import {
  DEFAULT_SETTINGS, HANDLING_ASSISTS, MODES, MULTIPLAYER_COMING_SOON, QUALITY_PRESETS, TIME_OF_DAY, UI_ACCENTS, getMode, modesForWorld, normalizeSettings,
} from '../config.js';
import { CARS, getCar } from '../vehicle/cars.js';
import { UPGRADE_SLOTS, MAX_UPGRADE_STAGE, computeDynoTelemetry, upgradeEffect, effectiveCarRatings, effectiveClassInfo, hasCarNitro } from '../vehicle/upgradeTuning.js';
import { ElevationStrip, Minimap } from './Minimap.js';
import { speedStreaks } from './speedStreaks.js';
import { CAR_UNLOCKS, MAP_UNLOCKS, MEDAL_LABELS, MEDAL_TARGETS, MEDAL_TIERS, medalTargets, raceTimeLimitFor, streakBoost, trackTimeOfDay } from '../meta/catalog.js';
import { trackKey } from '../meta/trackKey.js';
import { allTracksFinished, firstTrack, isRoamOpen, isTrackFinished, isTrackOpen, nextUnfinishedTrack, trackBefore } from '../meta/trackLock.js';
import { CHAI_GLASS, ICON } from './icons.js';
import { RECORD_BADGE, medalBadge as cardMedalBadge, renderShareCard } from './shareCard.js';
import { canvasToPng, shareCard } from './share.js';
import { track } from '../net/telemetry.js';
import { LESSON_STEPS } from '../game/driftLesson.js';
import { driftTotal, OFF_TRACK_RESET } from '../game/RaceSession.js';
import { COACH_SCENES, COACH_TITLES } from './coachScenes.js';
import { isNameAllowed, NAME_PATTERN } from '../meta/nameFilter.js';
import {
  CAR_SORT_MODES, HUB_TABS, carRatingRows,
  driveUnitSvg, eventCategoryBadge, forzaMapHubMarkup, garageHubMarkup,
  homeHubMarkup, hubHeaderMarkup, mapSubtitleMarkup, rimShowcaseSvg, sortCars, tuneComparison, tunePartInfo, tuningPartSvg,
} from './GarageUi.js';
import { SIDE, TILES } from './garageTiles.js';
import { DriftBackground } from './driftBackground.js';

// CrazyGames shows its own privacy policy and discourages outbound links, so the legal footer is web-only.
const IS_CRAZY_BUILD = typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__;
const IS_CG_ADS = typeof __CG_ADS__ === 'undefined' ? true : Boolean(__CG_ADS__);
/** Hub tabs a newcomer does not see until their first finished race (setRookie). */
const ROOKIE_HIDDEN_TABS = Object.freeze(['party', 'leaderboard', 'achievements']);
/** Garage tabs, in order (Hud.setGarageMode). */
const GARAGE_TRAYS = Object.freeze(['paint', 'rim', 'neon', 'smoke', 'upgrades']);

import { speedValue, distanceLabel, localizeUnits } from './units.js';
const M_TO_FT = 3.28084;

// ------------------------------------------------------------------ formatting (exported for tests)

export function formatTime(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return '--:--.--';
  const cs = Math.max(0, Math.floor(seconds * 100 + 1e-6));
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${m}:${s < 10 ? '0' : ''}${s}.${c < 10 ? '0' : ''}${c}`;
}

export function formatDelta(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return '';
  const sign = seconds < 0 ? '−' : '+';
  return `${sign}${Math.abs(seconds).toFixed(2)}`;
}

const AWARD_GROUPS = [
  { id: 'racing', label: 'Racing', icon: 'trophy' },
  { id: 'drifting', label: 'Drifting', icon: 'flame' },
  { id: 'explorer', label: 'Explorer', icon: 'map' },
  { id: 'garage', label: 'Garage', icon: 'spanner' },
  { id: 'rivals', label: 'Rivals & streaks', icon: 'flag' },
];

/**
 * Challenge badges: a hexagon in the category's colour with its emblem (trophy, tyre smoke, map pin, wrench,
 * crossed flags). Colour comes from CSS (--gc on .sdh-award.is-<group>); locked ones are greyed there.
 */
const AWARD_EMBLEMS = {
  racing: '<path d="M14 11h12v4a6 6 0 0 1-12 0z" class="ab-fill"/><path d="M14 12.5h-3a3 3 0 0 0 3 4M26 12.5h3a3 3 0 0 1-3 4M20 21v4M15.5 28h9M17 25h6" class="ab-line"/>',
  drifting: '<circle cx="17" cy="21" r="6" class="ab-fill"/><circle cx="17" cy="21" r="2.2" class="ab-hole"/><path d="M24 25c2.5 0 4-1.6 4-3.6 0-1.6-1.2-2.6-2.6-2.6M22.5 16.5c1.5-2.2 4.6-2.6 6.4-.8M25 29c3 .4 5.5-1 6-3.4" class="ab-line"/>',
  explorer: '<path d="M9 29l7-10 4 5 3-4 8 9z" class="ab-fill"/><path d="M20 8a4.5 4.5 0 0 1 4.5 4.5c0 3.4-4.5 7.5-4.5 7.5s-4.5-4.1-4.5-7.5A4.5 4.5 0 0 1 20 8z" class="ab-pin"/><circle cx="20" cy="12.5" r="1.6" class="ab-hole"/>',
  garage: '<circle cx="23" cy="21" r="5.5" class="ab-fill"/><circle cx="23" cy="21" r="2" class="ab-hole"/><path d="M23 13v2.2M23 26.8V29M15 21h2.2M28.8 21H31M17.3 15.3l1.6 1.6M27.1 25.1l1.6 1.6M17.3 26.7l1.6-1.6M27.1 16.9l1.6-1.6" class="ab-line"/><path d="M10 30l7-7" class="ab-line ab-thick"/>',
  rivals: '<path d="M12 29L22 11M28 29L18 11" class="ab-line ab-thick"/><path d="M22 11h7l-1.6 3 1.6 3h-7zM18 11h-7l1.6 3-1.6 3h7z" class="ab-fill"/>',
};
function awardBadge(groupId, done) {
  return `<svg class="sdh-award-svg" viewBox="0 0 40 40" aria-hidden="true">
    <path d="M20 2.5l15.2 8.75v17.5L20 37.5 4.8 28.75v-17.5z" class="ab-hex"/>
    <path d="M20 5.5l12.6 7.25v14.5L20 34.5 7.4 27.25v-14.5z" class="ab-inner"/>
    ${AWARD_EMBLEMS[groupId] || AWARD_EMBLEMS.racing}
    ${done ? '<circle cx="31" cy="31" r="6" class="ab-tick-bg"/><path d="M28.2 31.1l2 2 3.8-4" class="ab-tick"/>' : ''}
  </svg>`;
}

/**
 * The hour a stage runs at (catalog.trackTimeOfDay); maps with a fixed sky override it, Hollow Creek keeps its own,
 * and Paper Vale runs every stage in the look the player picked (`own`, the Time of day setting; dawn shows as dusk).
 */
function stageTimeOfDay(mapId, modeId, own = 'day') {
  if (MAPS[mapId]?.looks) return own === 'night' ? 'night' : own === 'sunset' || own === 'dawn' ? 'sunset' : 'day';
  const fixed = { tokyo: 'night', fujimi: 'day', apex: 'day', sakura: 'sunset' }[mapId];
  return fixed || (mapId === 'hollow' || mapId === 'lunar' ? null : trackTimeOfDay(modeId));
}
const TOD_LABEL = { dawn: 'DAWN', day: 'DAYLIGHT', sunset: 'DUSK', night: 'NIGHT' };
function todIcon(tod) {
  const sun = '<circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  const body = tod === 'night'
    ? '<path d="M15.5 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 15.5 3.5z" fill="currentColor"/><circle cx="19" cy="5" r="1.1" fill="currentColor"/>'
    : tod === 'day' ? sun
      : '<path d="M6 16a6 6 0 0 1 12 0" fill="currentColor"/><path d="M12 4.5v3M4.2 9.2l2 2M19.8 9.2l-2 2M2.5 19.5h19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  return `<svg class="sdh-tod-ico is-${tod}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

/** Daily reward art: a chai glass (days 1-2), a coin stack (3-4), a cash pouch (5-6), the day-7 gift. */
function dailyArt(day) {
  if (day >= 7) {
    return `<svg class="sdh-cd-svg" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="9" y="21" width="30" height="19" rx="2" fill="#e5533d" stroke="#15161a" stroke-width="2"/>
      <rect x="7" y="15" width="34" height="7" rx="2" fill="#f0694f" stroke="#15161a" stroke-width="2"/>
      <path d="M21 15h6v25h-6z" fill="#f2b01e" stroke="#15161a" stroke-width="2"/>
      <path d="M24 15c-3-6-10-7-10-3s6 3 10 3zM24 15c3-6 10-7 10-3s-6 3-10 3z" fill="#f2b01e" stroke="#15161a" stroke-width="2" stroke-linejoin="round"/>
    </svg>`;
  }
  if (day >= 5) {
    return `<svg class="sdh-cd-svg" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M17 17c-6 5-9 12-7 18 1.5 5 7 7 14 7s12.5-2 14-7c2-6-1-13-7-18z" fill="#e9c784" stroke="#15161a" stroke-width="2" stroke-linejoin="round"/>
      <path d="M17 17l-3-7 6 3 4-5 4 5 6-3-3 7z" fill="#d7ad5e" stroke="#15161a" stroke-width="2" stroke-linejoin="round"/>
      <path d="M16 17h16" stroke="#15161a" stroke-width="3" stroke-linecap="round"/>
      <circle cx="24" cy="31" r="6.5" fill="#f2b01e" stroke="#15161a" stroke-width="2"/>
      <text x="24" y="34" text-anchor="middle" font-size="7.5" font-weight="900" fill="#15161a">CR</text>
    </svg>`;
  }
  if (day >= 3) {
    const coin = (y) => `<ellipse cx="22" cy="${y + 3}" rx="11" ry="4" fill="#c8901a" stroke="#15161a" stroke-width="2"/><ellipse cx="22" cy="${y}" rx="11" ry="4" fill="#f2b01e" stroke="#15161a" stroke-width="2"/>`;
    return `<svg class="sdh-cd-svg" viewBox="0 0 48 48" aria-hidden="true">
      ${coin(34)}${coin(28)}${coin(22)}
      <g transform="rotate(-18 36 26)"><ellipse cx="36" cy="26" rx="4.5" ry="9" fill="#f2b01e" stroke="#15161a" stroke-width="2"/><ellipse cx="36" cy="26" rx="2" ry="5" fill="none" stroke="#15161a" stroke-width="1.4" opacity="0.5"/></g>
    </svg>`;
  }
  return `<svg class="sdh-cd-svg" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M17 8c-2 2.5 2 4 0 6.5M24 6c-2 2.5 2 4 0 6.5M31 8c-2 2.5 2 4 0 6.5" fill="none" stroke="#9aa0a8" stroke-width="2" stroke-linecap="round" class="sdh-cd-steam"/>
    <path d="M12 17h24l-3 23H15z" fill="#fbf4e4" stroke="#15161a" stroke-width="2" stroke-linejoin="round"/>
    <path d="M13.3 24h21.4l-2.1 16H15.4z" fill="#c8731e"/>
    <path d="M12 17h24l-3 23H15z" fill="none" stroke="#15161a" stroke-width="2" stroke-linejoin="round"/>
    <path d="M16 20l1.6 17" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity="0.7"/>
    <ellipse cx="24" cy="42" rx="14" ry="2.6" fill="#d9d3c4" stroke="#15161a" stroke-width="2"/>
  </svg>`;
}

/** The title has a full line. Progress and XP share a separate row. */
function awardCard(a) {
  const group = AWARD_GROUPS.find((g) => g.id === a.group) || AWARD_GROUPS[0];
  const p = a.progress;
  const pct = a.unlocked ? 1 : p ? Math.min(1, p.value / p.target) : 0;
  const state = a.unlocked ? 'is-done' : p && p.value > 0 ? 'is-going' : 'is-locked';
  const status = a.unlocked ? 'Completed' : p ? `${formatInt(p.value)} / ${formatInt(p.target)}` : group.label;
  return `
    <li class="sdh-award ${state} is-${esc(group.id)}" style="--p:${pct.toFixed(3)}">
      <button type="button" class="sdh-award-btn" data-act="award-toggle" aria-pressed="false" data-description="${esc(a.description)}">
        <span class="sdh-award-icon">${awardBadge(group.id, a.unlocked)}</span>
        <span class="sdh-award-main">
          <b>${esc(a.title)}</b>
          <span class="sdh-award-meta">
            <span class="sdh-award-count sdh-num">${esc(status)}</span>
            ${p && !a.unlocked ? '<span class="sdh-award-bar"><i></i></span>' : ''}
            <em>${a.unlocked ? ICON.check : '+' + formatInt(a.xp) + ' XP'}</em>
          </span>
        </span>
      </button>
    </li>`;
}

/** The challenge tabs: everything still to do (closest first), each category, and what is already done. */
const AWARD_TABS = Object.freeze([
  Object.freeze({ id: 'todo', label: 'To do' }),
  ...AWARD_GROUPS.map((g) => Object.freeze({ id: g.id, label: g.label.split(' ')[0] })),
  Object.freeze({ id: 'done', label: 'Done' }),
]);

const awardScore = (a) => (a.progress ? a.progress.value / a.progress.target : 0);

/** Achievements for one tab: open goals sorted closest-to-done first, finished ones last (or only, on Done). */
function awardsMarkup(list, tab = 'todo') {
  const open = list.filter((a) => !a.unlocked).sort((x, y) => awardScore(y) - awardScore(x));
  const done = list.filter((a) => a.unlocked);
  let items;
  if (tab === 'todo') items = open;
  else if (tab === 'done') items = done;
  else items = [...open.filter((a) => a.group === tab), ...done.filter((a) => a.group === tab)];
  if (!items.length) {
    return `<p class="sdh-award-empty">${tab === 'done' ? 'Nothing finished yet. Your first race gets you started.' : 'All done here!'}</p>`;
  }
  return `<ul class="sdh-award-grid">${items.map(awardCard).join('')}</ul>`;
}

/** Keep the selected item visible when a grid resizes. The step buttons wrap at both ends. */
export function itemPage(count, size, index, delta = 0) {
  const pages = Math.max(1, Math.ceil(count / size));
  const current = Math.min(pages - 1, Math.floor(index / size));
  const page = (current + delta + pages) % pages;
  return { page, pages, start: page * size };
}

/** Five mastery stars, `n` of them filled. */
function masteryMarkup(n) {
  return `<span class="sdh-mastery" title="Mastery ${n}/5" aria-label="Mastery ${n} of 5">${'<i class="is-on"></i>'.repeat(n)}${'<i></i>'.repeat(5 - n)}</span>`;
}

/** "5h 12m" (or "12m") until the next UTC midnight, when daily rewards and challenges roll over. */
export function untilUtcMidnight(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  const mins = Math.max(1, Math.ceil((next.getTime() - now) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}

/** Contract progress: km goals keep one decimal, counts are whole. */
function formatContract(value) {
  return Number.isInteger(value) ? formatInt(value) : value.toFixed(1);
}

export function formatInt(value) {
  const n = Math.round(Number(value) || 0);
  const s = String(Math.abs(n));
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return n < 0 ? `-${out}` : out;
}

/** Medal target text: 2:48.0 for times, 8,000 for scores. */
export function formatTarget(kind, value) {
  if (!Number.isFinite(value)) return '';
  if (kind === 'score') return formatInt(value);
  const ds = Math.round(value * 10);
  const m = Math.floor(ds / 600);
  const sec = (ds % 600) / 10;
  return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
}

/** Best medal tier a time (lower is better) or score (higher is better) earns on a map (default Alpine), or null. */
export function medalFor(modeId, value, mapId) {
  const t = medalTargets(trackKey(mapId, modeId));
  if (!t || !Number.isFinite(value)) return null;
  let best = null;
  for (const tier of MEDAL_TIERS) {
    if (t.kind === 'score' ? value >= t[tier] : value <= t[tier]) best = tier;
  }
  return best;
}

/** Driver names: 2-16 characters of letters, digits, space, - and _. Returns the cleaned name or null. */
export function validateName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return NAME_PATTERN.test(name) && isNameAllowed(name) ? name : null;
}

const medalBadge = (tier, extra = '') => (tier
  ? `<span class="sdh-medal is-${esc(tier)}${extra}" title="${esc(MEDAL_LABELS[tier] || tier)} medal">${esc((MEDAL_LABELS[tier] || tier).charAt(0))}</span>`
  : `<span class="sdh-medal is-none${extra}" aria-hidden="true"></span>`);

/** Short leaderboard tab text: the mode's own `tab`, else the first word of its label. */
function tabLabel(mode) {
  return mode.tab || String(mode.label).split(' ')[0];
}

/** 'time' | 'score' | 'none' — which record a mode keeps. */
export function recordKind(mode) {
  if (!mode || mode.id === 'roam') return 'none';
  if (mode.id === 'drift' || mode.timeLimit) return 'score';
  return 'time';
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const hex = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

/** Party codes: 5 characters, A-Z and 2-9 only (no 0/1 to avoid confusion with O/I in a shouted code). */
export function normalizePartyCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);
}

export function isPartyCode(value) {
  return /^[A-Z2-9]{5}$/.test(String(value ?? ''));
}

/** A safe CSS colour for a car paint given as 0xRRGGBB or '#rgb'/'#rrggbb'; null otherwise. */
export function paintColor(paint) {
  if (Number.isFinite(paint)) return hex(paint);
  return typeof paint === 'string' && /^#[0-9a-f]{3,8}$/i.test(paint) ? paint : null;
}

// ------------------------------------------------------------------ cached DOM writers

/** A text slot that only touches the DOM when its value changes. */
class Text {
  constructor(el) {
    this.node = document.createTextNode('');
    el.replaceChildren(this.node);
    this.raw = undefined;
  }

  set(str) {
    if (str !== this.raw) {
      this.raw = str;
      this.node.data = str;
    }
  }

  /** Compares the raw (usually quantised numeric) key; formats only when it changed. */
  setKey(key, format) {
    if (key !== this.raw) {
      this.raw = key;
      this.node.data = format(key);
    }
  }
}

class Flag {
  constructor(el, cls) {
    this.el = el;
    this.cls = cls;
    this.v = el.classList.contains(cls);
  }

  set(on) {
    const v = Boolean(on);
    if (v !== this.v) {
      this.v = v;
      this.el.classList.toggle(this.cls, v);
    }
  }
}

class Style {
  constructor(el, prop) {
    this.el = el;
    this.prop = prop;
    this.key = undefined;
  }

  setKey(key, format) {
    if (key !== this.key) {
      this.key = key;
      this.el.style.setProperty(this.prop, format(key));
    }
  }
}

/**
 * Fixed-width character cells for fast-changing numbers. Teko has proportional figures and no
 * tabular-nums feature, so each character sits in its own cell (digits share one width) and only
 * cells whose character changed are written. Same interface as Text (raw, set, setKey).
 */
class Digits {
  constructor(el, cells) {
    el.replaceChildren();
    el.classList.add('sdh-digits');
    this.cells = [];
    for (let i = 0; i < cells; i += 1) {
      const span = document.createElement('span');
      const t = document.createTextNode('');
      span.appendChild(t);
      span.className = 'sdh-c-e';
      el.appendChild(span);
      this.cells.push({ span, t, ch: '', type: 'e' });
    }
    this.raw = undefined;
  }

  set(str) {
    if (str !== this.raw) {
      this.raw = str;
      this.write(String(str));
    }
  }

  setKey(key, format) {
    if (key !== this.raw) {
      this.raw = key;
      this.write(String(format(key)));
    }
  }

  write(str) {
    const n = this.cells.length;
    const s = str.length > n ? str.slice(-n) : str;
    const pad = n - s.length;
    for (let i = 0; i < n; i += 1) {
      const cell = this.cells[i];
      const ch = i < pad ? '' : s[i - pad];
      if (ch === cell.ch) continue;
      cell.ch = ch;
      cell.t.data = ch;
      const type = ch === '' ? 'e' : (ch >= '0' && ch <= '9') ? 'd' : 'p';
      if (type !== cell.type) {
        cell.type = type;
        cell.span.className = `sdh-c-${type}`;
      }
    }
  }
}

// ------------------------------------------------------------------ icons

/** Original hill-road slogans in the spirit of mountain road signs (not copies of real ones). */
export const SLOGANS = Object.freeze([
  'Hairpins are for hair, not for haste.',
  'Chai is waiting. Arrive alive.',
  'Fog ahead. Ego behind.',
  'Monkeys have right of way.',
  'The view is better when you stop.',
  'Drift in the game, not in life.',
  'Mountains are patient. Be a mountain.',
  'Honk at the bend, not at your friend.',
  'The khud is deep. Keep your line.',
  'Blind bend, open mind, slow foot.',
  'Slow on the slope, home with hope.',
  'Brakes before bravado.',
  'Clouds are free. Brake pads are not.',
  'Landour will wait. Let it.',
  'Mist is not a race track.',
]);

/** PaperRazzi's own lines for the same boards: the hill-road ones above name Mussoorie (khud, Landour, monkeys). */
export const PAPER_SLOGANS = Object.freeze([
  'Fold the corner, not the car.',
  'Paper roads. Real brakes.',
  'Turn the page gently.',
  'Mind the crease.',
  'Petals on the road. Ease off the throttle.',
  'Cut along the dotted line, not across it.',
  'Read the road like a storybook.',
  'Glue dries slow. So should you.',
  'Every bend is a pop-up. Look before it opens.',
  'The next page will wait.',
]);

/**
 * Scrolls a region tile into view inside its own list only. scrollIntoView() also scrolls every scrollable
 * ancestor, which jolted the whole Drive Now view (and the strip's scroll snap) each time the list was redrawn.
 */
function revealInStrip(tile) {
  const strip = tile?.closest?.('.sdh-forza-regions');
  if (!strip) return;
  const box = strip.getBoundingClientRect();
  const r = tile.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const dx = r.left < box.left ? r.left - box.left : r.right > box.right ? r.right - box.right : 0;
  const dy = r.top < box.top ? r.top - box.top : r.bottom > box.bottom ? r.bottom - box.bottom : 0;
  if (dx || dy) strip.scrollBy?.({ left: dx, top: dy });
}

/** The slogan list for a map. */
export function slogansFor(mapId) {
  return mapId === 'paper' ? PAPER_SLOGANS : SLOGANS;
}

const TACH_BLOCKS = 14;
const TACH_COLORS = ['blue', 'white', 'red', 'green', 'yellow'];

let stylesRefCount = 0;

export class Hud {
  /**
   * @param {HTMLElement} root
   * @param {{settings?: Object, modes?: Array, records?: Object, injectStyles?: boolean,
   *          minimap?: {radius?: number, rotate?: boolean}}} options
   */
  constructor(root, { settings = DEFAULT_SETTINGS, modes = [], records = {}, injectStyles = true, minimap = {} } = {}) {
    this.root = root;
    this.modes = modes;
    this.records = records || {};
    this.settings = normalizeSettings(settings);
    this.uid = `sdh${Math.random().toString(36).slice(2, 8)}`;
    this.screen = 'menu';
    this.sub = null; // open sub-panel: 'settings' | 'leaderboard' | 'achievements' | 'party'
    this.hubTab = 'home';
    this.lastMainTab = 'home';
    this.garageMode = 'view';
    this.carSort = 'default';
    this.specsOpen = false;
    this.forzaModeId = modes[0]?.id || 'sprint';
    this.forzaView = 'map';
    this.stageMode = 'image';
    this.loadingActive = false;
    this.adBlocking = false;
    this.titleReady = false;
    this.headlightsOn = false;
    this.subSource = 'menu';
    this.settingsSource = 'menu';
    this.profile = null;
    this.medals = {};
    this.mapId = this.settings.map; // the map actually loaded comes in through setMap()
    this.previewMapId = this.mapId; // the map shown in the homepage drone preview
    this.daily = null;
    this.leaderboards = {};
    this.lbMode = null;
    /** 'all' or 'week': which board the leaderboard panel shows (MetaLayer.loadLeaderboard reads it). */
    this.lbWindow = 'all';
    this.lbNearMe = false;
    this.tuneZoom = true;
    this.selectedUpgradeSlot = 'engine';
    this.tunePreviewStage = null;
    this.bannerId = null;
    /** CrazyGames menu banner: Game.js manages active slot visibility via activeBannerId/onBannerVisible. */
    this.onBannerVisible = () => {};
    this.onPlatformLogin = () => {};
    this.bannerVisible = false;
    this.lbRequested = { mode: null, at: 0 };
    this.achievements = [];
    this.garage = null;
    this.players = [];
    this.ghost = null;
    this.notifyQueue = [];
    /** Career pop-ups held while a run is on (setDriving); see releaseNotifications. */
    this.heldNotify = [];
    this.driving = false;
    this.recentToasts = new Map();
    this.rivals = [];
    this.notifyBusy = false;
    this.renaming = false;
    this.dialogOpen = false;
    this.checkinOpen = false;
    this.checkin = null;
    this.checkInAutoShown = false;
    this.checkInCanAutoOpen = false;
    this.checkInRewardedReady = true;
    this.selectedLockedPaint = null;
    this.wrapCategory = 'all';
    this.trayStarts = {};
    this.trayKeys = {};
    this.debugVisible = false;
    this.countdownText = '';
    this.track = null;
    this.activeRoad = null;
    this.lastCar = null;
    this.lastActiveCar = null;
    this.timers = new Set();
    this.party = null; // last view passed to setParty()
    this.partyResults = null;
    this.partyKey = '';
    this.standingsKey = '';
    this.finishFresh = false;
    this.reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

    // Callbacks assigned by the game.
    const noop = () => {};
    this.noopRef = noop;
    this.onStart = noop;
    this.onPause = noop;
    this.onCycleTimeOfDay = noop;
    this.onResume = noop;
    this.onExtendTime = noop;
    this.onCheckInClaim = noop;
    this.onCheckInRescue = noop;
    this.onGarageAdCredits = noop;
    this.onTryPaint = noop;
    this.onRestart = noop;
    this.onMenu = noop;
    this.onOpenSettings = noop;
    this.onCloseSettings = noop;
    this.onApplySettings = noop;
    this.onSettingsChange = noop;
    this.onHapticsPreview = noop;
    this.onFullscreen = noop;
    this.onCamera = noop;
    this.onRespawn = noop;
    this.onRename = noop;
    this.onStartDaily = noop;
    this.onDuel = noop;
    this.onStartQuest = noop;
    this.onRaceGhost = noop;
    /** Link that goes with a shared result ({mapId, modeId, time|score, name}); Game.js makes it a challenge link. */
    this.getShareUrl = () => 'https://www.slopdrift.xyz/';
    /** Game.js: a copy of the next rendered frame, for the share card's backdrop. */
    this.captureFrame = () => null;
    this.onOpenLeaderboard = noop;
    this.onLeaderboardRequest = noop;
    this.onRaceLeaderboardGhost = noop;
    /** Watch a run: (source, {modeId, playerId, name}) with source 'finish' (this run) or 'leaderboard'. */
    this.onWatchReplay = noop;
    this.onReplayExit = noop;
    this.onCosmetic = noop;
    this.onPreviewNumber = noop;
    this.onFavoriteCar = noop;
    this.onPreviewCar = noop;
    this.onBuyUpgrade = noop;
    this.onBuyCarEarly = noop;
    this.onBuyMap = noop;
    this.onTestDriveCar = noop;
    this.onDoubleRewards = noop;
    this.onToggleGhost = noop;
    this.onTitleStart = noop;
    this.onTitleRoam = noop;
    this.onToggleStartGate = noop;
    this.onHubTabChange = noop;
    this.onGarageOrbit = noop;
    /** Home: drag spins the car in place (dx pixels, dragging). */
    this.onHomeSpin = noop;
    this.onGaragePreviewTime = noop;
    this.onGaragePreviewLights = noop;
    this.inspectEngine = false;
    this.onGarageRev = noop;
    // Party callbacks are assigned by the game and always invoked with `?.`.
    this.onPartyCreate = null;
    this.onPartyJoin = null;
    this.onPartyLeave = null;
    this.onPartySelect = null;
    this.onPartyReady = null;
    this.onPartyStart = null;
    this.onPartyRematch = null;
    this.onPartyBack = null;
    this.onPartyCopyLink = null;

    if (injectStyles) this.injectStyles();
    this.build();
    this.loadGarageSheet();
    this.bind();
    this.setRecords(this.records);
    this.setSettings(this.settings);
    this.minimap = new Minimap(this.q('.sdh-map canvas'), { radius: minimap.radius ?? 420, rotate: minimap.rotate ?? true });
    this.elevation = new ElevationStrip(this.q('.sdh-elev-strip'));
    this.renderProfile();
    this.renderDaily();
    this.renderPlayers();
    this.renderGhost();
    this.renderParty();
    this.setHudMode('race');
    this.applyScreen();
    this.markReady();
  }

  get settingsOpen() {
    return this.sub === 'settings';
  }

  set settingsOpen(open) {
    if (open) this.sub = 'settings';
    else if (this.sub === 'settings') this.sub = null;
  }

  // Keep a single copy across tray changes even in embedded browsers without
  // an HTTP cache. The car itself still uses the original full-resolution art.
  async loadGarageSheet() {
    const url = new URL('../assets/ui/garage-swatches.webp', import.meta.url).href;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      if (this.destroyed) return;
      this.garageSheet = URL.createObjectURL(blob);
      const sheet = new Image();
      sheet.src = this.garageSheet;
      await sheet.decode?.();
    } catch {
      if (this.garageSheet) URL.revokeObjectURL(this.garageSheet);
      this.garageSheet = null;
    }
    if (!this.destroyed) this.el.style.setProperty('--garage-sheet', `url("${this.garageSheet || url}")`);
  }

  injectStyles() {
    this.injectedStyles = true;
    stylesRefCount += 1;
    if (!document.querySelector('link[data-sdh-theme]')) {
      // Fonts and colour tokens; must come before hud.css.
      const theme = document.createElement('link');
      theme.rel = 'stylesheet';
      theme.href = new URL('./theme.css', import.meta.url).href;
      theme.dataset.sdhTheme = '';
      document.head.appendChild(theme);
    }
    let link = document.querySelector('link[data-sdh-styles]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('./hud.css', import.meta.url).href;
      link.dataset.sdhStyles = '';
      document.head.appendChild(link);
    }
    this.stylesLink = link;
  }

  /** Enables transitions once the sheet applies, so nothing animates in from browser-default styles. */
  markReady() {
    const ready = () => requestAnimationFrame(() => requestAnimationFrame(() => this.el?.classList.add('is-ready')));
    const link = this.stylesLink;
    if (link && !link.sheet) link.addEventListener('load', ready, { once: true });
    else ready();
  }

  q(sel) {
    return this.el.querySelector(sel);
  }

  // ---------------------------------------------------------------- build

  build() {
    const el = document.createElement('div');
    el.className = MULTIPLAYER_COMING_SOON ? 'sdh is-mp-soon' : 'sdh';
    // Hidden until hud.css applies (it overrides this with !important), so no unstyled flash on first paint.
    el.style.visibility = 'hidden';
    el.innerHTML = `
      <div class="sdh-race" aria-hidden="true">
        <div class="sdh-speedfx" aria-hidden="true"></div>
        <section class="sdh-tl">
          <div class="sdh-mode"><span class="sdh-mode-label"></span><span class="sdh-lap"></span></div>
          <div class="sdh-main sdh-plate"><span class="sdh-plate-ind">IND</span><span class="sdh-plate-reg">UK 07</span><span class="sdh-plate-dot">·</span><span class="sdh-main-time sdh-num"></span></div>
          <div class="sdh-ghost-delta"><span class="sdh-k">GHOST</span><span class="sdh-ghost-delta-v sdh-num"></span></div>
          <div class="sdh-rows">
            <div class="sdh-row" data-row="0"><span class="sdh-k"></span><span class="sdh-v sdh-num"></span></div>
            <div class="sdh-row" data-row="1"><span class="sdh-k"></span><span class="sdh-v sdh-num"></span></div>
            <div class="sdh-row" data-row="2"><span class="sdh-k"></span><span class="sdh-v sdh-num"></span></div>
          </div>
          <div class="sdh-progress"><i></i></div>
          <div class="sdh-mill-speed sdh-num" role="status" hidden></div>
          <section class="sdh-standings" aria-label="Race standings" hidden>
            <div class="sdh-st-head"><span>ORDER</span><span class="sdh-st-count sdh-num"></span></div>
            <ol class="sdh-st-list"></ol>
          </section>
        </section>
        <div class="sdh-tc">
          <div class="sdh-wrongway" role="alert"><span>WRONG WAY</span></div>
          <button type="button" class="sdh-offroad" data-act="respawn" tabindex="-1">
            <span class="sdh-offroad-text">Off road</span><span class="sdh-keycap">R</span><span>respawn</span>
          </button>
          <div class="sdh-rotate" role="status" aria-label="Turn your phone">
            <span class="sdh-rotate-phone" aria-hidden="true"></span>
            <b>Turn your phone sideways</b>
            <span>Driving needs the width: steering on the left, pedals on the right.</span>
            <button type="button" class="sdh-btn" data-act="portrait-ok" aria-label="Dismiss: play in portrait">OK</button>
          </div>
          <div class="sdh-driving-cue" role="status"></div>
          <div class="sdh-howto sdh-coach" role="status" data-cur="0">
            <div class="sdh-coach-head">
              <span>DRIFT SCHOOL</span>
              <span class="sdh-coach-pips" aria-hidden="true">${LESSON_STEPS.map((_, i) => `<i data-pip="${i}"></i>`).join('')}</span>
              <span class="sdh-coach-count sdh-num">1 / ${LESSON_STEPS.length}</span>
            </div>
            <div class="sdh-coach-stage">${COACH_SCENES.map((scene, i) => `<div class="sdh-coach-scene" data-scene="${i}">${scene}</div>`).join('')}</div>
            <ol class="sdh-coach-steps">${LESSON_STEPS.map((step, i) => `
              <li data-step="${i}"${step.noKit ? ' class="has-nokit"' : ''}><b class="sdh-coach-title">${COACH_TITLES[i] || ''}</b><span><span class="sdh-coach-keys">${step.keys}</span><span class="sdh-help-touch">${esc(step.touch)}</span>${step.noKit ? `<span class="sdh-coach-nokit">${esc(step.noKit)}</span>` : ''}</span></li>`).join('')}
            </ol>
            <div class="sdh-coach-done"><b class="sdh-coach-title">YOU’RE A DRIFTER</b><span>Chain drifts for a bigger multiplier and more nitro.</span></div>
            <div class="sdh-coach-foot"><span class="sdh-help-keys"><kbd>A</kbd><kbd>D</kbd> steer</span><span class="sdh-help-keys"><kbd>R</kbd> respawn</span><span class="sdh-help-keys"><kbd>P</kbd> menu</span><span class="sdh-help-touch"><span data-p="steerHint">Arrows</span> on the left steer · Pause top right</span></div>
          </div>
        </div>
        <div class="sdh-tr">
          <div class="sdh-iconbar">
            <button type="button" class="sdh-icon" data-act="cycle-tod" data-tod-btn aria-label="Time of day: Day. Switch to Dusk (L)" title="Day · Dusk · Night (L)" hidden>${todIcon('day')}</button>
            <button type="button" class="sdh-icon" data-act="camera" aria-label="Change camera" title="Camera (C)">${ICON.camera}</button>
            <button type="button" class="sdh-icon" data-act="pause" aria-label="Pause" title="Pause (P)">${ICON.pause}</button>
            ${IS_CRAZY_BUILD ? '' : `<button type="button" class="sdh-icon sdh-fs" data-act="fullscreen" aria-label="Fullscreen" title="Fullscreen (F)">${ICON.expand}${ICON.shrink}</button>`}
          </div>
          <div class="sdh-cam-chip"><span></span></div>
          <div class="sdh-race-chips">
            <div class="sdh-mini-player"><span class="sdh-lv-badge sdh-lv-sm sdh-num" data-p="level"></span><span class="sdh-mini-name" data-p="name"></span><span class="sdh-mini-xp"><i data-p="xp"></i></span></div>
            <div class="sdh-online-chip"><i class="sdh-dot"></i><span data-p="onlineChip"></span></div>
            <button type="button" class="sdh-ghost-chip" data-act="ghost" tabindex="-1" title="Show or hide the ghost">${ICON.ghost}<span></span></button>
          </div>
        </div>
        <section class="sdh-bl">
          <div class="sdh-map"><canvas aria-label="Minimap"></canvas></div>
          <div class="sdh-elev sdh-card">
            <div class="sdh-elev-top">
              <span class="sdh-k">ALT</span>
              <span class="sdh-elev-alt sdh-num"></span><span class="sdh-elev-unit"></span>
              <span class="sdh-grade"><svg viewBox="0 0 20 12" aria-hidden="true"><path d="M1 11h18L19 3z"/></svg><span class="sdh-grade-v sdh-num"></span></span>
            </div>
            <canvas class="sdh-elev-strip" aria-hidden="true"></canvas>
          </div>
        </section>
        <section class="sdh-bc">
          <div class="sdh-drift-style" aria-live="polite"><span></span><em></em></div>
          <div class="sdh-drift">
            <div class="sdh-drift-head">
              <span class="sdh-drift-tag">DRIFT</span>
              <span class="sdh-drift-angle sdh-num"></span>
              <span class="sdh-drift-mult sdh-num"></span>
            </div>
            <div class="sdh-drift-total">
              <div>BANKED<span class="sdh-drift-bank sdh-num"></span></div>
              <span aria-hidden="true">+</span>
              <div>LIVE<span class="sdh-drift-live sdh-num"></span></div>
              <span aria-hidden="true">=</span>
              <div>TOTAL<span class="sdh-drift-score sdh-num"></span></div>
            </div>
            <div class="sdh-drift-timer"><i></i></div>
          </div>
          <div class="sdh-stamp sdh-drift-stamp" aria-hidden="true">DRIVE SAFE</div>
        </section>
        <section class="sdh-br">
          <div class="sdh-speedo">
            <div class="sdh-stone">
              <div class="sdh-stone-cap"><span class="sdh-unit"></span></div>
              <div class="sdh-stone-face"><span class="sdh-speed sdh-num"></span></div>
              <div class="sdh-tach" aria-hidden="true"></div>
              <div class="sdh-gearbox">
                <span class="sdh-pedal sdh-pedal-brake"><i></i></span>
                <span class="sdh-gear sdh-num"></span>
                <span class="sdh-pedal sdh-pedal-gas"><i></i></span>
              </div>
            </div>
            <div class="sdh-fitted" role="img" hidden></div>
            <div class="sdh-nitro"><span class="sdh-k">${ICON.nitro}<span>N₂O</span></span><div class="sdh-nitro-bar"><i></i></div></div>
          </div>
        </section>
        <pre class="sdh-debug"></pre>
      </div>
      <div class="sdh-countdown" aria-live="assertive"><span></span></div>
      <div class="sdh-checkpoints" aria-live="polite"></div>
      <div class="sdh-slogan" aria-live="polite"><span></span></div>
      <div class="sdh-toasts" aria-live="polite"></div>
      <div class="sdh-clip-frame" aria-hidden="true"></div>
      <div class="sdh-replay" role="status" hidden>
        <span class="sdh-replay-tag">${ICON.camera}<span>REPLAY</span></span>
        <b class="sdh-replay-name" data-rp="name"></b>
        <span class="sdh-num sdh-replay-clock" data-rp="clock">0:00.0</span>
        <button type="button" class="sdh-btn" data-act="replay-clip" title="Clip mode: no interface, then a 9:16 frame for vertical video">${ICON.camera}<span>Clip</span></button>
        <span class="sdh-replay-note" data-rp="export"></span>
        ${[['wide','16∶9'],['vertical','9∶16'],['stop','Stop'],['cancel','Cancel'],['save','Download']].map(([act,label]) =>
          `<button type="button" hidden class="sdh-btn" data-act="replay-export" data-export="${act}">${label}</button>`).join('')}
        <button type="button" class="sdh-btn" data-act="replay-exit">${ICON.back}<span>Back</span><kbd>P</kbd></button>
      </div>
      <div class="sdh-touch" aria-hidden="true"></div>
      <div class="sdh-veil"></div>
      <div class="sdh-wipe" aria-hidden="true"><i></i><i></i><i></i></div>
      ${hubHeaderMarkup(this.uid, CHAI_GLASS)}
      ${this.menuMarkup()}
      ${this.pauseMarkup()}
      <aside class="sdh-panel sdh-panel-finish" data-panel="finish" aria-label="Results">
        <div class="sdh-finish-body"></div>
        <footer class="sdh-panel-foot sdh-finish-foot">
          <div class="sdh-fin-bonus">
            <button type="button" class="sdh-btn sdh-btn-bonus" data-act="double-rewards" hidden>${ICON.play}<span>2× XP &amp; CR (Ad)</span></button>
            <button type="button" class="sdh-btn sdh-btn-bonus" data-act="finish-test-drive" hidden>${ICON.play}<span>Test drive</span></button>
          </div>
          <div class="sdh-fin-main">
            <button type="button" class="sdh-btn sdh-btn-primary sdh-fin-retry" data-act="restart" aria-keyshortcuts="R" title="Retry (R)">${ICON.restart}<span>RETRY</span></button>
            <button type="button" class="sdh-btn sdh-btn-primary" data-act="party-back" hidden>${ICON.party}<span>Back to party</span></button>
            <button type="button" class="sdh-btn sdh-fin-continue" data-act="finish-drift" hidden>POP-UP DRIFT ATTACK</button>
            <button type="button" class="sdh-btn sdh-fin-continue" data-act="finish-next" hidden><span>CONTINUE</span><small data-fin="next">Next event</small></button>
            <button type="button" class="sdh-btn sdh-fin-continue" data-act="menu" data-fin="menuMain"><span>CONTINUE</span><small>Main menu</small></button>
          </div>
          <div class="sdh-fin-more" role="toolbar" aria-label="More">
            <button type="button" class="sdh-fin-tool" data-act="paper-practice" hidden>${ICON.flag}<span>Practice</span></button>
            <button type="button" class="sdh-fin-tool" data-act="watch-highlight" hidden>${ICON.camera}<span>Highlight</span></button>
            <button type="button" class="sdh-fin-tool" data-act="watch-replay" hidden title="Watch the replay">${ICON.camera}<span>Replay</span></button>
            <button type="button" class="sdh-fin-tool" data-act="race-ghost" title="Race your ghost">${ICON.ghost}<span>Ghost</span></button>
            <button type="button" class="sdh-fin-tool" data-act="finish-leaderboard" title="Leaderboard">${ICON.trophy}<span>Ranks</span></button>
            <button type="button" class="sdh-fin-tool" data-act="share-result" title="Share your result">${ICON.share}<span>Share</span></button>
            <button type="button" class="sdh-fin-tool" data-act="menu" data-fin="menuMore" hidden title="Main menu">${ICON.home}<span>Menu</span></button>
          </div>
        </footer>
      </aside>
      <aside class="sdh-panel sdh-panel-finish sdh-panel-party-results" data-panel="party-results" aria-label="Party results">
        <div class="sdh-party-results-body"></div>
        <footer class="sdh-panel-foot sdh-finish-foot">
          <button type="button" class="sdh-btn sdh-btn-primary" data-act="party-rematch" hidden>${ICON.restart}<span>Rematch</span></button>
          <button type="button" class="sdh-btn" data-act="party-back">${ICON.party}<span>Back to party</span></button>
          <button type="button" class="sdh-btn" data-act="party-leave">${ICON.exit}<span>Leave party</span></button>
          <button type="button" class="sdh-btn" data-act="menu">${ICON.home}<span>Main menu</span></button>
        </footer>
      </aside>
      ${this.partyMarkup()}
      ${this.settingsMarkup()}
      ${this.leaderboardMarkup()}
      ${this.achievementsMarkup()}
      ${this.nameDialogMarkup()}
      ${this.checkInDialogMarkup()}
      <div class="sdh-loading" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="Loading">
        <canvas class="sdh-drift-bg" aria-hidden="true"></canvas>
        <canvas class="sdh-loading-canvas" aria-hidden="true"></canvas>
        <div class="sdh-loading-fx" aria-hidden="true">
          <div class="sdh-loading-vignette"></div>
        </div>
        <div class="sdh-loading-scrim" aria-hidden="true"></div>
        <div class="sdh-loading-inner">
          <div class="sdh-title-chips">
            <span class="sdh-title-chip is-map" data-title="mapBadge">MUSSOORIE</span>
            <span class="sdh-title-chip" data-title="carBadge">RALLY HATCH</span>
            <button type="button" class="sdh-title-chip is-goals" data-act="title-events" data-title="goals" hidden></button>
          </div>
          <div class="sdh-brand sdh-brand-xl"><span>SLOP DRIFT</span>${CHAI_GLASS}</div>
          <div class="sdh-loading-sub" data-title="mapSub">${mapSubtitleMarkup(this.mapId || DEFAULT_MAP, MAPS[this.mapId])}</div>
          <div class="sdh-slogan-board sdh-loading-slogan"><span></span></div>
          <div class="sdh-loading-progress">
            <div class="sdh-loading-bar"><i></i></div>
            <div class="sdh-loading-meta"><span class="sdh-loading-label"></span><span class="sdh-loading-pct sdh-num"></span></div>
          </div>
          <div class="sdh-loading-help">
            <span class="sdh-help-keys"><kbd>W</kbd><kbd>S</kbd> gas / brake</span>
            <span class="sdh-help-keys"><kbd>A</kbd><kbd>D</kbd> steer</span>
            <span class="sdh-help-keys"><kbd>Space</kbd> handbrake drift</span>
            <span class="sdh-help-keys"><kbd>P</kbd> menu</span>
            <span class="sdh-help-touch"><span data-p="steerHint">Arrows</span> on the left steer · Gas, brake and drift on the right</span>
          </div>
          <div class="sdh-title-actions" hidden>
            <button type="button" class="sdh-btn sdh-btn-primary sdh-title-roam" data-act="title-roam">${ICON.play}<span>DRIVE</span><kbd>ENTER</kbd></button>
            <button type="button" class="sdh-btn sdh-title-start" data-act="title-start">${ICON.car}<span>GARAGE &amp; EVENTS</span><kbd>G</kbd></button>
            <button type="button" class="sdh-btn sdh-title-maps" data-act="title-maps">${ICON.map}<span>MAP</span><kbd>M</kbd></button>
          </div>
          <div class="sdh-loading-options">
            <span class="sdh-title-keyhint" data-title="readyHint" hidden>Free roam the mountain, or pick a race from Garage &amp; Events</span>
          </div>
        </div>
        ${IS_CRAZY_BUILD ? '' : '<nav class="sdh-legal" aria-label="Legal"><a href="privacy/" target="_blank" rel="noopener">Privacy</a><a href="terms/" target="_blank" rel="noopener">Terms</a></nav>'}
      </div>
      <div class="sdh-ad-veil" role="status" aria-live="polite" hidden>
        <div class="sdh-ad-box">
          <span class="sdh-ad-spin" aria-hidden="true"></span>
          <b>Loading ad…</b>
          <small>Gameplay is paused until the ad closes</small>
        </div>
      </div>`;
    this.root.appendChild(el);
    this.el = el;
    this.touchRoot = this.q('.sdh-touch');
    this.raceEl = this.q('.sdh-race');

    const row = (i) => this.q(`.sdh-row[data-row="${i}"]`);
    this.v = {
      modeLabel: new Text(this.q('.sdh-mode-label')),
      lap: new Text(this.q('.sdh-lap')),
      mainTime: new Digits(this.q('.sdh-main-time'), 8),
      mainWarn: new Flag(this.q('.sdh-main'), 'is-warn'),
      speedFast: new Flag(this.raceEl, 'is-fast'),
      ghostDeltaOn: new Flag(this.q('.sdh-ghost-delta'), 'is-on'),
      ghostDeltaAhead: new Flag(this.q('.sdh-ghost-delta'), 'is-ahead'),
      ghostDeltaBehind: new Flag(this.q('.sdh-ghost-delta'), 'is-behind'),
      ghostDeltaVal: new Text(this.q('.sdh-ghost-delta-v')),
      rows: [0, 1, 2].map((i) => ({
        el: row(i),
        k: new Text(row(i).querySelector('.sdh-k')),
        v: new Digits(row(i).querySelector('.sdh-v'), 11),
        show: new Flag(row(i), 'is-on'),
        good: new Flag(row(i), 'is-good'),
      })),
      progress: new Style(this.q('.sdh-progress i'), 'transform'),
      progressOn: new Flag(this.q('.sdh-progress'), 'is-on'),
      wrongWay: new Flag(this.q('.sdh-wrongway'), 'is-on'),
      offRoad: new Flag(this.q('.sdh-offroad'), 'is-on'),
      camChip: new Text(this.q('.sdh-cam-chip span')),
      camChipOn: new Flag(this.q('.sdh-cam-chip'), 'is-on'),
      alt: new Digits(this.q('.sdh-elev-alt'), 6),
      altUnit: new Text(this.q('.sdh-elev-unit')),
      grade: new Text(this.q('.sdh-grade-v')),
      gradeTilt: new Style(this.q('.sdh-grade svg'), 'transform'),
      gradeSteep: new Flag(this.q('.sdh-grade'), 'is-steep'),
      gradeDown: new Flag(this.q('.sdh-grade'), 'is-down'),
      driftOn: new Flag(this.q('.sdh-drift'), 'is-on'),
      driftActive: new Flag(this.q('.sdh-drift'), 'is-active'),
      driftAngle: new Text(this.q('.sdh-drift-angle')),
      driftBand: new Text(this.q('.sdh-drift-tag')),
      driftInBand: new Flag(this.q('.sdh-drift-angle'), 'is-ideal'),
      driftMult: new Text(this.q('.sdh-drift-mult')),
      driftBank: new Text(this.q('.sdh-drift-bank')),
      driftLive: new Text(this.q('.sdh-drift-live')),
      driftSettled: new Flag(this.q('.sdh-drift'), 'is-settled'),
      driftGrow: new Style(this.q('.sdh-drift'), '--grow'),
      driftStamp: new Flag(this.q('.sdh-drift-stamp'), 'is-on'),
      timing: new Flag(this.q('.sdh-tl'), 'is-timing'),
      driftTimer: new Style(this.q('.sdh-drift-timer i'), 'transform'),
      driftScore: new Text(this.q('.sdh-drift-score')),
      speed: new Digits(this.q('.sdh-speed'), 3),
      unit: new Text(this.q('.sdh-unit')),
      gear: new Text(this.q('.sdh-gear')),
      shift: new Flag(this.q('.sdh-speedo'), 'is-shift'),
      redzone: new Flag(this.q('.sdh-speedo'), 'is-red'),
      reverse: new Flag(this.q('.sdh-speedo'), 'is-reverse'),
      gas: new Style(this.q('.sdh-pedal-gas i'), 'transform'),
      brake: new Style(this.q('.sdh-pedal-brake i'), 'transform'),
      nitro: new Style(this.q('.sdh-nitro-bar i'), 'transform'),
      nitroLow: new Flag(this.q('.sdh-nitro'), 'is-low'),
      nitroOff: new Flag(this.q('.sdh-nitro'), 'is-off'),
      nitroCharge: new Flag(this.q('.sdh-nitro'), 'is-charging'),
      boosting: new Flag(this.q('.sdh-speedo'), 'is-boost'),
      accelerating: new Flag(this.q('.sdh-fitted'), 'is-pulling'),
      sliding: new Flag(this.q('.sdh-fitted'), 'is-sliding'),
      braking: new Flag(this.q('.sdh-fitted'), 'is-braking'),
      loadingBar: new Style(this.q('.sdh-loading-bar i'), 'transform'),
      loadingLabel: new Text(this.q('.sdh-loading-label')),
      loadingPct: new Text(this.q('.sdh-loading-pct')),
    };
    this.debugEl = this.q('.sdh-debug');
    this.debugText = '';
    this.gaugeMax = 0;
    this.modeKey = null;
    this.toastsEl = this.q('.sdh-toasts');
    this.countdownEl = this.q('.sdh-countdown');
    this.countdownSpan = this.q('.sdh-countdown span');
    const clip = this.q('.sdh-map-clip');
    clip?.addEventListener('playing', () => clip.classList.add('is-on'));
    clip?.addEventListener('emptied', () => clip.classList.remove('is-on'));
    clip?.addEventListener('error', () => clip.classList.remove('is-on'));
    this.renderMapStage();
    this.renderGarageShowcase();
  }

  /** A small drawing of a mode's road (from the minimap data) so event lists read as pictures. */
  routeThumb(mode) {
    const track = this.track;
    const roadId = track?.routeRoads?.[mode?.route];
    const road = track?.roads?.find((r) => r.id === roadId);
    if (!road || road.points.length < 4) return '';
    const key = `${mode.route}`;
    if (this.routeThumbs?.has(key)) return this.routeThumbs.get(key);
    const pts = road.points;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
      minZ = Math.min(minZ, pts[i + 1]); maxZ = Math.max(maxZ, pts[i + 1]);
    }
    const W = 64; const H = 40; const pad = 4;
    const k = Math.min((W - pad * 2) / Math.max(1, maxX - minX), (H - pad * 2) / Math.max(1, maxZ - minZ));
    const ox = (W - (maxX - minX) * k) / 2; const oz = (H - (maxZ - minZ) * k) / 2;
    const step = Math.max(2, Math.floor(pts.length / 2 / 80)) * 2; // ~80 points is plenty at this size
    const coords = [];
    for (let i = 0; i < pts.length; i += step) coords.push(`${(ox + (pts[i] - minX) * k).toFixed(1)},${(oz + (pts[i + 1] - minZ) * k).toFixed(1)}`);
    const svg = `<svg class="sdh-route-thumb" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${coords.join(' ')}${road.closed ? ` ${coords[0]}` : ''}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${coords[0].split(',')[0]}" cy="${coords[0].split(',')[1]}" r="3" fill="currentColor"/></svg>`;
    this.routeThumbs?.set(key, svg);
    return svg;
  }

  modeCardsMarkup() {
    return this.modes.map((mode, i) => `
      <button type="button" class="sdh-mode-card" data-mode="${esc(mode.id)}" style="--i:${i}">
        ${this.routeThumb(mode)}
        <span class="sdh-mode-card-main">
          <span class="sdh-mode-card-label">${esc(mode.label)}</span>
          <span class="sdh-mode-card-tag">${esc(mode.tagline || '')}</span>
        </span>
        <span class="sdh-mode-card-side">
          <span class="sdh-mode-card-medal" data-medal="${esc(mode.id)}"></span>
          <span class="sdh-mode-card-rec" data-rec="${esc(mode.id)}"></span>
          <span class="sdh-mode-card-next" data-next="${esc(mode.id)}"></span>
        </span>
        <span class="sdh-mode-card-go" aria-hidden="true">${ICON.play}</span>
      </button>`).join('');
  }

  /** How many events a map's roads can run (mirrors World.build's routes). */
  eventCount(map) {
    const routes = map?.routes || [];
    if (map?.id === 'apex') {
      const world = {config:map.config,routes:Object.fromEntries(routes.map(id=>[id,true]))};
      return modesForWorld(world).filter(mode => mode.laps > 0).length;
    }
    return MODES.filter((mode) => routes.includes(mode.route)).length;
  }

  menuMarkup() {
    const cards = this.modeCardsMarkup();
    return `
      <aside class="sdh-panel sdh-panel-menu" data-panel="menu" aria-label="Starting Hub">
        ${homeHubMarkup()}
        ${garageHubMarkup(this.uid)}
        ${forzaMapHubMarkup()}
        <section class="sdh-hub-view sdh-events-view" data-hub-view="events" aria-label="Events and daily challenge" hidden>
          <header class="sdh-view-head">
            <h2 class="sdh-view-title">DAILY <em>EVENTS</em> <span class="sdh-slashes" aria-hidden="true"></span></h2>
            <p class="sdh-view-sub">EVENTS, DAILY CHALLENGES &amp; RIVALS</p>
          </header>
          <div class="sdh-events-grid">
            <div class="sdh-events-left">
              <section class="sdh-daily" aria-label="Daily challenge">
                <div class="sdh-daily-info">
                  <div class="sdh-daily-top"><span class="sdh-eyebrow">Aaj ka challenge</span><span class="sdh-streak" title="Daily streak">${ICON.flame}<b class="sdh-num" data-d="streak">0</b></span></div>
                  <div class="sdh-daily-text" data-d="text">Loading today’s challenge…</div>
                  <div class="sdh-daily-meta"><span data-d="mode"></span><span class="sdh-daily-xp" data-d="xp"></span></div>
                  <ol class="sdh-streak-week" data-d="week" aria-label="Seven-day streak: each day in a row pays more"></ol>
                  <ul class="sdh-contracts" data-d="contracts" aria-label="Daily contracts"></ul>
                </div>
                <button type="button" class="sdh-btn sdh-daily-go" data-act="daily">${ICON.play}<span data-d="btn">Start</span></button>
              </section>
              <section class="sdh-rivals" aria-label="Rivals" hidden>
                <div class="sdh-section-label">Pace ghosts</div>
                <p class="sdh-copy">Generated rivals push when close behind. Easier rivals ease off with a big lead. Beat their actual finish time.</p>
                <ul class="sdh-rival-list" data-rivals></ul>
              </section>
              <section class="sdh-quests" aria-label="Map adventures" hidden>
                <div class="sdh-quests-head"><span class="sdh-section-label" data-q="title">Map Adventures</span><em class="sdh-num" data-q="summary"></em></div>
                <ul class="sdh-quest-list" data-quests></ul>
              </section>
              <button type="button" class="sdh-party-entry${MULTIPLAYER_COMING_SOON ? ' is-soon' : ''}" data-act="party">
                <span class="sdh-party-entry-ico">${ICON.party}</span>
                <span class="sdh-party-entry-main"><b>Race with friends${MULTIPLAYER_COMING_SOON ? ' <em class="sdh-soon-badge">SOON</em>' : ''}</b><small data-p="partyLine">${MULTIPLAYER_COMING_SOON ? 'Multiplayer lobbies &amp; party races are coming soon.' : 'Share a 5-letter code. Up to 8 drivers.'}</small></span>
                <span class="sdh-party-entry-code sdh-num" data-p="partyCode" hidden></span>
              </button>
              <div class="sdh-menu-actions">
                <button type="button" class="sdh-btn sdh-btn-tile" data-act="garage">${ICON.car}<span>Garage</span></button>
                <button type="button" class="sdh-btn sdh-btn-tile" data-act="leaderboard">${ICON.trophy}<span>Leaderboard</span></button>
                <button type="button" class="sdh-btn sdh-btn-tile" data-act="achievements">${ICON.medal}<span>Awards</span></button>
                <button type="button" class="sdh-btn sdh-btn-tile" data-act="settings">${ICON.sliders}<span>Settings</span></button>
              </div>
              <details class="sdh-players"${MULTIPLAYER_COMING_SOON ? ' hidden' : ' open'}>
                <summary><i class="sdh-dot"></i><span data-p="playersTitle">Online players</span><span class="sdh-players-count sdh-num" data-p="playersCount"></span></summary>
                <ul class="sdh-players-list"></ul>
              </details>
              ${IS_CRAZY_BUILD && IS_CG_ADS ? '<div class="sdh-banner-slot" id="sd-menu-banner" aria-label="Advertisement"></div>' : ''}
            </div>
            <div class="sdh-events-right">
              <div class="sdh-events-board-head">
                <span class="sdh-eyebrow">Hill trials &amp; drift runs</span>
                <button type="button" class="sdh-subpill" data-act="paper-practice" hidden>${ICON.flag} Practice</button>
                <button type="button" class="sdh-subpill" data-act="hub-tab" data-hub-tab="map">${ICON.map}<span>REGION MAP</span></button>
              </div>
              <div class="sdh-mode-list" role="list" aria-label="Events">${cards}</div>
            </div>
          </div>
        </section>
      </aside>`;
  }

  pauseMarkup() {
    return `
      <aside class="sdh-panel sdh-panel-pause" data-panel="pause" aria-label="Paused">
        <header class="sdh-panel-head">
          <div class="sdh-eyebrow sdh-pause-mode"></div>
          <h2 class="sdh-title sdh-pause-title">Paused</h2>
          <p class="sdh-copy sdh-pause-copy"></p>
        </header>
        <div class="sdh-stack">
          <button type="button" class="sdh-btn sdh-btn-primary" data-act="resume">${ICON.play}<span>Resume</span><kbd>P</kbd></button>
          <button type="button" class="sdh-btn" data-act="restart">${ICON.restart}<span>Restart event</span></button>
          <button type="button" class="sdh-btn" data-act="paper-practice" hidden>${ICON.flag}<span>Corner practice</span></button>
          <button type="button" class="sdh-btn" data-act="respawn">${ICON.respawn}<span>Reset to road</span><kbd>R</kbd></button>
          <button type="button" class="sdh-btn" data-act="cycle-tod" data-tod-pause hidden>${todIcon('day')}<span data-p="pauseTod">Time of day: Day</span><kbd>L</kbd></button>
          <button type="button" class="sdh-btn sdh-touch-only" data-act="pause-steer">${ICON.wheel}<span data-p="pauseSteer">Steering: Arrows</span></button>
          <button type="button" class="sdh-btn" data-act="settings">${ICON.sliders}<span>Settings</span></button>
          <button type="button" class="sdh-btn" data-act="menu">${ICON.home}<span>Main menu</span></button>
        </div>
        <canvas class="sdh-overview sdh-overview-pause" aria-label="Map of the roads"></canvas>
      </aside>
      <div class="sdh-timeout" role="alertdialog" aria-modal="true" aria-labelledby="${this.uid}-to-title" aria-describedby="${this.uid}-to-copy">
        <div class="sdh-to-card">
          <div class="sdh-to-clock" aria-hidden="true">
            <svg viewBox="0 0 64 64"><rect x="27" y="3" width="10" height="6" rx="2"/><path d="M48 14l4-4" class="sdh-to-knob"/><circle cx="32" cy="36" r="23" class="sdh-to-ring-bg"/><circle cx="32" cy="36" r="23" class="sdh-to-ring" pathLength="1"/><path d="M32 36V20" class="sdh-to-hand"/><circle cx="32" cy="36" r="3"/></svg>
          </div>
          <span class="sdh-to-mode" data-to="mode"></span>
          <h2 class="sdh-to-title" id="${this.uid}-to-title">TIME’S UP</h2>
          <div class="sdh-to-progress" aria-hidden="true"><i data-to="bar"></i></div>
          <p class="sdh-to-copy" id="${this.uid}-to-copy" data-to="copy"></p>
          <button type="button" class="sdh-to-extend" data-act="extend-time">
            <span class="sdh-to-play">${ICON.play}</span><span data-to="cost">Continue free</span><b class="sdh-num" data-to="secs">+10 S</b>
          </button>
          <small class="sdh-to-left" data-to="left"></small>
          <div class="sdh-to-row">
            <button type="button" class="sdh-to-alt" data-act="restart">${ICON.restart}<span>RESTART</span></button>
            <button type="button" class="sdh-to-alt" data-act="menu">${ICON.home}<span>MENU</span></button>
          </div>
        </div>
      </div>`;
  }

  settingsMarkup() {
    const name = (n) => `${this.uid}-${n}`;
    const hint = (text) => (text ? `<small class="sdh-field-hint">${text}</small>` : '');
    const seg = (key, label, options, help = '') => `
      <fieldset class="sdh-field">
        <legend>${label}</legend>${hint(help)}
        <div class="sdh-seg" style="--n:${options.length}">
          ${options.map((o) => `<label><input type="radio" name="${name(key)}" value="${esc(o.value)}"><span>${esc(o.label)}</span></label>`).join('')}
        </div>
      </fieldset>`;
    const slider = (key, label, help = '') => `
      <label class="sdh-field sdh-slider">
        <span class="sdh-field-head"><span>${label}</span><output class="sdh-num" data-out="${key}"></output></span>${hint(help)}
        <input type="range" min="0" max="100" step="1" name="${name(key)}">
      </label>`;
    const toggle = (key, label, hint) => `
      <label class="sdh-field sdh-toggle">
        <span><span>${label}</span><small>${hint}</small></span>
        <input type="checkbox" role="switch" name="${name(key)}">
      </label>`;
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const pages = ['Audio', 'Driving', 'Graphics', 'Controls'];
    const fader = (key, label) => `
      <label class="book-fader">
        <span>${label}</span><output data-out="${key}"></output>
        <input type="range" min="0" max="100" name="${name(key)}" aria-label="${label}">
      </label>`;
    return `
      <aside class="sdh-panel sdh-panel-settings service-book" data-panel="settings" aria-label="Settings"
        style="--book-art:url('${new URL('../assets/ui/rally-service-book.webp', import.meta.url).href}')">
        <header class="sdh-panel-head sdh-panel-head-row book-head">
          <button type="button" class="sdh-icon" data-act="settings-back" aria-label="Back">${ICON.back}</button>
          <h2 class="sdh-title">Settings</h2><span>Rally service book</span>
        </header>
        <div class="book-layout">
          <nav class="book-tabs" aria-label="Settings sections">
            ${pages.map((page,i) => `<button type="button" data-act="book-page" data-page="${page}" aria-pressed="${i === 0}" aria-controls="${name(page)}">${page}</button>`).join('')}
          </nav>
          <form class="sdh-form" novalidate>
            <section class="book-page book-audio" id="${name('Audio')}" data-sheet="Audio">
              <h3>Audio</h3>
              <div class="book-radio">
                <div class="book-tape" role="img" aria-label="Midnight Touge cassette"></div>
                <div class="book-faders">${fader('volume','Game sound')}${fader('musicVolume','Music')}</div>
              </div>
              ${toggle('muted', 'Mute audio', 'Both channels · M')}
              <details class="book-mix"><summary>Advanced mix</summary>
                ${slider('engineVolume', 'Engine')}${slider('tyreVolume', 'Tyres')}${slider('ambientVolume', 'Ambience')}
              </details>
            </section>
            <section class="book-page" id="${name('Driving')}" data-sheet="Driving" hidden>
              <h3>Driving</h3>
              <div class="book-instrument">
                <div class="book-dial" aria-hidden="true"><i></i></div>
                <strong data-assist-reading aria-hidden="true"></strong>
              </div>
          ${seg('handling', 'Handling assist', Object.keys(HANDLING_ASSISTS).map((k) => ({ value: k, label: cap(k) })), 'Controls wheelspin and helps the tyres hold your line while turning and braking.')}
          ${seg('transmission', 'Gears', [{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Manual' }], 'Manual: shift with Q and E.')}
          ${toggle('driftAssist', 'Drift assist', 'Helps catch slides. In the Rally Hatch and Tokyo Sedan, tap the handbrake and hold throttle to drift.')}
          ${toggle('abs', 'ABS', 'Stops the wheels locking when you brake hard')}
          ${seg('touchSteer', 'Touch steering', [{ value: 'arrows', label: 'Arrows' }, { value: 'slider', label: 'Slider' }], 'Phones and tablets. Slider steers gradually; arrows are easier.')}
          ${toggle('traffic', 'Road traffic', 'Mussoorie, Alpine Peak, Tokyo and Hollow Creek')}
            </section>
            <section class="book-page" id="${name('Graphics')}" data-sheet="Graphics" hidden>
              <h3>Graphics &amp; display</h3>
          ${toggle('motionBlur', 'Motion blur', 'Blur passing scenery at speed')}
          ${seg('quality', 'Quality', ['Auto', ...Object.keys(QUALITY_PRESETS)].map((k) => ({ value: k, label: k })), 'Auto lowers detail by itself if the game runs slowly.')}
          ${seg('timeOfDay', 'Time of day', TIME_OF_DAY.map((k) => ({ value: k, label: cap(k) })))}
          ${seg('units', 'Units', [{ value: 'kmh', label: 'km/h · m' }, { value: 'mph', label: 'mph · ft' }])}
          <fieldset class="sdh-field">
            <legend>Accent colour</legend>${hint('Buttons, highlights and HUD accents.')}
            <div class="sdh-accents">
              ${Object.entries(UI_ACCENTS).map(([k, c]) => `<label title="${cap(k)}"><input type="radio" name="${name('uiAccent')}" value="${k}"><span style="--c:${c}" aria-label="${cap(k)}"></span></label>`).join('')}
            </div>
          </fieldset>
          ${slider('speedFovStrength', 'Speed FOV', 'Zero stops widening with speed. Boost keeps its own kick.')}
          ${toggle('compactChase', 'Closer chase', 'Less pullback at high speed')}
          ${toggle('launchInertia', 'Launch motion', 'A light pull on the first acceleration')}
          ${toggle('halfBlur', 'Gentle blur', 'Halve edge blur when motion blur is on')}
          ${toggle('cameraShake', 'Camera shake', 'At speed, on shifts and impacts')}
            </section>
            <section class="book-page" id="${name('Controls')}" data-sheet="Controls" hidden>
              <h3>Controls</h3>
          ${toggle('vibration', 'Controller vibration', 'Rumble on road texture, drift, ABS, shifts and impacts')}
          ${slider('vibrationStrength', 'Vibration intensity', 'Strength of controller rumble and trigger feedback')}
        <div class="sdh-legend sdh-legend-settings">
          <div class="sdh-legend-keys">
            <span><kbd>W</kbd><kbd>S</kbd> Throttle / brake</span>
            <span><kbd>A</kbd><kbd>D</kbd> Steer</span>
            <span><kbd>Space</kbd> Handbrake</span>
            <span><kbd>Shift</kbd> Nitro</span>
            <span><kbd>Q</kbd><kbd>E</kbd> Shift gear</span>
            <span><kbd>C</kbd> Camera · <kbd>B</kbd> Look back</span>
            <span><kbd>Left Alt</kbd> Toggle mouse look · Right-drag for a quick look</span>
            <span><kbd>H</kbd> Lights · <kbd>G</kbd> Neon</span>
            <span>Track GT3 · <kbd>Z</kbd><kbd>X</kbd> Indicators · <kbd>V</kbd> Hazards</span>
            <span><kbd>L</kbd> Day · Dusk · Night (supported maps)</span>
            <span><kbd>R</kbd> Respawn · <kbd>M</kbd> Mute</span>
            <span><kbd>P</kbd> Pause</span>
          </div>
          <div class="sdh-legend-touch">Left: steering arrows (or slider) · Right: gas, brake, drift, nitro</div>
          <div class="sdh-legend-pad">Gamepad: RT/LT pedals · A handbrake · B nitro · LB/RB shift</div>
        </div>
            </section>
          </form>
        </div>
        <footer class="sdh-panel-foot">
          <button type="button" class="sdh-btn" data-act="settings-reset"><span>Reset to defaults</span></button>
          <button type="button" class="sdh-btn sdh-btn-primary" data-act="settings-back">${ICON.check}<span>Done</span></button>
        </footer>
      </aside>`;
  }

  // ---------------------------------------------------------------- events

  bind() {
    this.onClick = (event) => {
      const target = event.target.closest('[data-act], [data-mode]');
      if (!target || !this.el.contains(target)) return;
      // Race-HUD buttons must not keep focus, or Space/Enter would re-trigger them instead of driving.
      if (event.detail > 0 && target.closest('.sdh-race')) target.blur();
      if (target.dataset.mode && !target.dataset.act) {
        this.onStart(target.dataset.mode);
        return;
      }
      switch (target.dataset.act) {
        case 'rename': this.startRename(); break;
        case 'daily': this.onStartDaily(); break;
        case 'duel': this.onDuel(target.dataset.rival); break;
        case 'quest-start': this.onStartQuest(target.dataset.quest); break;
        case 'goto-map':
          if (target.dataset.map) this.onSelectMap?.(target.dataset.map);
          else this.setHubTab('map');
          break;
        case 'ghost': this.onToggleGhost(); break;
        case 'race-ghost':
          if (this.ghostAhead) this.onRaceLeaderboardGhost(this.ghostAhead.modeId, this.ghostAhead.playerId);
          else this.onRaceGhost();
          break;
        case 'share-result': this.shareResult(); break;
        case 'finish-name':
          track('name_prompt', { from: 'finish' });
          this.promptName(this.profile?.name || '');
          break;
        case 'finish-drift': this.onStart('drift'); break;
        case 'finish-next': if (this.finishNextMode) this.onStart(this.finishNextMode); break;
        case 'title-start': this.onTitleStart('garage'); break;
        case 'title-maps': this.onTitleStart('map'); break;
        case 'title-events': this.onTitleStart('events'); break;
        case 'title-roam': this.onTitleRoam(); break;
        case 'portrait-ok': this.el.classList.add('is-portrait-ok'); break;
        case 'toggle-start-gate': {
          const next = !this.settings.startGate;
          this.setSettings({ ...this.settings, startGate: next });
          this.onToggleStartGate(next);
          break;
        }
        case 'hub-tab':
          if (this.el.classList.contains('is-rookie') && ROOKIE_HIDDEN_TABS.includes(target.dataset.hubTab)) {
            this.toast('Finish your first race to unlock this', 'info');
            break;
          }
          target.classList.remove('has-new');
          this.setHubTab(target.dataset.hubTab);
          break;
        case 'hub-prev': this.stepHubTab(-1); break;
        case 'hub-next': this.stepHubTab(1); break;
        case 'garage-mode': target.classList.remove('has-new'); this.setGarageMode(target.dataset.gmode); break;
        case 'garage-toggle-custom': this.stepGarageTray(1); break;
        case 'garage-time': this.onGaragePreviewTime(target.dataset.time); break;
        case 'number-save': this.commitNumber(); break;
        case 'number-cancel': this.cancelNumber(); break;
        case 'garage-rev': this.onGarageRev(); break;
        case 'garage-engine': {
          this.setEngineView(!this.inspectEngine);
          break;
        }
        case 'garage-lights': {
          const on = Boolean(this.onGaragePreviewLights());
          this.headlightsOn = on;
          this.syncGarageLightsButton();
          break;
        }
        case 'garage-quick-drive': this.onStart('roam'); break;
        case 'tray-step': this.pageTray(Number(target.dataset.dir)); break;
        case 'region-step': this.stepRegion(Number(target.dataset.dir)); break;
        case 'car-prev': this.stepCar(-1); break;
        case 'car-next': this.stepCar(1); break;
        case 'car-retry': this.onPreviewCar(this.selectedCarId()); break;
        case 'car-select': this.selectCarInGarage(target.dataset.car); break;
        case 'car-buy-early': this.onBuyCarEarly(this.selectedCarId()); break;
        case 'car-test-drive': this.onTestDriveCar(this.selectedCarId()); break;
        case 'tune-compare': {
          if (this.garageTray !== 'upgrades' || target.dataset.slot !== this.selectedUpgradeSlot) break;
          this.tuneZoom = true;
          this.tunePreviewStage = Number(target.dataset.stage) || null;
          this.renderGarageShowcase();
          if (!target.isConnected) this.q(`[data-act="tune-compare"][data-stage="${target.dataset.stage}"]`)?.focus({preventScroll:true});
          break;
        }
        case 'tune-view':
          this.tuneZoom = !this.tuneZoom;
          this.renderGarageShowcase();
          break;
        case 'tune-focus': {
          const slot = target.dataset.slot;
          if (slot && UPGRADE_SLOTS.some((s) => s.id === slot)) {
            this.tunePreviewStage = null;
            this.selectedUpgradeSlot = slot;
            this.tuneZoom = true;
            if (this.garageTray !== 'upgrades') this.setGarageMode('upgrades');
            else this.renderGarageShowcase();
          }
          break;
        }
        case 'buy-upgrade': {
          const slot = target.dataset.slot;
          if (slot !== this.selectedUpgradeSlot) break;
          this.onBuyUpgrade(this.selectedCarId(), slot);
          break;
        }
        case 'double-rewards': this.onDoubleRewards(); break;
        case 'finish-test-drive':
          this.onTestDriveCar(target.dataset.car);
          break;
        case 'lb-window':
          this.lbWindow = target.dataset.window;
          this.syncLeaderboardWindow();
          if (this.lbMode) this.onLeaderboardRequest(this.lbMode);
          break;
        case 'watch-loaner': this.onWatchLoaner?.(target.dataset.key, target.dataset.player); break;
        case 'lb-loaner': this.onLoaner?.(target.dataset.key); break;
        case 'lb-near':
          this.lbNearMe = !this.lbNearMe;
          target.classList.toggle('is-on', this.lbNearMe);
          target.setAttribute('aria-pressed', String(this.lbNearMe));
          this.renderLeaderboard();
          break;
        case 'car-favorite': this.toggleFavorite(this.selectedCarId()); break;
        case 'car-card-fav': this.toggleFavorite(target.dataset.car); break;
        case 'car-sort': this.cycleCarSort(); break;
        case 'car-specs': this.toggleCarSpecs(); break;
        case 'forza-view': this.setForzaView(target.dataset.fview); break;
        case 'forza-select-mode': this.selectForzaMode(target.dataset.fmode); break;
        case 'forza-start': this.onStart(this.forzaModeId || 'sprint'); break;
        case 'forza-step': this.stepForzaMode(Number(target.dataset.dir) || 1); break;
        case 'forza-roam': this.onStart('roam'); break;
        case 'finish-leaderboard': {
          const id = this.finishModeId;
          this.openLeaderboard(id, 'finish');
          this.onOpenLeaderboard(id);
          break;
        }
        case 'leaderboard': {
          const id = this.lbMode || this.rankedModes()[0]?.id;
          this.openLeaderboard(id, 'menu');
          this.onOpenLeaderboard(id);
          break;
        }
        case 'lb-tab': this.openLeaderboard(target.dataset.tab, this.subSource); break;
        case 'lb-ghost': this.onRaceLeaderboardGhost(target.dataset.lbMode, target.dataset.player); break;
        case 'lb-watch': this.onWatchReplay('leaderboard', { modeId: target.dataset.lbMode, playerId: target.dataset.player, name: target.dataset.name }); break;
        case 'watch-replay': this.onWatchReplay('finish', { modeId: this.finishModeId }); break;
        case 'watch-highlight': this.onWatchReplay('finish', { modeId: this.finishModeId, highlight: true }); break;
        case 'replay-export': this.onExport?.(target.dataset.export); break;
        case 'replay-exit': this.onReplayExit(); break;
        case 'replay-clip': this.cycleClipMode(); break;
        case 'achievements': this.openSub('achievements', 'menu'); break;
        case 'award-step': this.pageAwards(Number(target.dataset.dir)); break;
        case 'award-tab': this.renderAwards(target.dataset.tab); break;
        case 'award-toggle': {
          this.showAwardHint(target.getAttribute('aria-pressed') === 'true' ? null : target);
          break;
        }
        case 'garage': this.setHubTab('garage'); break;
        case 'cosmetic':
          this.trayStarts[target.dataset.slot] = Array.from(target.parentElement.children).indexOf(target);
          if (target.getAttribute('aria-disabled') !== 'true') {
            this.selectedLockedPaint = null;
            this.syncTryWrapButton();
            this.onCosmetic(target.dataset.slot, target.dataset.value);
          } else if (target.dataset.slot === 'paint') {
            this.selectLockedPaint(target.dataset.value);
          }
          break;
        case 'wrap-filter': this.setWrapCategory(target.dataset.wrapCat || 'all'); break;
        case 'paint-try-ad': if (this.selectedLockedPaint) this.onTryPaint?.(this.selectedLockedPaint); break;
        case 'garage-ad-credits': this.onGarageAdCredits?.(); break;
        case 'open-checkin': this.openCheckIn(); break;
        case 'checkin-close': this.closeCheckIn(); break;
        case 'checkin-claim': this.claimCheckIn(); break;
        case 'checkin-rescue': this.onCheckInRescue?.(); break;
        case 'extend-time': this.onExtendTime?.(); break;
        case 'party': this.openParty(); break;
        case 'party-create': this.onPartyCreate?.(); break;
        case 'party-leave': this.onPartyLeave?.(); break;
        case 'party-copy': this.onPartyCopyLink?.(); break;
        case 'party-select': this.onPartySelect?.(target.dataset.id); break;
        case 'party-map': this.onPartySelect?.(null, target.dataset.map); break;
        case 'party-ready': this.onPartyReady?.(target.getAttribute('aria-pressed') !== 'true'); break;
        case 'party-start': this.onPartyStart?.(); break;
        case 'party-rematch': this.onPartyRematch?.(); break;
        case 'party-back':
          if (typeof this.onPartyBack === 'function') this.onPartyBack();
          else this.openParty();
          break;
        case 'party-results': if (this.partyResults) this.showPartyResults(this.partyResults, { force: true }); break;
        case 'map-preview': this.previewMap(target.dataset.map); break;
        case 'map-buy': this.onBuyMap?.(this.previewMapId); break;
        case 'map-go': this.onSelectMap?.(this.previewMapId); break;
        case 'sub-back': this.closeSub(); break;
        case 'cg-login': this.onPlatformLogin?.(); break;
        case 'name-skip': this.skipName(); break;
        case 'camera': this.onCamera(); break;
        case 'cycle-tod': this.onCycleTimeOfDay(); break;
        case 'paper-practice': this.onPaperPractice?.(); break;
        case 'pause': this.onPause(); break;
        case 'fullscreen': this.onFullscreen(); break;
        case 'respawn': this.onRespawn(); break;
        case 'resume': this.onResume(); break;
        case 'pause-steer': {
          // Touch players will not find Settings before their first race: flip arrows/slider right here.
          const touchSteer = this.settings.touchSteer === 'slider' ? 'arrows' : 'slider';
          this.setSettings({ ...this.settings, touchSteer });
          this.onSettingsChange({ ...this.settings, touchSteer });
          this.syncPauseSteer();
          break;
        }
        case 'restart': this.onRestart(); break;
        case 'menu': this.onMenu(); break;
        case 'settings': {
          const source = this.screen === 'pause' ? 'pause' : 'menu';
          this.openSettings(source);
          this.onOpenSettings(source);
          break;
        }
        case 'settings-back': this.closeSettingsFromUi(false); break;
        case 'book-page':
          for (const tab of this.el.querySelectorAll('[data-act="book-page"]')) tab.setAttribute('aria-pressed', String(tab === target));
          for (const page of this.form.querySelectorAll('[data-sheet]')) page.hidden = page.dataset.sheet !== target.dataset.page;
          break;
        case 'settings-reset': this.changeSettings({ ...DEFAULT_SETTINGS, map: this.settings.map, paint: this.settings.paint }); break;
        default: break;
      }
    };
    this.el.addEventListener('click', this.onClick);
    // Drive Now's region strip scrolls sideways on shorter windows, but a mouse wheel only scrolls up and down:
    // turn vertical wheel movement over the strip into sideways scrolling.
    this.onStripWheel = (event) => {
      const strip = event.target?.closest?.('.sdh-forza-regions');
      if (!strip || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      if (strip.scrollWidth <= strip.clientWidth + 1 || getComputedStyle(strip).flexDirection !== 'row') return;
      const step = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaMode === 2 ? event.deltaY * strip.clientWidth : event.deltaY;
      const max = strip.scrollWidth - strip.clientWidth;
      if ((step < 0 && strip.scrollLeft <= 0) || (step > 0 && strip.scrollLeft >= max - 1)) return;
      event.preventDefault();
      strip.scrollLeft = Math.max(0, Math.min(max, strip.scrollLeft + step));
    };
    this.el.addEventListener('wheel', this.onStripWheel, { passive: false });

    this.form = this.q('.sdh-form');
    this.onFormInput = (event) => {
      if (event.target.type === 'range') {
        this.renderSliderOutputs();
        if (event.target.name === `${this.uid}-vibrationStrength`) {
          this.onHapticsPreview?.(this.readSettings(), true);
        } else {
          this.onAudioPreview?.(this.readSettings());
        }
      }
    };
    this.form.addEventListener('input', this.onFormInput);
    // Every change applies at once (sliders on release), so there is no Apply step to forget.
    this.form.addEventListener('change', (event) => {
      // Quality radios already show the new choice. Avoid re-reading every slider
      // and rewriting all controls for each tap while the GPU catches up.
      if (event.target.name === `${this.uid}-quality`) {
        this.settings = normalizeSettings({ ...this.settings, quality: event.target.value });
        this.onSettingsChange(this.settings);
        return;
      }
      const next = this.readSettings();
      this.changeSettings(next);
      if (event.target?.name === `${this.uid}-vibration` && event.target.checked) {
        this.onHapticsPreview?.(next, true);
      }
    });
    this.form.addEventListener('submit', (event) => event.preventDefault());

    // CrazyGames builds have no rename field: the driver name is the account's (GarageUi).
    const renameInput = this.q('.sdh-pb-input');
    renameInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); this.endRename(true); }
    });
    renameInput?.addEventListener('blur', () => this.endRename(true));
    this.q('.sdh-dialog-card').addEventListener('submit', (event) => {
      event.preventDefault();
      this.confirmName();
    });
    const partyInput = this.q('.sdh-party-input');
    const partyJoin = this.q('.sdh-party-join');
    if (partyInput && partyJoin) {
      partyInput.addEventListener('input', () => {
        const clean = normalizePartyCode(partyInput.value);
        if (clean !== partyInput.value) partyInput.value = clean;
        partyJoin.disabled = !isPartyCode(clean);
      });
      this.q('.sdh-party-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        const code = normalizePartyCode(partyInput.value);
        if (isPartyCode(code)) this.onPartyJoin?.(code);
        else partyInput.focus();
      });
    }
    const numberInput = this.q('.sdh-number-input');
    numberInput?.addEventListener('input', () => {
      const valid = /^[0-9]{1,2}$/.test(numberInput.value);
      numberInput.setAttribute('aria-invalid', String(!valid));
      this.onPreviewNumber(valid ? numberInput.value : this.garage.selected.number);
      this.q('.sdh-number-note').textContent = valid ? 'Preview · Save to apply' : 'Enter 1–2 digits';
    });
    numberInput?.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); this.commitNumber(); numberInput.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); this.cancelNumber(); numberInput.blur(); }
    });
    // Safari can blur the input with a null relatedTarget before the Save click.
    numberInput?.closest('.sdh-number-field')?.addEventListener('pointerdown', event => {
      if (event.target.closest('button')) event.preventDefault();
    });
    numberInput?.closest('.sdh-number-field')?.addEventListener('focusout', event => {
      if (!event.currentTarget.contains(event.relatedTarget)) this.cancelNumber();
    });
    // Drag to rotate the 3D car: the garage orbits the camera, home spins the car itself.
    const bindDrag = (stage, active, move) => {
      if (!stage) return;
      let dragPointer = null;
      let prevX = 0;
      let prevY = 0;
      stage.addEventListener('pointerdown', (e) => {
        // Buttons on the stage (‹ › car arrows) must get their click; capturing the pointer would steal it.
        if (e.button !== 0 || !active() || e.target.closest?.('button')) return;
        dragPointer = e.pointerId;
        prevX = e.clientX;
        prevY = e.clientY;
        stage.classList.add('is-dragging');
        try { stage.setPointerCapture(e.pointerId); } catch {}
        move(0, 0, true);
      });
      stage.addEventListener('pointermove', (e) => {
        if (e.pointerId !== dragPointer) return;
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        prevX = e.clientX;
        prevY = e.clientY;
        move(dx, dy, true);
      });
      const stopDrag = (e) => {
        if (e.pointerId !== dragPointer) return;
        dragPointer = null;
        stage.classList.remove('is-dragging');
        move(0, 0, false);
      };
      stage.addEventListener('pointerup', stopDrag);
      stage.addEventListener('pointercancel', stopDrag);
      stage.addEventListener('lostpointercapture', stopDrag);
    };
    bindDrag(this.q('[data-garage-stage]'), () => this.isGarageShowcaseActive(), (dx, dy, dragging) => this.onGarageOrbit(dx, dy, dragging));
    bindDrag(this.q('[data-home-stage]'), () => this.isHomeActive(), (dx, _dy, dragging) => this.onHomeSpin(dx, dragging));

    // Capture-phase so the game's Input never sees a pause key or hub shortcut that the overlays consumed.
    this.onKeyDown = (event) => {
      if (this.practiceWindow?.open) return;
      if (this.adBlocking) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (this.loadingActive && this.titleReady && !event.repeat && !this.dialogOpen) {
        if (event.key === 'Enter' && !event.target?.closest?.('button')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.onTitleRoam();
          return;
        }
        if (event.code === 'KeyG') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.onTitleStart('garage');
          return;
        }
        if (event.code === 'Space' && !event.target?.closest?.('button')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.onTitleRoam();
          return;
        }
      }
      const targetTag = event.target?.tagName;
      const typingInField = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT' || event.target?.isContentEditable;
      if (event.code === 'KeyP' && !event.repeat && !typingInField && !this.renaming) {
        if (this.checkinOpen) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.closeCheckIn();
          return;
        }
        if (this.dialogOpen) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.skipName();
          return;
        }
        if (this.sub && this.sub !== 'settings') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.closeSub();
          return;
        }
        if (this.settingsOpen) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.closeSettingsFromUi(false);
          return;
        }
        if (this.screen === 'pause') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.onResume();
          return;
        }
      }
      const inField = event.target?.tagName === 'INPUT' || event.target?.tagName === 'TEXTAREA' || event.target?.isContentEditable;
      if (this.screen === 'menu' && !this.dialogOpen && !this.loadingActive && !this.renaming && !inField && !event.metaKey && !event.ctrlKey) {
        if (!event.repeat && (event.code === 'KeyQ' || event.code === 'KeyE')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.stepHubTab(event.code === 'KeyE' ? 1 : -1);
          return;
        }
        if (!this.sub && this.hubTab === 'home' && !event.repeat && !event.target?.closest?.('button')) {
          const tab = event.key === 'Enter' ? 'map' : event.code === 'KeyG' ? 'garage' : event.code === 'KeyM' ? 'map' : null;
          if (tab) {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.setHubTab(tab);
            return;
          }
        }
        if (!this.sub && this.hubTab === 'map' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.target?.closest?.('.sdh-forza-regions')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.stepForzaMode(event.key === 'ArrowRight' ? 1 : -1);
          return;
        }
        if (this.isGarageShowcaseActive()) {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.stepCar(event.key === 'ArrowRight' ? 1 : -1);
            return;
          }
          if (!event.repeat && event.code === 'KeyC') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.toggleFavorite(this.selectedCarId());
            return;
          }
          if (!event.repeat && event.code === 'KeyX') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.cycleCarSort();
            return;
          }
          if (!event.repeat && event.code === 'KeyV') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.stepGarageTray(1);
            return;
          }
          if (!event.repeat && event.key === 'Backspace') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.toggleCarSpecs();
            return;
          }
          if (!event.repeat && event.key === 'Enter' && !event.target?.closest?.('button')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.setHubTab('map');
            return;
          }
        } else if (!this.sub && this.hubTab === 'map' && !event.repeat && event.key === 'Enter' && !event.target?.closest?.('button')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.previewMapId !== this.mapId) this.onSelectMap?.(this.previewMapId);
          else this.onStart(this.forzaModeId || 'sprint');
          return;
        }
      }
      // PaperRazzi: L cycles Day → Dusk → Night while driving or paused (Input leaves L unbound).
      if (MAPS[this.mapId]?.looks && (this.screen === 'race' || this.screen === 'pause') && !this.sub && !this.settingsOpen && !this.dialogOpen && !inField && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && event.code === 'KeyL') {
        event.preventDefault();
        this.onCycleTimeOfDay();
        return;
      }
      if ((this.screen === 'race' || this.screen === 'pause') && !this.sub && !this.dialogOpen && !inField && !event.repeat && event.key === 'Backspace') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.onRestart();
        return;
      }
      if (this.screen === 'finish' && !this.sub && !this.dialogOpen && !inField && !event.repeat) {
        if (event.code === 'KeyR') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.onRestart();
          return;
        }
        if (event.key === 'Enter' && !event.target?.closest?.('button')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.finishNextMode) this.onStart(this.finishNextMode);
          else this.onRestart();
          return;
        }
      }
      const panel = this.dialogOpen ? this.q('.sdh-dialog') : this.openPanel();
      if (!panel) return;
      if (event.key === 'Tab') this.trapTab(event, panel);
      else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && event.target.matches?.('[role="tab"]')) {
        const tabs = [...event.target.parentElement.querySelectorAll('[role="tab"]')];
        const next = tabs[(tabs.indexOf(event.target) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        event.preventDefault();
        event.stopImmediatePropagation();
        this.openLeaderboard(next.dataset.tab, this.subSource);
        this.q(`[role="tab"][data-tab="${CSS.escape(next.dataset.tab)}"]`)?.focus();
      }
      else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && event.target.matches?.('.sdh-forza-region')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.stepRegion(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1, event.target);
      }
      else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target.matches?.('.sdh-mode-card, .sdh-stack .sdh-btn')) {
        const list = [...event.target.parentElement.querySelectorAll('button')];
        const i = list.indexOf(event.target);
        const next = list[(i + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
        event.preventDefault();
        event.stopImmediatePropagation();
        next?.focus();
      }
    };
    window.addEventListener('keydown', this.onKeyDown, true);

    this.onFullscreenChange = () => this.el.classList.toggle('is-fullscreen', Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    this.onFullscreenChange();

    this.onTouchMode = (event) => this.el.classList.toggle('sdh--touch', Boolean(event.detail?.active));
    this.touchRoot.addEventListener('touchmodechange', this.onTouchMode);

    this.overviewObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        this.syncHubOffset();
        this.drawOverviews();
      }) : null;
    this.el.querySelectorAll('.sdh-overview').forEach((c) => this.overviewObserver?.observe(c));
    const hubTop = this.q('.sdh-hub-top');
    if (hubTop) this.overviewObserver?.observe(hubTop);

    this.awardsObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.pageAwards());
    this.awardsObserver?.observe(this.q('.sdh-awards'));
    this.trayObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.pageTray());
    this.el.querySelectorAll('[data-slot-grid]').forEach(grid => this.trayObserver?.observe(grid));
    // Measure the clear area only on layout changes, never in the render loop.
    const stage = this.q('[data-garage-stage]');
    const lights = stage.querySelector('.sdh-garage-lighting');
    const hint = stage.querySelector('.sdh-stage-hint');
    this.stageObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const box = stage.getBoundingClientRect();
      if (!box.height || this.inspectEngine) return;
      const view = this.el.getBoundingClientRect();
      const left = stage.querySelector('.is-prev').getBoundingClientRect().right;
      const right = stage.querySelector('.is-next').getBoundingClientRect().left;
      const top = Math.max(box.top, lights.getBoundingClientRect().bottom);
      const bottom = hint.getBoundingClientRect().top || box.bottom;
      if (right <= left || bottom <= top || !view.height) return;
      // Coordinates relative to the canvas centre, in units of viewport height.
      this.garageFrame = {
        x: ((right + left) / 2 - view.left - view.width / 2) / view.height,
        y: ((bottom + top) / 2 - view.top - view.height / 2) / view.height,
        width: (right - left) / view.height, height: (bottom - top) / view.height,
      };
    });
    for (const el of [stage, lights, hint, this.el]) this.stageObserver?.observe(el);
    this.onWindowResize = () => {
      this.pageTray();
      this.syncHubOffset();
      if (this.screen === 'menu' && this.hubTab === 'map') revealInStrip(this.q('.sdh-forza-region.is-current'));
      this.drawOverviews();
    };
    window.addEventListener('resize', this.onWindowResize);
    window.visualViewport?.addEventListener('resize', this.onWindowResize);
  }

  syncHubOffset() {
    const hubTop = this.q('.sdh-hub-top');
    if (!hubTop || !this.el) return;
    const h = hubTop.offsetHeight;
    if (h > 0) this.el.style.setProperty('--hub-top-h', `${h}px`);
  }

  trapTab(event, panel) {
    const focusables = [...panel.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((n) => !n.disabled && n.offsetParent !== null && !(n.type === 'radio' && !n.checked));
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!panel.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // ---------------------------------------------------------------- screens

  openPanel() {
    if (this.sub) return this.q(`[data-panel="${this.sub}"]`);
    if (this.screen === 'menu' || this.screen === 'pause' || this.screen === 'finish' || this.screen === 'party-results') return this.q(`[data-panel="${this.screen}"]`);
    return null;
  }

  applyScreen(focus = true) {
    const prev = this.currentPanel;
    const activeTab = this.sub && this.screen === 'menu' ? this.sub : this.hubTab;
    this.el.dataset.screen = this.screen;
    if (this.screen !== 'pause') this.timeoutOpen = false;
    this.el.classList.toggle('is-timeout', Boolean(this.timeoutOpen));
    if (this.screen !== 'race') this.showHowTo(false); // only while driving
    this.el.dataset.hubTab = activeTab;
    this.el.classList.toggle('is-settings', Boolean(this.sub));
    this.el.classList.toggle('is-3d-stage', this.stageMode === '3d');
    const hubTop = this.q('.sdh-hub-top');
    const hubOpen = this.screen === 'menu';
    if (hubTop) {
      hubTop.toggleAttribute('inert', !hubOpen || this.dialogOpen || this.checkinOpen || this.loadingActive || this.adBlocking);
      hubTop.setAttribute('aria-hidden', String(!hubOpen));
      if (hubOpen) this.syncHubOffset();
    }
    this.renderHubChrome(activeTab);
    this.renderHubViews();

    const panel = this.openPanel();
    this.el.querySelectorAll('.sdh-panel').forEach((p) => {
      const open = p === panel;
      p.classList.toggle('is-open', open);
      p.classList.toggle('is-hub-docked', open && this.screen === 'menu' && p !== this.q('[data-panel="menu"]'));
      p.toggleAttribute('inert', !open || this.adBlocking);
      p.setAttribute('aria-hidden', String(!open));
    });
    const racing = this.screen === 'race' || this.screen === 'pause';
    this.raceEl.toggleAttribute('inert', this.screen !== 'race' || this.adBlocking);
    this.el.classList.toggle('is-racing', racing);
    this.currentPanel = panel;
    // Sync banners only after panel `.is-open` and hub views update so the container is visible in DOM.
    this.syncBanner();
    // The flyover only runs while the Forza map drone preview is visible.
    if (this.screen === 'menu' && !this.sub && this.hubTab === 'map' && (this.forzaView === 'drone' || this.previewMapId !== this.mapId)) {
      this.playMapClip();
    } else {
      this.pauseMapClip();
    }
    if (this.adBlocking) {
      if (this.el.contains(document.activeElement)) document.activeElement.blur();
      return;
    }
    if (this.dialogOpen || this.checkinOpen) {
      // Modal overlays keep background panels inert.
      this.el.querySelectorAll('.sdh-panel').forEach((p) => p.setAttribute('inert', ''));
      return;
    }
    if (!panel) {
      // Leaving the overlays: drop focus so Space / Enter go to the car, not a hidden button.
      if (this.el.contains(document.activeElement)) document.activeElement.blur();
    } else if (focus && panel !== prev) {
      // First match in priority order (querySelector with a list would return document order).
      const target = ['[aria-selected="true"]', '.sdh-btn-primary:not([hidden])', '.sdh-car-card.is-selected', '.sdh-mode-card', '.sdh-cos:not(.is-locked)', 'input:not([type="hidden"]):not(:disabled)', 'button:not([hidden])']
        .reduce((found, sel) => found || panel.querySelector(sel), null);
      const active = document.activeElement;
      if (target && (!active || active === document.body || this.el.contains(active))) {
        target.focus({ preventScroll: true });
      }
    }
    if (panel && panel.querySelector('.sdh-overview')) this.drawOverviews();
  }

  setStageMode(mode) {
    this.stageMode = mode === '3d' ? '3d' : 'image';
    this.el?.classList.toggle('is-3d-stage', this.stageMode === '3d');
  }

  /** An opaque screen covers the 3D view (Drive Now's region picture): Game.js skips drawing the world. */
  coversWorld() {
    return this.screen === 'menu' && !this.sub && this.hubTab === 'map' && !this.loadingActive;
  }

  /** Home is showing: Game.js frames the car on the right and turns it in place. */
  isHomeActive() {
    return this.screen === 'menu' && !this.sub && this.hubTab === 'home' && !this.loadingActive;
  }

  isGarageShowcaseActive() {
    return this.screen === 'menu' && !this.sub && this.hubTab === 'garage' && !this.loadingActive;
  }

  setHubTab(tab) {
    const id = HUB_TABS.some((t) => t.id === tab) ? tab : 'home';
    const from = this.sub && this.screen === 'menu' ? this.sub : this.hubTab;
    if (id !== 'garage' && this.inspectEngine) this.setEngineView(false);
    if (id !== 'garage' && id !== 'settings') this.tunePreviewStage = null;
    if (from !== id || id === 'home') this.playTabTransition(id, from);
    // The gear opens over the garage. Keep even a locked test-drive preview
    // in place when adjusting its lighting or the graphics preset.
    if (id === 'settings' && from === 'garage') {
      this.openSettings('menu');
      this.onOpenSettings('menu');
      return;
    }
    if (id !== 'garage' && this.garage) {
      this.previewCarId = this.garage.trialCar || this.garage.selected?.car || 'hatch';
    }
    if (['party', 'leaderboard', 'achievements', 'settings'].includes(id)) {
      this.screen = 'menu';
      this.onHubTabChange(id);
      if (id === 'party') { this.openParty(); return; }
      if (id === 'leaderboard') {
        const modeId = this.lbMode || this.rankedModes()[0]?.id;
        this.openLeaderboard(modeId, 'menu');
        this.onOpenLeaderboard(modeId);
        return;
      }
      if (id === 'achievements') { this.openSub('achievements', 'menu'); return; }
      this.openSettings('menu');
      this.onOpenSettings('menu');
      return;
    }
    this.screen = 'menu';
    this.sub = null;
    this.hubTab = id;
    this.lastMainTab = id;
    this.applyScreen(false);
    if (id === 'map') {
      this.renderForzaMap();
      this.drawOverviews();
    } else if (id === 'garage') {
      if (!this.garageTray) this.setGarageMode('paint');
      else this.renderGarageShowcase();
    } else if (id === 'home') {
      this.renderHome();
    }
    this.onHubTabChange(id);
  }

  /**
   * Tab switch: a slanted marigold wipe crosses the screen and the new screen slides in from the side you
   * are heading (later tabs from the right, earlier ones from the left). Event-time only: restarting the CSS
   * animations needs one forced reflow per switch, never per frame. Reduced motion skips it.
   */
  playTabTransition(to, from) {
    if (!this.el || this.reducedMotion?.matches) return;
    const order = (id) => HUB_TABS.findIndex((t) => t.id === id);
    this.el.dataset.tabDir = from && order(to) < order(from) ? 'back' : 'fwd';
    const targets = [
      from && from !== to ? this.q('.sdh-wipe') : null,
      this.q(`[data-hub-view="${to}"]`) || this.q(`[data-panel="${to}"]`),
    ].filter(Boolean);
    for (const el of targets) el.classList.remove('is-enter');
    void this.el.offsetWidth;
    for (const el of targets) {
      el.classList.add('is-enter');
      clearTimeout(el._animTimer);
      el._animTimer = setTimeout(() => el.classList.remove('is-enter'), 1100);
    }
  }

  /** Restart a one-shot animation class on `el` (car swap, tray switch, region change). */
  replayAnim(el, cls = 'is-swap') {
    if (!el || this.reducedMotion?.matches) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    // One-shot: drop the class afterwards so later re-renders (hovering a part) do not replay it.
    clearTimeout(el._animTimer);
    el._animTimer = setTimeout(() => el.classList.remove(cls), 900);
  }

  stepHubTab(delta) {
    const current = this.sub && this.screen === 'menu' ? this.sub : this.hubTab;
    const tabs = this.visibleHubTabs();
    const idx = Math.max(0, tabs.findIndex((t) => t.id === current));
    const next = tabs[(idx + delta + tabs.length) % tabs.length];
    if (next) this.setHubTab(next.id);
  }

  renderHubChrome(activeTab) {
    const tabMeta = HUB_TABS.find((t) => t.id === activeTab) || HUB_TABS[0];
    const crumb = this.q('[data-hub="crumb"]');
    const heading = this.q('[data-hub="heading"]');
    if (crumb) crumb.textContent = tabMeta.crumb;
    if (heading) {
      heading.textContent = activeTab === 'garage'
        ? (this.garageMode === 'upgrades' ? 'GARAGE // TUNING' : 'GARAGE - SKINS & CUSTOMIZE')
        : tabMeta.heading;
    }
    for (const btn of this.el.querySelectorAll('.sdh-hub-tab')) {
      const on = btn.dataset.hubTab === activeTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
      if (on && this.screen === 'menu') btn.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
    }
  }

  renderHubViews() {
    for (const view of this.el.querySelectorAll('[data-hub-view]')) {
      view.hidden = view.dataset.hubView !== this.hubTab;
    }
  }

  /** Block all HUD interaction and reveal the loading-ad veil while midgame or rewarded ads run. */
  setAdBlocking(on) {
    const flag = Boolean(on);
    if (this.adBlocking === flag) return;
    this.adBlocking = flag;
    this.el.classList.toggle('is-ad-blocking', flag);
    const veil = this.q('.sdh-ad-veil');
    if (veil) veil.hidden = !flag;
    this.q('.sdh-loading')?.toggleAttribute?.('inert', flag);
    this.applyScreen(false);
    this.syncBanner();
  }

  /** Hide the finish test-drive CTA only after the rewarded ad actually granted the trial. */
  applyTestDrive(carId) {
    const btn = this.q('[data-act="finish-test-drive"]');
    if (btn && (!carId || btn.dataset.car === carId)) btn.hidden = true;
  }

  /** Which CrazyGames banner container should currently be active, or null when banners must stay hidden. */
  activeBannerId() {
    if (!IS_CRAZY_BUILD || !IS_CG_ADS || this.adBlocking || this.loadingActive || this.dialogOpen || this.checkinOpen) return null;
    if (this.screen === 'menu') {
      if (this.sub === 'leaderboard') return 'sd-banner-leaderboard';
      if (this.sub === 'achievements') return 'sd-banner-awards';
      if (!this.sub && this.hubTab === 'events') return 'sd-menu-banner';
      // No banner on Drive Now (map/stage select): players pass through it in seconds, before a banner can render.
    }
    return null;
  }

  /** The CrazyGames banner sits in menus players stay on (Events, Leaderboard, Awards): never on Drive Now, Garage, driving, finish, or ads. */
  syncBanner() {
    const nextId = this.activeBannerId();
    if (nextId === this.bannerId) return;
    const prevId = this.bannerId;
    this.bannerId = nextId;
    this.bannerVisible = Boolean(nextId);
    this.onBannerVisible(nextId, prevId);
  }

  showMenu() {
    this.finishFresh = false;
    this.screen = 'menu';
    this.sub = null;
    if (!['home', 'garage', 'map', 'events'].includes(this.hubTab)) this.hubTab = this.lastMainTab || 'home';
    // Coming back from a run, the picker shows the map you are actually driving.
    if (this.previewMapId !== this.mapId || this.mapStageStale) {
      this.previewMapId = this.mapId;
      this.mapStageStale = false;
      this.renderMapStage();
    }
    if (this.mapId === 'lunar' || this.mapId === 'paper') {
      const stage = nextUnfinishedTrack(this.modes, this.records);
      if (stage) this.selectForzaMode(stage.id);
    }
    this.applyScreen();
    this.maybeAutoOpenCheckIn();
  }

  /** Daily, contracts and the next rival: counted on the Events tab and title screen, listed on Map & Drive. */
  renderChallenges() {
    const d = this.daily;
    const contracts = (d?.contracts || []).filter((c) => !c.done);
    const rival = this.rivals.find((r) => r.state === 'open');
    const count = (d && !d.done ? 1 : 0) + contracts.length + (rival ? 1 : 0);
    const badge = this.q('[data-tab-count="events"]');
    if (badge) {
      badge.hidden = count === 0;
      badge.textContent = String(count);
    }
    const chip = this.q('[data-title="goals"]');
    if (chip) {
      chip.hidden = count === 0;
      const streak = d?.streak > 0 ? `Day ${d.done ? d.streak : d.streak + 1} streak · ` : '';
      chip.textContent = `${streak}${count} challenge${count === 1 ? '' : 's'}`;
    }
    const goals = this.q('[data-forza="goals"]');
    if (!goals) return;
    const rows = [];
    if (d && !d.done) rows.push(`<button type="button" class="sdh-goal" data-act="daily">${ICON.flame}<span><small>Daily</small><b>${esc(d.text)}</b></span><em class="sdh-num">+${formatInt(d.xp)} XP</em></button>`);
    if (rival) rows.push(`<button type="button" class="sdh-goal is-rival" data-act="duel" data-rival="${esc(rival.id)}">${ICON.play}<span><small>${esc(rival.tierLabel)} pace ghost</small><b>${esc(rival.name)} · ${esc(rival.modeLabel)}</b></span><em class="sdh-num">+${formatInt(rival.credits)} CR</em></button>`);
    if (contracts.length) rows.push(`<button type="button" class="sdh-goal" data-act="hub-tab" data-hub-tab="events">${ICON.check}<span><small>Contracts</small><b>${contracts.map((c) => `${esc(c.text)} ${formatContract(c.progress)}/${formatContract(c.goal)}`).join(' · ')}</b></span></button>`);
    goals.innerHTML = rows.length ? `<span class="sdh-section-label">Challenges</span>${rows.join('')}` : '';
    goals.dataset.empty = rows.length ? '' : '1';
    goals.hidden = !rows.length || this.previewMapId !== this.mapId;
  }

  /** The controls card on a new player's first drives (Game decides when). */
  /** Replay screen: everything off but a slim bar (whose run, clock, Back); remembers what to return to. */
  showReplay({ label = '', duration = 0 } = {}) {
    this.replayReturn = { screen: this.screen, sub: this.sub };
    this.q('[data-rp="name"]').textContent = label;
    this.setReplayClock(0, duration);
    this.q('.sdh-replay').hidden = false;
    this.screen = 'replay';
    this.sub = null;
    this.applyScreen();
  }

  setExport(status, audible = false) {
    const sound = audible ? 'Engine audio' : 'Silent';
    const idle = ['wide', 'vertical'];
    const buttons = { idle, failed: idle, recording: ['stop', 'cancel'], saving: ['cancel'], ready: ['save', ...idle] };
    for (const btn of this.el.querySelectorAll('[data-export]')) btn.hidden = !buttons[status]?.includes(btn.dataset.export);
    this.q('[data-rp="export"]').textContent = {
      idle: 'Record up to 12 s', recording: 'Recording · ' + sound, saving: 'Encoding…',
      ready: 'Local video · ' + sound, failed: 'Recording failed · Retry', unsupported: 'Manual framing only',
    }[status];
  }

  setReplayClock(time, duration) {
    const el = this.q('[data-rp="clock"]');
    if (el) el.textContent = `${formatTime(time)} / ${formatTime(duration)}`;
  }

  /**
   * Replay clip mode for screen-recorded shorts: normal -> no interface at all -> no interface plus a 9:16 frame.
   * Any tap or key (P still leaves the replay) brings the bar back.
   */
  cycleClipMode() {
    const next = { '': 'clean', clean: 'vertical' }[this.el.dataset.clip || ''] || '';
    this.setClipMode(next);
  }

  setClipMode(mode) {
    if (mode) this.el.dataset.clip = mode;
    else delete this.el.dataset.clip;
    globalThis.removeEventListener?.('pointerdown', this.onClipWake, true);
    globalThis.removeEventListener?.('keydown', this.onClipWake, true);
    if (!mode) return;
    this.onClipWake ??= (event) => {
      if (event.code === 'KeyP') return; // P keeps doing what it does: leave the replay
      this.setClipMode('');
    };
    // Armed after this click finishes, so the tap that turned it on does not turn it off.
    setTimeout(() => {
      if (!this.el.dataset.clip) return;
      globalThis.addEventListener?.('pointerdown', this.onClipWake, true);
      globalThis.addEventListener?.('keydown', this.onClipWake, true);
    }, 0);
  }

  endReplay() {
    this.setClipMode('');
    this.q('.sdh-replay').hidden = true;
    const back = this.replayReturn || { screen: 'finish', sub: null };
    this.replayReturn = null;
    this.screen = back.screen;
    this.sub = back.sub;
    this.applyScreen();
  }

  syncPauseSteer() {
    const label = this.q('[data-p="pauseSteer"]');
    const mode = this.settings?.touchSteer === 'slider' ? 'Slider' : 'Arrows';
    if (label) label.textContent = `Steering: ${mode}`;
    // Touch hints name the steering control the player actually has.
    this.el?.querySelectorAll?.('[data-p="steerHint"]').forEach((el) => { el.textContent = mode === 'Slider' ? 'The slider' : 'Arrows'; });
  }

  drivingCue(text) {
    if (text === this.coachText) return;
    this.coachText = text;
    this.q('.sdh-driving-cue').textContent = text;
    this.raceEl.classList.toggle('is-coaching', Boolean(text));
  }

  // Keep the original lesson on screen while the short, timed turn cue changes.
  setCoachControls(pad, right = this.coachRight) {
    if (pad === this.coachPad && right === this.coachRight) return;
    this.coachPad = pad;
    this.coachRight = right;
    const coach = this.q('.sdh-coach');
    coach.classList.toggle('is-pad', pad);
    coach.classList.toggle('is-right', Boolean(right));
    const labels = pad
      ? { W: 'RT', A: right ? 'LS →' : 'LS ←', SPACE: 'A / ×', SHIFT: 'B / ○', Space: 'A / Cross', Shift: 'B / Circle' }
      : { A: right ? 'D' : 'A' };
    coach.querySelectorAll('.cc-k, .sdh-coach-keys kbd').forEach(key => {
      key.dataset.original ??= key.textContent;
      key.textContent = labels[key.dataset.original] || key.dataset.original;
    });
    coach.querySelectorAll('.cc-steer .cc-t').forEach(key => {
      key.textContent = right ? '▶' : '◀';
    });
  }

  showHowTo(on) {
    this.coachText = '';
    this.raceEl?.classList?.remove('is-coaching');
    this.howToOn = Boolean(on);
    this.q('.sdh-howto')?.classList.toggle('is-on', this.howToOn);
    this.syncCoachScenes();
  }

  /**
   * Only the Drift School scene on screen animates: the others, and all of them while the card is hidden,
   * are paused so their SVG animations cost nothing during a run. Reduced motion holds the first frame.
   */
  syncCoachScenes() {
    const cur = this.q('.sdh-coach')?.dataset.cur;
    this.el.querySelectorAll('.sdh-coach-scene').forEach((box) => {
      const svg = box.querySelector('svg');
      if (!svg?.pauseAnimations) return;
      if (this.howToOn && box.dataset.scene === cur && !this.reducedMotion?.matches) svg.unpauseAnimations();
      else svg.pauseAnimations();
    });
  }

  /** Drift school's nitro step: cars without the N2O kit are told where to fit one instead of which key fires it. */
  setCoachKit(hasKit) {
    const coach = this.q('.sdh-coach');
    if (coach && coach.classList.contains('no-kit') === Boolean(hasKit)) coach.classList.toggle('no-kit', !hasKit);
  }

  /** Drift school: steps before `index` are ticked, `index` is current; past the last step shows the wrap-up. */
  setCoachStep(index) {
    const coach = this.q('.sdh-coach');
    if (!coach) return;
    const total = LESSON_STEPS.length;
    coach.querySelectorAll('[data-step]').forEach((li) => {
      const i = Number(li.dataset.step);
      li.classList.toggle('is-done', i < index);
      li.classList.toggle('is-current', i === index);
    });
    coach.classList.toggle('is-complete', index >= total);
    coach.dataset.cur = String(Math.min(index, total));
    this.syncCoachScenes();
    coach.querySelectorAll('[data-pip]').forEach((pip) => pip.classList.toggle('is-done', Number(pip.dataset.pip) < index));
    this.q('.sdh-coach-count').textContent = index >= total ? 'DONE' : `${index + 1} / ${total}`;
  }

  /** The title screen's main button: label and hint come from Game.titleIntent(). */
  setTitleIntent(intent = {}) {
    const { id, label, hint } = intent;
    this.homeIntent = { ...intent };
    this.renderHome();
    const span = this.q('.sdh-title-roam span');
    if (span && label) span.textContent = label;
    const hintEl = this.q('[data-title="readyHint"]');
    if (hintEl && hint) hintEl.textContent = hint;
    // The hint is normally hidden (less text); a first race or a friend's challenge needs it said.
    hintEl?.classList.toggle('is-intent', ['first', 'challenge', 'daily', 'next'].includes(id));
  }

  showRace() {
    if (this.loadingActive) this.hideLoading();
    this.finishFresh = false;
    this.screen = 'race';
    this.sub = null;
    if (this.renaming) this.endRename(false);
    this.applyScreen();
  }

  practicePicker({ heading, detail, actions }) {
    this.practiceWindow?.remove();
    const panel = document.createElement('dialog');
    panel.className = 'sdh-practice';
    panel.setAttribute('aria-label', heading);
    panel.innerHTML = `<strong>PAPERRAZZI · UNRANKED</strong><h2>${esc(heading)}</h2><p>${esc(detail)}</p><div></div>`;
    for (const [label, action] of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sdh-btn';
      button.textContent = label;
      button.onclick = () => { panel.close(); action(); };
      panel.lastElementChild.append(button);
    }
    panel.onclose = () => { panel.remove(); if (this.practiceWindow === panel) this.practiceWindow = null; };
    this.practiceWindow = panel;
    this.el.append(panel);
    panel.showModal();
  }

  showPause(copyText = '', liveRace = false) {
    this.syncPauseSteer();
    this.screen = 'pause';
    this.sub = null;
    this.timeoutOpen = false;
    const title = this.q('.sdh-pause-title');
    if (title) title.textContent = liveRace ? 'Race in progress' : 'Paused';
    const calm = this.mapId === 'lunar' ? 'Mission on hold. Earth is still in sight.' : this.mapId === 'tokyo' ? 'The city stays lit. Your line is waiting.' : this.mapId === 'paper' ? 'Take a breath. The pages will wait.' : this.mapId === 'pixel' ? 'Take a breath. Your save point will wait.' : this.mapId === 'clay' ? 'Even the windmill takes a breather.' : 'Take a breath. The mountain will wait.';
    this.q('.sdh-pause-copy').textContent = liveRace
      ? 'Your car is on hold. The race clock keeps running. Leaving counts as a DNF.'
      : copyText || calm;
    this.q('.sdh-pause-mode').textContent = this.v.modeLabel.raw || '';
    this.applyScreen();
  }

  /**
   * Solo race hit its time cutoff: a centred TIME'S UP popup over the frozen race. The main button plays a
   * rewarded ad for extra seconds (Game.extendRunTime); restart and menu sit under it.
   * @param {{extraSeconds?:number, canExtend?:boolean, used?:number, maxUses?:number, progress?:number}} info
   */
  showTimeoutPause({ extraSeconds = 10, access = 'free', canExtend = true, used = 0, maxUses = 1, progress = null } = {}) {
    this.syncPauseSteer();
    this.screen = 'pause';
    this.sub = null;
    this.timeoutOpen = true;
    const box = this.q('.sdh-timeout');
    const set = (key, text) => { const el = box?.querySelector(`[data-to="${key}"]`); if (el) el.textContent = text; };
    const raw = Number.isFinite(progress) ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : null;
    const pct = raw >= 1 ? raw : null; // "0% of the way" says nothing
    set('mode', this.v.modeLabel.raw || '');
    canExtend = canExtend && access !== 'unavailable';
    set('cost', access === 'ad' ? 'Watch Ad' : 'Continue free');
    set('secs', `+${extraSeconds} S`);
    set('left', canExtend ? `${Math.max(0, maxUses - used)} of ${maxUses} left this run` : '');
    set('copy', canExtend
      ? `${pct != null ? `You were ${pct}% of the way. ` : ''}${access === 'ad' ? 'Watch a short ad' : 'Continue free'} for ${extraSeconds}s. Extended runs cannot set records.`
      : `${pct != null ? `${pct}% of the way. ` : ''}Restart for a clean run at the record.`);
    const bar = box?.querySelector('[data-to="bar"]');
    if (bar) bar.style.transform = `scaleX(${pct != null ? pct / 100 : 0})`;
    const extendBtn = box?.querySelector('[data-act="extend-time"]');
    if (extendBtn) extendBtn.hidden = !canExtend;
    box?.classList.toggle('is-final', !canExtend);
    this.applyScreen();
    (canExtend ? extendBtn : box?.querySelector('[data-act="restart"]'))?.focus({ preventScroll: true });
  }

  /**
   * @param {{modeId:string, modeLabel?:string, time?:number, bestTime?:number, isRecord?:boolean, score?:number,
   *          bestScore?:number, topSpeedKmh?:number, respawns?:number, laps?:number[]}} result
   */
  showFinish(result = {}, rewards = null, options = {}) {
    const inParty = Boolean(options?.inParty);
    const practiceButton = this.q('.sdh-fin-more [data-act="paper-practice"]');
    if (practiceButton) practiceButton.hidden = this.mapId !== 'paper' || inParty || Boolean(rewards?.weekly);
    const mode = this.modes.find((m) => m.id === result.modeId);
    const kind = recordKind(mode || { id: result.modeId });
    const label = result.modeLabel || mode?.label || 'Event';
    const mph = this.settings.units === 'mph';
    const top = Number.isFinite(result.topSpeedKmh) ? speedValue(result.topSpeedKmh, this.settings.units) : null;
    const laps = Array.isArray(result.laps) ? result.laps.filter(Number.isFinite) : [];
    const bestLap = laps.length ? Math.min(...laps) : null;
    // Hero number, then a personal-best row (best + how far this run was from it) like a race result card.
    let hero;
    let compare = '';
    if (kind === 'score') {
      hero = `<div class="sdh-hero sdh-num">${formatInt(result.score)}<small>pts</small></div>`;
      if (Number.isFinite(result.bestScore)) {
        const d = Number(result.score) - result.bestScore;
        compare = `<div class="sdh-fin-pb"><span>PERSONAL BEST</span><b class="sdh-num">${formatInt(result.bestScore)}</b>${d ? `<em class="sdh-num ${d >= 0 ? 'is-good' : 'is-warn'}">${d > 0 ? '▲ +' : '▼ '}${formatInt(d)}</em>` : ''}</div>`;
      }
    } else {
      hero = `<div class="sdh-hero sdh-num">${formatTime(result.time)}</div>`;
      if (Number.isFinite(result.bestTime) && Number.isFinite(result.time)) {
        const d = result.time - result.bestTime;
        compare = `<div class="sdh-fin-pb"><span>PERSONAL BEST</span><b class="sdh-num">${formatTime(result.bestTime)}</b>${result.isRecord || !d ? '' : `<em class="sdh-num ${d <= 0 ? 'is-good' : 'is-warn'}">${d <= 0 ? '▼' : '▲'} ${formatDelta(d)}</em>`}</div>`;
      }
    }
    // How far to the next medal for this run: the reason to press Race again.
    const targets = kind === 'none' ? null : medalTargets(trackKey(this.mapId, result.modeId));
    const value = kind === 'score' ? Number(result.score) : Number(result.time);
    const best = kind === 'score' ? result.bestScore : result.bestTime;
    const chase = Number.isFinite(best) ? (kind === 'score' ? Math.max(value, best) : Math.min(value, best)) : value;
    const nextTier = targets && Number.isFinite(value)
      ? MEDAL_TIERS.find((tier) => Number.isFinite(targets[tier]) && (kind === 'score' ? chase < targets[tier] : chase > targets[tier]))
      : null;
    if (rewards?.weekly) {
      const { rank, value, error } = rewards.weekly;
      hero = error ? '<div class="sdh-hero">Unranked</div>' : `<div class="sdh-hero sdh-num">${kind === 'score' ? formatInt(value) + ' pts' : formatTime(value)}</div>`;
      compare = `<div class="sdh-fin-gap" data-loaner-result>Weekly loaner · ${esc(error || (rewards.weekly.pending ? 'Checking replay…' : rank ? 'Local best #' + rank : 'Outside local top 50'))}</div>`;
    } else if (result.timeExtended || rewards?.trialEnded) {
      compare += '<div class="sdh-fin-gap">' + (result.timeExtended ? 'Retry without extra time for a ranked best' : 'Trial over · Retry with your equipped car') + '</div>';
    } else if (nextTier) {
      const gap = kind === 'score' ? `${formatInt(targets[nextTier] - value)} pts` : `${(value - targets[nextTier]).toFixed(2)} s`;
      compare += `<div class="sdh-fin-gap"><b class="sdh-num">${esc(gap)}</b> to ${esc(MEDAL_LABELS[nextTier] || nextTier)} · ${kind === 'score' ? 'Link another slide' : (result.respawns ? 'Retry without a reset' : 'Carry speed through the exit')}</div>`;
    } else if (kind !== 'none' && rewards?.canRaceBest) {
      compare += '<div class="sdh-fin-gap">All medals earned · Race your best</div>';
    }
    const xpGain = Number(rewards?.xpGained) || 0;
    const crGain = Number(rewards?.creditsGained) || 0;
    // Run stats live in the collapsible details; the essentials are the time, the medal, XP and credits.
    const rows = [
      kind !== 'score' && Number.isFinite(result.score) && result.score > 0 ? ['DRIFT SCORE', formatInt(result.score), ''] : null,
      kind === 'score' && Number.isFinite(result.time) ? ['TIME', formatTime(result.time), ''] : null,
      top != null ? ['TOP SPEED', `${top} ${mph ? 'mph' : 'km/h'}`, ''] : null,
      Number.isFinite(result.respawns) ? ['RESPAWNS', String(result.respawns), ''] : null,
    ].filter(Boolean);
    const stats = rows;
    const lapRows = laps.length > 1 ? `
      <div class="sdh-section-label">Lap splits</div>
      <ol class="sdh-laps">${laps.map((t, i) => `
        <li class="${t === bestLap ? 'is-best' : ''}"><span>Lap ${i + 1}</span><span class="sdh-num">${formatTime(t)}</span>
        <span class="sdh-num sdh-lap-delta">${t === bestLap ? 'BEST' : formatDelta(t - bestLap)}</span></li>`).join('')}
      </ol>` : '';
    const stamp = result.isRecord ? { text: 'शाबाश!', cls: 'is-record', lang: 'hi' }
      : rewards?.medal?.tier ? { text: 'बढ़िया!', cls: 'is-medal', lang: 'hi' } : { text: 'PASS', cls: 'is-pass', lang: 'en' };
    this.ticketNo = ((this.ticketNo || 4817) + 1) % 100000;
    const parts = this.rewardsParts(rewards?.weekly ? null : rewards, result.modeId, { xpGain, crGain });
    const statsHtml = stats.length ? `<dl class="sdh-fin-table">${stats.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="sdh-num">${esc(v)}</dd></div>`).join('')}</dl>` : '';
    const upNext = this.upNextMarkup(rewards?.upNext);
    const detailsHtml = `${statsHtml}${parts.details}${upNext}${lapRows}`;
    const detailCount = stats.length + parts.detailCount + (upNext ? 1 : 0) + (lapRows ? 1 : 0);
    this.q('.sdh-finish-body').innerHTML = `
      <div class="sdh-ticket">
        <div class="sdh-ticket-head"><span>SLOP DRIFT ROADWAYS</span><span class="sdh-num">No. ${String(this.ticketNo).padStart(5, '0')}</span></div>
        <header class="sdh-panel-head sdh-finish-head">
          <div class="sdh-eyebrow">EVENT RESULT</div>
          <h2 class="sdh-title sdh-finish-title">${kind === 'score' ? 'Time’s up!' : 'Finish!'}<span class="sdh-checker" aria-hidden="true"></span></h2>
          <div class="sdh-finish-where">${esc(MAPS[this.mapId]?.label || MAPS[DEFAULT_MAP].label)} <i>–</i> ${esc(label)}</div>
          <div class="sdh-finish-kind">${esc(eventCategoryBadge(mode).tag)} EVENT</div>
          ${result.isRecord ? '<div class="sdh-record-badge">NEW PERSONAL BEST!</div>' : ''}
        </header>
        <div class="sdh-finish-k">${kind === 'score' ? 'DRIFT SCORE' : 'TIME'}</div>
        <div class="sdh-stamp sdh-result-stamp ${stamp.cls}" lang="${stamp.lang}">${stamp.text}</div>
        ${hero}${compare}
        ${parts.tiles}
        ${parts.level}
        ${parts.banner}
        ${options?.askName && !IS_CRAZY_BUILD ? `<button type="button" class="sdh-name-cta" data-act="finish-name">${ICON.pencil}<span><b>Pick a name for the leaderboard</b><small>You’re racing as ${esc(this.profile?.name || 'Driver')}</small></span></button>` : ''}
        ${detailsHtml ? `<details class="sdh-fin-details"><summary><span>RUN DETAILS</span><em class="sdh-num">${detailCount}</em></summary><div class="sdh-fin-details-body">${detailsHtml}</div></details>` : ''}
        <div class="sdh-ticket-foot">Valid for one descent only · Keep left · Use horn on blind bends</div>
      </div>
      <div class="sdh-ticket-chai">${CHAI_GLASS}</div>`;
    this.finishModeId = result.modeId;
    // "Next event" leads when there is one, so the next goal is a single click away.
    this.finishNextMode = inParty ? null : (rewards?.upNext?.modeId || null);
    const partyBtn = this.q('[data-panel="finish"] [data-act="party-back"]');
    if (partyBtn) partyBtn.hidden = !inParty;
    const next = this.q('[data-act="finish-next"]');
    next.hidden = !this.finishNextMode;
    const fork = this.mapId === 'paper' && result.modeId === 'sprint' && this.finishNextMode === 'circuit'
      && !isTrackFinished(this.records.drift) && !inParty;
    this.q('[data-act="finish-drift"]').hidden = !fork;
    next.querySelector('span').textContent = fork ? 'TWO-PAGE CIRCUIT' : 'CONTINUE';
    this.q('[data-fin="next"]').hidden = fork;
    this.q('[data-fin="next"]').textContent = this.finishNextMode ? `Next: ${rewards.upNext.modeLabel}` : 'Next event';
    // CONTINUE goes to the next event when there is one (then Menu moves to the small row), else to the menu.
    this.q('[data-fin="menuMain"]').hidden = Boolean(this.finishNextMode) || inParty;
    this.q('[data-fin="menuMore"]').hidden = !this.finishNextMode && !inParty;
    const restartBtn = this.q('[data-panel="finish"] [data-act="restart"]');
    if (restartBtn) restartBtn.hidden = inParty;
    this.hasPersonalGhost = Boolean(rewards?.canRaceBest && !inParty);
    this.q('[data-act="race-ghost"]').hidden = !this.hasPersonalGhost;
    this.q('[data-act="race-ghost"]').title = 'Retry against the local personal best';
    this.q('[data-act="watch-highlight"]').hidden = !options?.canHighlight;
    this.q('[data-act="watch-replay"]').hidden = kind === 'none' || !options?.canReplay;
    this.ghostAhead = null;
    this.q('[data-act="race-ghost"] span').textContent = 'Race my best';
    this.prepareShare(kind === 'none' || rewards?.weekly ? null : { result, rewards, kind, label, top, mph });
    this.q('[data-act="share-result"]').hidden = !this.share;
    this.q('[data-act="finish-leaderboard"]').hidden = kind === 'none';
    const dbl = this.q('[data-act="double-rewards"]');
    if (dbl) {
      const canDouble = Boolean(this.profile?.adDoubleReady && rewards && (rewards.xpGained > 0 || rewards.creditsGained > 0));
      dbl.hidden = !canDouble;
      dbl.disabled = false;
    }
    // Close to the next car (two levels or less): one run in it, so players feel what they are working toward.
    const trial = this.q('[data-act="finish-test-drive"]');
    const offer = rewards?.upNext?.testDrive;
    if (trial) {
      trial.hidden = !offer || inParty || this.profile?.testDriveReady === false;
      if (offer) {
        trial.dataset.car = offer.carId;
        trial.querySelector('span').textContent = `Test drive ${offer.label}${this.profile?.rewardAccess === 'ad' ? ' (Ad)' : ' (Free)'}`;
      }
    }
    this.q('[data-panel="finish"]').classList.toggle('is-record', Boolean(result.isRecord));
    this.screen = 'finish';
    this.finishFresh = true;
    this.sub = null;
    this.currentPanel = null; // force focus to the fresh content
    this.applyScreen();
    this.q('.sdh-finish-body').scrollTop = 0;
    if (rewards) this.animateRewards(rewards);
    this.countUpRewards();
  }

  /** XP and credit tiles count up from zero once the card is in (skipped with reduced motion). */
  countUpRewards() {
    if (this.reducedMotion?.matches || typeof requestAnimationFrame !== 'function') return;
    for (const el of this.el.querySelectorAll('.sdh-panel-finish [data-count]')) {
      const target = el.dataset.count;
      const to = Number(target) || 0;
      if (!to) continue;
      const start = performance.now() + 350;
      el.textContent = '+0';
      const tick = (now) => {
        if (!el.isConnected || el.dataset.count !== target) return; // replaced, or doubled by the ad bonus
        const t = Math.min(1, Math.max(0, (now - start) / 900));
        el.textContent = `+${formatInt(Math.round(to * (1 - (1 - t) ** 3)))}`;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  /** After a top-10 finish: the ghost button races the driver one place ahead (MetaLayer.offerGhostAhead). */
  offerGhostAhead({ modeId, playerId, name, rank, gap, timed }) {
    if (this.screen !== 'finish' || this.finishModeId !== modeId || this.hasPersonalGhost) return;
    this.ghostAhead = { modeId, playerId };
    const btn = this.q('[data-act="race-ghost"]');
    btn.hidden = false;
    // Short label for the toolbar; the full offer goes in the tooltip.
    btn.querySelector('span').textContent = `#${rank}`;
    btn.title = `Race #${rank} ${name}’s ghost (${timed ? `${gap.toFixed(2)} s` : `${formatInt(gap)} pts`} ahead)`;
  }

  /**
   * Build the share card for this result in the background, so the Share click can hand the browser a ready
   * PNG (share sheets and clipboard writes are only allowed right after a click).
   */
  prepareShare(info) {
    this.share = null;
    if (!info) return;
    const { result, rewards, kind, label, top, mph } = info;
    const mapId = this.mapId;
    const mapLabel = MAPS[mapId]?.label || MAPS[DEFAULT_MAP].label;
    const isScore = kind === 'score';
    const value = isScore ? formatInt(result.score) : formatTime(result.time);
    if (!value || value.startsWith('--')) return;
    const tier = rewards?.medal?.tier;
    const name = this.profile?.name;
    const subline = [top != null ? `Top speed ${top} ${mph ? 'mph' : 'km/h'}` : null, name ? (/^driver\b/i.test(name) ? name : `Driver ${name}`) : null].filter(Boolean).join('   ·   ');
    const crazy = typeof __CRAZYGAMES_BUILD__ !== 'undefined' && __CRAZYGAMES_BUILD__;
    const card = {
      eyebrow: `${mapLabel}  ·  ${label}`,
      hero: value,
      heroUnit: isScore ? 'PTS' : '',
      badges: [result.isRecord ? RECORD_BADGE : null, cardMedalBadge(tier)].filter(Boolean),
      subline,
      footer: crazy ? 'Play Slop Drift free on CrazyGames' : 'Can you beat it?   ·   slopdrift.xyz',
    };
    const text = isScore
      ? `I scored ${value} pts in ${label} on ${mapLabel} in Slop Drift. Can you beat it?`
      : `I ran ${label} on ${mapLabel} in ${value} in Slop Drift. Can you beat it?`;
    const share = { mapId, modeId: result.modeId, medal: tier || null, text, png: null, url: null, format: globalThis.matchMedia?.('(pointer: coarse)').matches ? 'story' : 'wide' };
    const run = {
      mapId, modeId: result.modeId, setup: this.runSetup, time: isScore ? null : result.time, score: isScore ? result.score : null,
      name: name && !/^driver\b/i.test(name) ? name : null, // a default 'Driver 1234' reads better as 'A friend'
    };
    share.url = Promise.resolve().then(() => this.getShareUrl(run)).catch(() => null);
    // The frame behind the results right now: the player's own car on the road they just drove.
    const backdrop = Promise.resolve().then(() => this.captureFrame()).catch(() => null);
    share.start = () => {
      // Phones share to stories and status: a 9:16 card there, the 1200x630 link card on desktop.
      share.png ||= renderShareCard(card, { mapId, backdrop, format: share.format }).then(canvasToPng);
      share.png.catch(() => {});
      return share.png;
    };
    this.share = share;
    // After the finish animation's first frames, not during them.
    setTimeout(() => { if (this.share === share) share.start(); }, 600);
  }

  async shareResult() {
    const share = this.share;
    if (!share || this.sharing) return;
    this.sharing = true;
    track('share_click', { map: share.mapId, mode: share.modeId, medal: share.medal, format: share.format });
    try {
      const method = await shareCard({ png: share.start(), text: share.text, url: await share.url, fileName: `slop-drift-${share.mapId}-${share.modeId}.png` });
      track('share_done', { map: share.mapId, mode: share.modeId, method });
      if (method === 'clipboard') this.toast('Result card copied. Paste it into Discord, X or WhatsApp.', 'good');
      else if (method === 'download') this.toast('Result card saved to your downloads.', 'good');
      else if (method === 'failed') this.toast('Could not share from this browser.', 'warn');
    } finally {
      this.sharing = false;
    }
  }

  // ---------------------------------------------------------------- party (race with friends)

  partyMarkup() {
    if (MULTIPLAYER_COMING_SOON) {
      return `
      <aside class="sdh-panel sdh-panel-party" data-panel="party" aria-label="Driver Club — Coming soon">
        <header class="sdh-panel-head sdh-panel-head-row">
          <button type="button" class="sdh-icon sdh-icon-plain" data-act="sub-back" aria-label="Back">${ICON.back}</button>
          <h2 class="sdh-title">Driver Club</h2>
        </header>
        <div class="sdh-party-soon">
          <span class="sdh-soon-badge is-lg">COMING SOON</span>
          <h3>Multiplayer &amp; Party Races</h3>
          <p class="sdh-copy">Private 5-letter party lobbies, invite links, and live 8-player mountain battles are currently in development.</p>
          <p class="sdh-copy is-muted">Play timed events, climb global leaderboards, unlock cars &amp; wraps, and challenge rival ghosts right now.</p>
          <div class="sdh-party-soon-actions">
            <button type="button" class="sdh-btn sdh-btn-primary" data-act="hub-tab" data-hub-tab="map">${ICON.play}<span>Drive Solo</span></button>
            <button type="button" class="sdh-btn" data-act="sub-back">${ICON.back}<span>Back</span></button>
          </div>
        </div>
      </aside>`;
    }
    return `
      <aside class="sdh-panel sdh-panel-party" data-panel="party" aria-label="Race with friends">
        <header class="sdh-panel-head sdh-panel-head-row">
          <button type="button" class="sdh-icon sdh-icon-plain" data-act="sub-back" aria-label="Back">${ICON.back}</button>
          <h2 class="sdh-title">Race with friends</h2>
        </header>
        <div class="sdh-party-start">
          <p class="sdh-copy">Open a party, send the code or link, and race the same road at the same time.</p>
          <button type="button" class="sdh-btn sdh-btn-primary" data-act="party-create">${ICON.flag}<span>Create a party</span></button>
          <div class="sdh-party-or"><span>or join with a code</span></div>
          <form class="sdh-party-form" novalidate>
            <label class="sdh-party-label" for="${this.uid}-pcode">Party code</label>
            <div class="sdh-party-form-row">
              <input id="${this.uid}-pcode" class="sdh-party-input sdh-num" type="text" maxlength="5" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="K7MPQ" aria-describedby="${this.uid}-phint">
              <button type="submit" class="sdh-btn sdh-party-join" disabled>${ICON.play}<span>Join</span></button>
            </div>
            <small id="${this.uid}-phint" class="sdh-party-hint">Five characters: letters A to Z and digits 2 to 9.</small>
          </form>
        </div>
        <div class="sdh-party-room" hidden></div>
      </aside>`;
  }

  openParty() {
    if (this.loadingActive) this.hideLoading();
    this.renderParty();
    this.openSub('party', this.screen === 'party-results' ? 'party-results' : 'menu');
    if (MULTIPLAYER_COMING_SOON) {
      this.q('[data-panel="party"] .sdh-btn-primary')?.focus({ preventScroll: true });
      return;
    }
    if (this.q('.sdh-party-start')?.hidden === false) {
      this.q('.sdh-party-input')?.focus({ preventScroll: true });
    }
  }

  /** @param {object|null} view see the Party view contract; null = not in a party. */
  setParty(view) {
    this.party = view && typeof view === 'object' ? view : null;
    // A host can start the next round while a guest has the rewards dialog open.
    if (this.checkinOpen && this.party?.status === 'countdown') this.closeCheckIn();
    this.renderParty();
  }

  partyMemberRight(m, status) {
    if (m.dnf) return '<span class="sdh-pm-res is-dnf">DNF</span>';
    if (m.finished || (status === 'results' && Number.isFinite(m.time ?? m.score))) {
      const v = Number.isFinite(m.score) && !Number.isFinite(m.time) ? `${formatInt(m.score)} pts` : formatTime(m.time);
      return `<span class="sdh-pm-res sdh-num">${esc(v)}</span>`;
    }
    return m.ready
      ? `<span class="sdh-ready is-on">${ICON.check}<span>Ready</span></span>`
      : '<span class="sdh-ready"><span>Waiting</span></span>';
  }

  renderParty() {
    if (MULTIPLAYER_COMING_SOON) return;
    const v = this.party;
    const start = this.q('.sdh-party-start');
    const room = this.q('.sdh-party-room');
    const entry = this.q('.sdh-party-entry');
    if (!start || !room || !entry) return;
    const line = entry.querySelector('[data-p="partyLine"]');
    const codeChip = entry.querySelector('[data-p="partyCode"]');
    const key = JSON.stringify([v, Boolean(this.partyResults)]);
    if (key === this.partyKey) return;
    this.partyKey = key;
    start.hidden = Boolean(v);
    room.hidden = !v;
    entry.classList.toggle('is-live', Boolean(v));
    if (!v) {
      line.textContent = 'Share a 5-letter code. Up to 8 drivers.';
      codeChip.hidden = true;
      room.replaceChildren();
      return;
    }
    const members = Array.isArray(v.members) ? v.members.slice(0, 8) : [];
    const status = v.status || 'lobby';
    const me = members.find((m) => m.isYou);
    codeChip.hidden = !v.code;
    codeChip.textContent = v.code || '';
    line.textContent = {
      connecting: 'Connecting…', lobby: `${members.length} in the lobby`, countdown: 'Starting now',
      racing: 'Race in progress', results: 'Results are in', error: 'Problem with the party', closed: 'Party closed',
    }[status] || 'Party';
    const active = document.activeElement;
    const keep = room.contains(active) ? (active.dataset.act ? `[data-act="${active.dataset.act}"]${active.dataset.id ? `[data-id="${CSS.escape(active.dataset.id)}"]` : active.dataset.map ? `[data-map="${CSS.escape(active.dataset.map)}"]` : ''}` : null) : null;

    const plate = v.code ? `
      <div class="sdh-pplate" role="group" aria-label="Party code ${esc(v.code.split('').join(' '))}">
        <span class="sdh-pplate-ind">PARTY</span>
        <span class="sdh-pplate-code sdh-num">${esc(v.code)}</span>
      </div>
      <button type="button" class="sdh-btn sdh-party-copy" data-act="party-copy">${ICON.link}<span>Copy link</span></button>` : '';
    let banner = '';
    if (status === 'connecting') banner = '<div class="sdh-party-banner">Connecting to the party…</div>';
    else if (status === 'error') banner = `<div class="sdh-party-banner is-error" role="alert">${esc(v.error || 'Something went wrong with this party.')}</div>`;
    else if (status === 'closed') banner = `<div class="sdh-party-banner is-error" role="alert">${esc(v.error || 'The host closed this party.')}</div>`;
    else if (status === 'countdown') banner = `<div class="sdh-party-banner is-go" role="status">Starting in <b class="sdh-num">${esc(Number.isFinite(v.startsIn) ? Math.max(0, Math.ceil(v.startsIn)) : '…')}</b></div>`;
    else if (status === 'racing') banner = '<div class="sdh-party-banner" role="status">Race in progress. You’ll join the next round.</div>';

    const modes = Array.isArray(v.modes) ? v.modes : [];
    const maps = Array.isArray(v.maps) ? v.maps : [];
    const canPick = Boolean(v.isHost) && (status === 'lobby' || status === 'results');
    const mapBlock = canPick && maps.length > 1 && status !== 'error' && status !== 'closed' && status !== 'connecting' ? `
      <div class="sdh-section-label">Map</div>
      <div class="sdh-party-modes" role="group" aria-label="Choose the map">${maps.map((m) => `
        <button type="button" class="sdh-party-mode" data-act="party-map" data-map="${esc(m.id)}" aria-pressed="${m.id === v.mapId}">${esc(m.label)}</button>`).join('')}</div>` : '';
    const modeBlock = status === 'error' || status === 'closed' || status === 'connecting' ? '' : `
      ${mapBlock}
      <div class="sdh-section-label">Event · ${esc(v.mapLabel || '')}${v.round > 1 ? ` · Round ${esc(v.round)}` : ''}</div>
      ${canPick && modes.length ? `<div class="sdh-party-modes" role="group" aria-label="Choose the event">${modes.map((m) => `
        <button type="button" class="sdh-party-mode" data-act="party-select" data-id="${esc(m.id)}" aria-pressed="${m.id === v.modeId}">${esc(m.label)}</button>`).join('')}</div>`
        : `<div class="sdh-party-event"><b>${esc(v.modeLabel || '—')}</b>${v.isHost ? '' : '<small>Chosen by the host</small>'}</div>`}`;

    const list = members.length && status !== 'error' && status !== 'closed' && status !== 'connecting' ? `
      <div class="sdh-section-label">Drivers · ${members.length}/8</div>
      <ul class="sdh-party-members">${members.map((m) => {
        const col = paintColor(m.paint);
        return `<li class="${m.isYou ? 'is-you' : ''}">
          <span class="sdh-lv-badge sdh-lv-sm sdh-num" title="Level">${esc(m.level ?? 1)}</span>
          <span class="sdh-pm-name">${col ? `<i class="sdh-pm-paint" style="background:${col}"></i>` : ''}<span class="sdh-pm-text">${esc(m.name)}</span>${m.carLabel ? `<span class="sdh-pm-car">${esc(m.carLabel)}</span>` : ''}${m.isHost ? `<span class="sdh-pm-host" title="Host">${ICON.host}<span class="sdh-sr">Host</span></span>` : ''}${m.isYou ? '<span class="sdh-pm-you">YOU</span>' : ''}</span>
          ${this.partyMemberRight(m, status)}
        </li>`;
      }).join('')}</ul>` : '';

    const live = status === 'lobby' || status === 'results';
    const ready = Boolean(me?.ready);
    let foot = '';
    if (status !== 'error' && status !== 'closed' && status !== 'connecting') {
      foot += `<button type="button" class="sdh-btn${ready ? '' : ' sdh-btn-primary'}" data-act="party-ready" aria-pressed="${ready}"${live ? '' : ' disabled'}>${ICON.check}<span>${ready ? 'Not ready' : 'Ready'}</span></button>`;
      if (v.isHost) {
        foot += status === 'results'
          ? `<button type="button" class="sdh-btn sdh-btn-primary" data-act="party-rematch"${v.canStart === false ? ' disabled' : ''}>${ICON.restart}<span>Rematch</span></button>`
          : `<button type="button" class="sdh-btn sdh-btn-primary" data-act="party-start"${v.canStart && status === 'lobby' ? '' : ' disabled'}>${ICON.play}<span>Start race</span></button>`;
      }
      if (status === 'results' && this.partyResults) foot += `<button type="button" class="sdh-btn" data-act="party-results">${ICON.trophy}<span>View results</span></button>`;
    }
    foot += `<button type="button" class="sdh-btn" data-act="party-leave">${ICON.exit}<span>Leave</span></button>`;

    room.innerHTML = `
      <div class="sdh-party-codebar">${plate}</div>
      ${banner}${modeBlock}${list}
      <div class="sdh-party-foot">${foot}</div>`;
    const kept = keep ? room.querySelector(keep) : null;
    if (kept) kept.focus({ preventScroll: true });
    else if (this.sub === 'party' && !this.el.contains(document.activeElement)) {
      room.querySelector('.sdh-btn-primary:not(:disabled), [data-act="party-leave"]')?.focus({ preventScroll: true });
    }
  }

  /**
   * In-race standings box under the timer plate. Never touches the DOM unless the rows changed.
   * @param {{position:number, name:string, isYou?:boolean, detail?:string}[]|null} rows
   */
  setRaceStandings(rows) {
    const list = Array.isArray(rows) ? rows.slice(0, 8) : [];
    const key = list.map((r) => `${r?.position}|${r?.name}|${r?.isYou ? 1 : 0}|${r?.detail ?? ''}`).join('\n');
    if (key === this.standingsKey) return;
    this.standingsKey = key;
    const box = this.q('.sdh-standings');
    box.hidden = list.length === 0;
    box.querySelector('.sdh-st-count').textContent = list.length ? String(list.length) : '';
    this.q('.sdh-st-list').innerHTML = list.map((r) => `
      <li class="sdh-st-row${r.isYou ? ' is-you' : ''}"><span class="sdh-st-pos sdh-num">${esc(r.position)}</span><span class="sdh-st-name">${esc(r.name)}</span><span class="sdh-st-detail sdh-num">${esc(r.detail ?? '')}</span></li>`).join('');
  }

  /**
   * Party variant of the finish ticket.
   * @param {{modeLabel:string, mapLabel?:string, isScore?:boolean, round?:number, isHost?:boolean,
   *          rows:{position:number, name:string, isYou?:boolean, time?:number, score?:number, dnf?:boolean}[]}|null} r
   */
  showPartyResults(r, options = {}) {
    const force = Boolean(options?.force);
    const body = this.q('.sdh-party-results-body');
    if (!r) {
      this.partyResults = null;
      body.replaceChildren();
      this.renderParty();
      if (this.screen === 'party-results') {
        this.screen = this.finishFresh ? 'finish' : 'menu';
        this.sub = null;
        this.currentPanel = null;
        this.applyScreen();
      }
      return;
    }
    this.partyResults = r;
    this.renderParty();
    const rows = Array.isArray(r.rows) ? r.rows.slice(0, 8) : [];
    const youWon = rows.some((x) => x.isYou && x.position === 1 && !x.dnf);
    const cell = (x) => {
      if (x.dnf) return '<span class="sdh-pr-dnf">DNF</span>';
      if (r.isScore) return `<span class="sdh-pr-val sdh-num">${formatInt(x.score)}<small>pts</small></span>`;
      const gap = x.time - rows[0]?.time;
      const behind = gap > .005 ? `<small>+${gap.toFixed(2)} s</small>` : '';
      return `<span class="sdh-pr-val sdh-num">${formatTime(x.time)}${behind}</span>`;
    };
    this.ticketNo = ((this.ticketNo || 4817) + 1) % 100000;
    body.innerHTML = `
      <div class="sdh-ticket">
        <div class="sdh-ticket-head"><span>SLOP DRIFT ROADWAYS · PARTY</span><span class="sdh-num">No. ${String(this.ticketNo).padStart(5, '0')}</span></div>
        <header class="sdh-panel-head">
          <div class="sdh-eyebrow">${esc(r.mapLabel || 'Mussoorie')} → ${esc(r.modeLabel || 'Event')}${r.round > 1 ? ` · Round ${esc(r.round)}` : ''}</div>
          <h2 class="sdh-title">Final order</h2>
        </header>
        ${youWon ? '<div class="sdh-stamp sdh-result-stamp is-record" lang="hi">बढ़िया!</div>' : ''}
        <ol class="sdh-pr-list">${rows.map((x) => `
          <li class="${x.isYou ? 'is-you' : ''}${x.position === 1 && !x.dnf ? ' is-first' : ''}">
            <span class="sdh-pr-pos sdh-num">${x.dnf ? '–' : esc(x.position)}</span>
            <span class="sdh-pr-name">${esc(x.name)}${x.isYou ? ' <em>you</em>' : ''}${x.position === 1 && !x.dnf && !youWon ? '<span class="sdh-stamp sdh-pr-win" lang="hi">बढ़िया!</span>' : ''}</span>
            ${cell(x)}
          </li>`).join('')}</ol>
        <div class="sdh-ticket-foot">One road · One finish line · Chai is on the winner</div>
      </div>`;
    this.q('[data-act="party-rematch"]').hidden = !r.isHost;
    if (!force && this.screen === 'menu' && this.sub !== 'party') {
      this.toast('Party results are in. Open Race with friends to view them.', 'good');
      return;
    }
    if (this.checkinOpen) this.closeCheckIn();
    this.screen = 'party-results';
    this.sub = null;
    this.currentPanel = null;
    this.applyScreen();
    this.q('[data-panel="party-results"]').scrollTop = 0;
  }

  /** Update host-only Rematch button state when host migrates while viewing results. */
  setPartyResultsHost(isHost) {
    if (this.partyResults) this.partyResults = { ...this.partyResults, isHost: Boolean(isHost) };
    const btn = this.q('[data-act="party-rematch"]');
    if (btn) btn.hidden = !isHost;
    this.renderParty();
  }

  openSettings(source = 'menu') {
    if (this.settingsOpen && this.settingsSource === source) return;
    this.settingsSource = source === 'pause' ? 'pause' : 'menu';
    if (this.settingsSource === 'pause' && this.screen !== 'pause') this.screen = 'pause';
    if (this.settingsSource === 'menu' && this.screen !== 'menu') this.screen = 'menu';
    this.setSettings(this.settings); // discard unsaved edits from a previous visit
    this.settingsOpen = true;
    this.applyScreen();
  }

  hideSettings() {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.applyScreen();
  }

  /** Apply and save settings from the panel without closing it. */
  changeSettings(next) {
    this.setSettings(next);
    this.onSettingsChange(this.settings);
  }

  closeSettingsFromUi(apply) {
    const source = this.settingsSource;
    if (apply) {
      const next = this.readSettings();
      this.settings = next;
      this.syncPauseSteer();
      this.hideSettings();
      this.onApplySettings(next);
      this.toast('Settings applied', 'good');
    } else {
      this.setSettings(this.settings);
      this.hideSettings();
      this.onCloseSettings(source);
    }
  }

  // ---------------------------------------------------------------- settings form

  setSettings(settings) {
    const previousTimeOfDay = this.settings?.timeOfDay;
    this.settings = normalizeSettings(settings);
    this.syncPauseSteer();
    const s = this.settings;
    const f = this.form || this.q('.sdh-form');
    const n = (k) => f.elements.namedItem(`${this.uid}-${k}`);
    for (const key of ['quality', 'timeOfDay', 'handling', 'transmission', 'units', 'touchSteer', 'uiAccent']) {
      const group = n(key);
      if (group) group.value = String(s[key]);
    }
    const mutedEl = n('muted');
    if (mutedEl) mutedEl.checked = s.muted;
    n('driftAssist').checked = s.driftAssist;
    const instrument = f.querySelector('.book-instrument');
    instrument.style.setProperty('--needle', `${HANDLING_ASSISTS[s.handling] * 140 - 70}deg`);
    instrument.querySelector('[data-assist-reading]').textContent = s.handling;
    n('volume').value = String(Math.round(s.volume * 100));
    const music = n('musicVolume');
    const drivingMusic = this.settingsSource === 'pause';
    const musicLabel = drivingMusic ? 'Driving music' : 'Menu music';
    music.closest('label').querySelector('span').textContent = musicLabel;
    music.setAttribute('aria-label', musicLabel);
    music.value = String(Math.round((drivingMusic ? s.drivingMusicVolume : s.musicVolume) * 100));
    for (const key of ['engineVolume', 'tyreVolume', 'ambientVolume']) n(key).value = String(Math.round(s[key] * 100));
    n('abs').checked = s.abs;
    n('motionBlur').checked = s.motionBlur;
    n('cameraShake').checked = s.cameraShake;
    n('speedFovStrength').value = String(Math.round(s.speedFovStrength * 100));
    for (const key of ['compactChase', 'launchInertia', 'halfBlur']) n(key).checked = s[key];
    const vibEl = n('vibration');
    if (vibEl) vibEl.checked = s.vibration;
    const vibStrEl = n('vibrationStrength');
    if (vibStrEl) {
      vibStrEl.value = String(Math.round(s.vibrationStrength * 100));
      vibStrEl.disabled = !s.vibration;
      vibStrEl.closest('.sdh-slider')?.classList.toggle('is-disabled', !s.vibration);
    }
    n('traffic').checked = s.traffic;
    const gateEl = n('startGate');
    if (gateEl) gateEl.checked = s.startGate;
    this.el?.style.setProperty('--marigold', UI_ACCENTS[s.uiAccent]);
    this.syncStartGateUi();
    this.syncLightingPills();
    // PaperRazzi's stage card shows the player's own look: redraw it when that changes (mid-race, on the way back to
    // the menu instead, so the in-race Day/Dusk/Night switch does no menu work).
    if (previousTimeOfDay !== undefined && previousTimeOfDay !== s.timeOfDay && MAPS[this.previewMapId || this.mapId]?.looks) {
      if (this.screen === 'menu' && this.hubTab === 'map') this.renderMapStage();
      else this.mapStageStale = true;
    }
    this.renderSliderOutputs();
    // Units change the HUD readouts: force them to re-render on the next update.
    if (this.v) {
      this.v.speed.raw = undefined;
      this.v.alt.raw = undefined;
      this.v.unit.set(s.units === 'mph' ? 'MPH' : 'KM/H');
      this.v.altUnit.set(s.units === 'mph' ? 'ft' : 'm');
    }
  }

  readSettings() {
    const f = this.form;
    const n = (k) => f.elements.namedItem(`${this.uid}-${k}`);
    const out = { ...this.settings };
    for (const key of ['quality', 'timeOfDay', 'handling', 'transmission', 'units', 'touchSteer', 'uiAccent']) {
      const v = n(key)?.value;
      if (v) out[key] = v;
    }
    const mutedEl = n('muted');
    if (mutedEl) out.muted = mutedEl.checked;
    out.driftAssist = n('driftAssist').checked;
    out.volume = Number(n('volume').value) / 100;
    out[this.settingsSource === 'pause' ? 'drivingMusicVolume' : 'musicVolume'] = Number(n('musicVolume').value) / 100;
    for (const key of ['engineVolume', 'tyreVolume', 'ambientVolume']) out[key] = Number(n(key).value) / 100;
    out.abs = n('abs').checked;
    out.motionBlur = n('motionBlur').checked;
    out.cameraShake = n('cameraShake').checked;
    out.speedFovStrength = Number(n('speedFovStrength').value) / 100;
    for (const key of ['compactChase', 'launchInertia', 'halfBlur']) out[key] = n(key).checked;
    const vibEl = n('vibration');
    if (vibEl) out.vibration = vibEl.checked;
    const vibStrEl = n('vibrationStrength');
    if (vibStrEl) out.vibrationStrength = Number(vibStrEl.value) / 100;
    out.traffic = n('traffic').checked;
    const gateEl = n('startGate');
    if (gateEl) out.startGate = gateEl.checked;
    return normalizeSettings(out);
  }

  renderSliderOutputs() {
    const f = this.form || this.q('.sdh-form');
    for (const out of f.querySelectorAll('output[data-out]')) {
      const input = f.elements.namedItem(`${this.uid}-${out.dataset.out}`);
      out.textContent = `${input.value}%`;
    }
  }

  // ---------------------------------------------------------------- records, track

  setRecords(records) {
    this.records = records || {};
    this.renderCards();
  }

  /**
   * Replace the events on offer: once the world is built, only the modes its routes support
   * (config.js modesForWorld), so a map without the Nag Tibba road shows no Nag Tibba events.
   * @param {Array} modes  Entries of MODES.
   */
  setModes(modes) {
    this.modes = modes || [];
    const list = this.q('.sdh-mode-list');
    if (list) list.innerHTML = this.modeCardsMarkup();
    const tabs = this.q('[data-panel="leaderboard"] .sdh-tabs');
    if (tabs) tabs.innerHTML = this.leaderboardTabsMarkup();
    if (this.lbMode && !this.rankedModes().some((m) => m.id === this.lbMode)) this.lbMode = null;
    if (!this.modes.some((m) => m.id === this.forzaModeId)) this.forzaModeId = this.modes[0]?.id || 'sprint';
    this.renderCards();
    this.renderForzaMap();
  }

  /** @param {Object<string, {medal:(string|null), next:({tier:string,target:number}|null)}>} medals */
  setMedals(medals) {
    this.medals = medals || {};
    this.renderCards();
    this.renderForzaMap();
    const total = Object.values(this.medals).filter((m) => m?.medal).length;
    const badge = this.q('[data-hub="medalCount"]');
    if (badge) badge.textContent = String(total);
  }

  renderCards() {
    for (const mode of this.modes) {
      const id = CSS.escape(mode.id);
      const cell = this.q(`[data-rec="${id}"]`);
      if (!cell) continue;
      const rec = this.records[mode.id] || {};
      const kind = recordKind(mode);
      let text = '';
      if (kind === 'time') text = Number.isFinite(rec.time) ? formatTime(rec.time) : '—';
      else if (kind === 'score') text = Number.isFinite(rec.score) ? `${formatInt(rec.score)} pts` : '—';
      cell.textContent = text;
      cell.classList.toggle('is-empty', text === '—');
      cell.title = kind === 'none' ? '' : 'Personal best';
      const m = kind === 'none' ? null : this.medals[mode.id];
      this.q(`[data-medal="${id}"]`).innerHTML = kind === 'none' ? '' : medalBadge(m?.medal || null);
      const next = this.q(`[data-next="${id}"]`);
      const targetKind = MEDAL_TARGETS[mode.id]?.kind || (kind === 'score' ? 'score' : 'time');
      next.textContent = m?.next ? `${MEDAL_LABELS[m.next.tier] || m.next.tier} ${formatTarget(targetKind, m.next.target)}` : '';
      next.className = `sdh-mode-card-next${m?.next ? ` is-${m.next.tier}` : ''}`;
      this.q(`[data-mode="${id}"]`).classList.toggle('is-roam', kind === 'none');
    }
  }

  setTrack(track) {
    this.track = track;
    this.routeThumbs = new Map();
    const routeEl = this.q('[data-forza="route"]');
    if (routeEl) delete routeEl.dataset.route;
    if (this.modes?.length) this.setModes(this.modes); // event cards gain their route pictures
    this.minimap.setTrack(track);
    this.updateElevationRoad();
    this.drawOverviews();
  }

  setActiveRoad(roadId) {
    this.activeRoad = roadId;
    this.minimap.setActiveRoad(roadId);
    this.updateElevationRoad();
    this.drawOverviews();
  }

  updateElevationRoad() {
    const road = this.track?.roads?.find((r) => r.id === this.activeRoad) || null;
    this.elevation.setRoad(road);
  }

  drawOverviews() {
    if (!this.track) return;
    for (const canvas of this.el.querySelectorAll('.sdh-panel.is-open .sdh-overview')) {
      if (canvas.clientWidth > 0) this.minimap.drawOverview(canvas, this.screen === 'pause' ? this.lastCar : null);
    }
  }

  // ---------------------------------------------------------------- transient UI

  showLoading(progress01 = 0, label = '') {
    const el = this.q('.sdh-loading');
    if (this.loadingHideTimer) {
      clearTimeout(this.loadingHideTimer);
      this.timers.delete(this.loadingHideTimer);
      this.loadingHideTimer = null;
    }
    this.loadingActive = true;
    this.titleReady = false;
    el.classList.add('is-on');
    el.classList.remove('is-hiding', 'is-title-ready');
    const actions = this.q('.sdh-title-actions');
    const hint = this.q('[data-title="readyHint"]');
    if (actions) actions.hidden = true;
    if (hint) hint.hidden = true;
    const p = Math.max(0, Math.min(1, Number(progress01) || 0));
    const key = Math.round(p * 1000);
    this.v.loadingBar.setKey(key, (k) => `scaleX(${k / 1000})`);
    this.v.loadingPct.setKey(Math.round(p * 100), (k) => `${k}%`);
    el.setAttribute('aria-valuenow', String(Math.round(p * 100)));
    if (typeof Worker !== 'undefined' || typeof requestAnimationFrame !== 'undefined') {
      this.driftBg ??= new DriftBackground(this.q('.sdh-drift-bg'), this.lowPowerLoading);
      this.driftBg.start();
    }
    if (label) this.v.loadingLabel.set(String(label));
    this.syncStartGateUi();
    this.syncTitleBadges();
    if (!this.loadingSloganTimer) {
      const span = this.q('.sdh-loading-slogan span');
      let i = Math.floor(Math.random() * 1000);
      // The list is read on every tick: setMap() can land while the loading screen is up.
      const show = () => { const list = slogansFor(this.mapId); span.textContent = list[i % list.length]; };
      show();
      this.loadingSloganTimer = setInterval(() => { i += 1; show(); }, 2600);
    }
  }

  /**
   * Forza-style Ready Gate: keeps the title screen open with Start / Map / Free Roam actions.
   * live: the game's own renderer draws the world behind it (a slow orbit of the car) instead of the painted
   * backdrop; Game.js turns it off on Low quality.
   */
  showTitleReady({ live = false } = {}) {
    this.showLoading(1, 'Ready to drive');
    this.titleReady = true;
    this.titleLive = Boolean(live);
    const el = this.q('.sdh-loading');
    el.classList.add('is-title-ready');
    el.classList.toggle('is-live', this.titleLive);
    this.el.classList.toggle('is-title-live', this.titleLive);
    if (this.titleLive) this.driftBg?.stop();
    const actions = this.q('.sdh-title-actions');
    const hint = this.q('[data-title="readyHint"]');
    if (actions) actions.hidden = false;
    if (hint) hint.hidden = false;
    this.q('.sdh-hub-top')?.setAttribute('inert', '');
    this.q('.sdh-title-roam')?.focus({ preventScroll: true });
    // The 3D showcase (TitleFx, startTitleMedia) is not started: as a second WebGL renderer it halved
    // the frame rate and opened on a washed-out haze; the painted backdrop and road animation stay instead.
  }

  hideLoading() {
    const el = this.q('.sdh-loading');
    this.loadingActive = false;
    this.titleReady = false;
    this.titleLive = false;
    el.classList.remove('is-title-ready', 'is-live');
    this.el.classList.remove('is-title-live');
    if (this.screen === 'menu' && !this.dialogOpen && !this.checkinOpen) {
      this.q('.sdh-hub-top')?.removeAttribute('inert');
    }
    if (!el.classList.contains('is-on') || this.loadingHideTimer) {
      this.stopTitleMedia(true);
      this.driftBg?.stop();
      this.syncBanner();
      this.maybeAutoOpenCheckIn();
      return;
    }
    el.classList.add('is-hiding');
    clearInterval(this.loadingSloganTimer);
    this.loadingSloganTimer = null;
    this.loadingHideTimer = this.later(() => {
      this.stopTitleMedia(true);
      this.driftBg?.stop();
      el.classList.remove('is-on', 'is-hiding');
      this.loadingHideTimer = null;
      this.syncBanner();
      this.maybeAutoOpenCheckIn();
    }, this.reducedMotion?.matches ? 0 : 600);
  }

  initTitleFx() {
    this.titleFx = null;
  }

  startTitleMedia() {
    if (this.reducedMotion?.matches) return;
  }

  resolveTitleCosmetics() {
    const g = this.garage;
    if (!g?.items?.length) return null;
    const sel = g.selected || {};
    const find = (slot, val) => g.items.find((it) => it.slot === slot && it.value === val);
    const paint = find('paint', sel.paint);
    const rim = find('rim', sel.rim);
    const neonId = sel.neon === 'factory' ? getCar(sel.car || 'hatch').neon || 'off' : sel.neon;
    const neon = find('neon', neonId);
    return {
      paint: paint?.color !== undefined ? { color: paint.color } : null,
      rim: rim ? { spokeStyle: rim.spokeStyle, centerLock: rim.centerLock, color: rim.color, metalness: rim.rimMetalness, roughness: rim.rimRoughness } : null,
      rimColor: rim?.color,
      neon: neon ? {
        color: neon.color,
        cycle: neon.value === 'rainbow',
        altColor: neon.altColor ?? null,
        pulse: Boolean(neon.pulse),
        strobe: Boolean(neon.strobe),
      } : null,
      number: sel.number || '27',
    };
  }

  stopTitleMedia() {}

  syncStartGateUi() {
    const btn = this.q('[data-act="toggle-start-gate"]');
    const state = this.q('[data-title="gateState"]');
    const on = Boolean(this.settings?.startGate);
    if (btn) btn.setAttribute('aria-pressed', String(on));
    if (state) state.textContent = on ? 'ON' : 'OFF';
  }

  syncTitleBadges() {
    const map = MAPS[this.mapId];
    const mapBadge = this.q('[data-title="mapBadge"]');
    if (mapBadge && map) mapBadge.textContent = `${map.label.toUpperCase()} · ${this.eventCount(map)} EVENTS`;
    const mapSub = this.q('[data-title="mapSub"]');
    if (mapSub) mapSub.innerHTML = mapSubtitleMarkup(this.mapId, map);
    const teleLoc = this.q('[data-title="teleLoc"]');
    if (teleLoc && map) teleLoc.textContent = `${map.label.toUpperCase()} PASS`;
    const car = getCar(this.selectedCarId());
    const carBadge = this.q('[data-title="carBadge"]');
    if (carBadge && car) carBadge.textContent = car.label.toUpperCase();
    const teleDrive = this.q('[data-title="teleDrive"]');
    if (teleDrive && car) teleDrive.textContent = car.drivetrain || 'RWD';
    this.renderHome();
  }

  /** Home footer: the region you are on, the car you drive, and the one-click next thing (Game.titleIntent). */
  renderHome() {
    if (!this.el) return;
    const map = MAPS[this.mapId];
    const set = (key, text) => { const n = this.q(`[data-home="${key}"]`); if (n) n.textContent = text; };
    if (map) {
      set('region', map.label.toUpperCase());
      set('regionSub', String(map.tagline || '').toUpperCase());
    }
    const car = getCar(this.selectedCarId());
    if (car) {
      set('car', car.label.toUpperCase());
      set('carClass', car.classCode || '');
    }
    // The "next" card: what it is, the track, two or three short goal chips and the reward (Game.titleIntent).
    const intent = this.homeIntent || { id: 'roam', label: 'FREE ROAM' };
    const card = this.q('.sdh-home-next');
    if (!card) return;
    const kind = { first: 'FIRST RACE', challenge: 'FRIEND’S CHALLENGE', daily: 'DAILY CHALLENGE', next: 'NEXT EVENT' }[intent.id] || 'QUICK DRIVE';
    set('nextKind', kind);
    set('nextLabel', intent.title || String(intent.label || kind).toUpperCase());
    const goals = Array.isArray(intent.goals) ? intent.goals.slice(0, 3) : [];
    const goalsEl = this.q('[data-home="goals"]');
    const goalsHtml = goals.map((g, i) => `<span class="sdh-hn-goal" style="--i:${i}">${esc(g)}</span>`).join('');
    if (goalsEl && goalsEl.innerHTML !== goalsHtml) goalsEl.innerHTML = goalsHtml;
    const reward = this.q('[data-home="reward"]');
    if (reward) {
      reward.hidden = !intent.reward;
      reward.textContent = intent.reward || '';
    }
    const streak = this.q('[data-home="streak"]');
    if (streak) {
      streak.hidden = !(intent.streak > 1);
      streak.innerHTML = intent.streak > 1 ? `${ICON.flame}<span>DAY ${esc(intent.streak)}</span>` : '';
    }
    card.dataset.kind = intent.id || 'roam';
    card.title = intent.hint || '';
    card.classList.toggle('is-hot', ['first', 'challenge'].includes(intent.id));
  }

  setCountdown(text) {
    const t = text == null ? '' : String(text);
    if (t === this.countdownText) return;
    this.countdownText = t;
    this.countdownSpan.textContent = t;
    this.countdownEl.classList.toggle('is-on', t !== '');
    this.countdownEl.classList.toggle('is-go', t.toUpperCase() === 'GO');
    if (t && !this.reducedMotion?.matches && this.countdownSpan.animate) {
      this.countdownSpan.animate(
        [{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(0.96)', opacity: 1, offset: 0.35 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }
  }

  /**
   * @param {string} text
   * @param {'info'|'good'|'warn'} [kind]
   * @param {{race?: 'show'|'keep'|'drop'}} [opts]  During a race (not free roam) only warnings show; 'keep' holds
   *   a highlight for the finish screen, 'drop' discards it, 'show' forces it through.
   */
  toast(text, kind = 'info', { race } = {}) {
    if (!text) return;
    const message = String(text);
    const now = performance.now();
    if (this.driving && this.hudMode === 'race') {
      const policy = race || (kind === 'warn' ? 'show' : 'drop');
      if (policy === 'keep') this.heldNotify.push({ type: 'highlight', title: message });
      if (policy !== 'show') return;
    }
    // While driving: one toast at a time, shorter, and the same line never twice in a few seconds.
    if (this.driving) {
      if (now - (this.recentToasts.get(message) ?? -Infinity) < 4000) return;
      this.recentToasts.set(message, now);
      if (this.recentToasts.size > 20) this.recentToasts.delete(this.recentToasts.keys().next().value);
      this.toastsEl.querySelectorAll('.sdh-toast').forEach((old) => old.remove());
    }
    // Drift School sits top-centre on portrait screens: notices drop in under its card instead of over it. On landscape
    // screens it is docked to the right edge (hud.css) and the toasts keep their own place.
    const coach = this.howToOn && this.screen === 'race' ? this.q('.sdh-coach')?.getBoundingClientRect() : null;
    const vw = globalThis.innerWidth || 0;
    const coachCentred = coach && Math.abs((coach.left + coach.right) / 2 - vw / 2) < vw * 0.2;
    this.toastsEl.style.top = coachCentred ? `${Math.round(coach.bottom + 8)}px` : '';
    const item = document.createElement('div');
    item.className = `sdh-toast is-${['good', 'warn'].includes(kind) ? kind : 'info'}`;
    item.textContent = message;
    this.toastsEl.appendChild(item);
    while (this.toastsEl.children.length > 3) this.toastsEl.firstElementChild.remove();
    const life = this.driving ? 1400 : 2300;
    this.later(() => item.classList.add('is-leaving'), life);
    this.later(() => item.remove(), life + 400);
  }

  /**
   * A run is on: career pop-ups (achievements, level up, medals, unlocks) wait instead of covering the road.
   * Turning it off releases them: after a finish the results ticket already lists most of them; otherwise
   * (quit, menu) they come back as at most one card.
   * @param {boolean} on
   * @param {'finish'|'menu'} [reason]
   */
  setDriving(on, reason = 'menu') {
    const was = this.driving;
    this.driving = Boolean(on);
    this.el.classList.toggle('is-driving', this.driving);
    if (was && !this.driving) this.releaseNotifications(reason);
  }

  // Read installed stages once per setup change. Garage comparisons never update this row.
  setFittedUpgrades(upgrades, hasNitro) {
    const row = this.q('.sdh-fitted');
    row.hidden = !UPGRADE_SLOTS.some(({ id }) => upgrades[id]);
    if (row.hidden) {
      row.replaceChildren();
      row.removeAttribute('aria-label');
      return;
    }
    const labels = [];
    row.innerHTML = UPGRADE_SLOTS.map(({ id }) => {
      const { title, icon, short } = tunePartInfo(id);
      const stage = upgrades[id];
      const absent = id === 'nitro' && !hasNitro;
      const part = stage ? 'Stage ' + stage + ' ' + short[stage-1] : absent ? 'Not fitted' : 'Stock';
      labels.push(title + ' ' + part);
      return `<span data-kit="${id}" class="${stage ? 'is-fitted' : ''}">${ICON[icon]}<b>${stage ? 'S' + stage : absent ? '–' : '0'}</b></span>`;
    }).join('');
    row.setAttribute('aria-label', labels.join(', '));
  }

  releaseNotifications(reason) {
    let held = this.heldNotify.splice(0);
    // The finish ticket shows the level bar and the medal big: no second copy. Achievements, unlocks and the
    // run's highlights (held while driving) come in as notifications on the results screen.
    if (reason === 'finish') held = held.filter((ev) => !['levelUp', 'medal'].includes(ev.type));
    const achievements = held.filter((ev) => ev.type === 'achievement');
    const rest = held.filter((ev) => ev.type !== 'achievement');
    if (achievements.length > 1) {
      const xp = achievements.reduce((sum, ev) => sum + (Number.isFinite(ev.xp) ? ev.xp : 0), 0);
      this.notify({ type: 'achievement', title: `${achievements.length} achievements`, detail: achievements.slice(0, 2).map((ev) => ev.title).join(' · ') + (achievements.length > 2 ? ' …' : ''), xp });
    } else achievements.forEach((ev) => this.notify(ev));
    // At most two more cards: unlocks first, then highlights.
    rest.sort((a, b) => (a.type === 'unlock' ? -1 : 0) - (b.type === 'unlock' ? -1 : 0)).slice(0, 2).forEach((ev) => this.notify(ev));
  }

  setDebugVisible(visible) {
    this.debugVisible = Boolean(visible);
    this.debugEl.classList.toggle('is-on', this.debugVisible);
    if (this.debugVisible) this.debugEl.textContent = this.debugText;
  }

  later(fn, ms) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  // ---------------------------------------------------------------- progression & online: markup

  leaderboardTabsMarkup() {
    return this.rankedModes().map((m) => `
      <button type="button" role="tab" class="sdh-tab" data-act="lb-tab" data-tab="${esc(m.id)}" aria-selected="false" tabindex="-1" title="${esc(m.label)}">${esc(tabLabel(m))}</button>`).join('');
  }

  leaderboardMarkup() {
    const tabs = this.leaderboardTabsMarkup();
    return `
      <aside class="sdh-panel sdh-panel-sub" data-panel="leaderboard" aria-label="Leaderboard">
        <header class="sdh-panel-head sdh-panel-head-row">
          <button type="button" class="sdh-icon sdh-icon-plain" data-act="sub-back" aria-label="Back">${ICON.back}</button>
          <h2 class="sdh-title">Leaderboard</h2>
        </header>
        <div class="sdh-tabs" role="tablist" aria-label="Event">${tabs}</div>
        <div class="sdh-lb-window" role="group" aria-label="Period">
          <button type="button" class="sdh-subpill is-on" data-act="lb-window" data-window="all" aria-pressed="true">ALL TIME</button>
          <button type="button" class="sdh-subpill" data-act="lb-window" data-window="week" aria-pressed="false">THIS WEEK</button>
          <button type="button" class="sdh-subpill" data-act="lb-window" data-window="local" aria-pressed="false">LOCAL</button>
          <button type="button" class="sdh-subpill" data-act="lb-window" data-window="loaner" aria-pressed="false">WEEKLY LOANER</button>
          <button type="button" class="sdh-subpill" data-act="lb-near" aria-pressed="false">NEAR ME</button>
        </div>
        <div class="sdh-lb-status" role="status"></div>
        <ol class="sdh-lb-list"></ol>
        ${IS_CRAZY_BUILD && IS_CG_ADS ? '<div class="sdh-banner-slot sdh-banner-slot-wide" id="sd-banner-leaderboard" aria-label="Advertisement"></div>' : ''}
      </aside>`;
  }

  achievementsMarkup() {
    return `
      <aside class="sdh-panel sdh-panel-sub" data-panel="achievements" aria-label="Achievements">
        <header class="sdh-panel-head sdh-panel-head-row">
          <button type="button" class="sdh-icon sdh-icon-plain" data-act="sub-back" aria-label="Back">${ICON.back}</button>
          <h2 class="sdh-title">Challenges</h2>
          <span class="sdh-ach-summary">
            <span class="sdh-ach-ring" style="--p:0"><b class="sdh-ach-count sdh-num"></b></span>
            <span class="sdh-ach-xp-earned"><small>XP EARNED</small><b class="sdh-num" data-ach="xp">0</b></span>
          </span>
        </header>
        <div class="sdh-xp sdh-ach-bar" hidden><i></i></div>
        <nav class="sdh-award-tabs" role="tablist" aria-label="Challenge categories">${AWARD_TABS.map((t) => `
          <button type="button" class="sdh-award-tab" role="tab" data-act="award-tab" data-tab="${t.id}" aria-selected="${t.id === 'todo'}">${esc(t.label)}<em class="sdh-num" data-award-count="${t.id}"></em></button>`).join('')}
        </nav>
        <div class="sdh-awards"></div>
        <footer class="sdh-award-footer">
          <p class="sdh-award-tip" role="status"></p>
          <nav class="sdh-award-pages" aria-label="Challenge pages">
            <button type="button" class="sdh-icon" data-act="award-step" data-dir="-1" aria-label="Previous challenges">${ICON.chevronLeft}</button>
            <span aria-live="polite"></span>
            <button type="button" class="sdh-icon" data-act="award-step" data-dir="1" aria-label="Next challenges">${ICON.chevronRight}</button>
          </nav>
        </footer>
        ${IS_CRAZY_BUILD && IS_CG_ADS ? '<div class="sdh-banner-slot sdh-banner-slot-wide" id="sd-banner-awards" aria-label="Advertisement"></div>' : ''}
      </aside>`;
  }

  nameDialogMarkup() {
    return `
      <div class="sdh-dialog" aria-hidden="true">
        <form class="sdh-dialog-card" role="dialog" aria-modal="true" aria-labelledby="${this.uid}-name-title" novalidate>
          <div class="sdh-brand sdh-brand-menu"><span>SLOP DRIFT</span><small lang="hi">मसूरी</small></div>
          <h2 class="sdh-title" id="${this.uid}-name-title">Pick your driver name</h2>
          <p class="sdh-copy">Shown on leaderboards and above your car online. 2–16 characters: letters, digits, space, - and _.</p>
          <input class="sdh-name-input" type="text" maxlength="16" autocomplete="off" spellcheck="false" aria-label="Driver name">
          <div class="sdh-name-error" role="alert"></div>
          <div class="sdh-btn-row">
            <button type="button" class="sdh-btn" data-act="name-skip"><span>Skip</span></button>
            <button type="submit" class="sdh-btn sdh-btn-primary">${ICON.check}<span>Let’s drive</span></button>
          </div>
        </form>
      </div>`;
  }

  checkInDialogMarkup() {
    return `
      <div class="sdh-dialog sdh-checkin-dialog" aria-hidden="true" hidden>
        <div class="sdh-dialog-card sdh-checkin-card" role="dialog" aria-modal="true" aria-labelledby="${this.uid}-checkin-title">
          <div class="sdh-checkin-head">
            <div>
              <div class="sdh-eyebrow" data-checkin="cycle">COME BACK EVERY DAY</div>
              <h2 class="sdh-title" id="${this.uid}-checkin-title">Daily Rewards</h2>
            </div>
            <button type="button" class="sdh-icon sdh-icon-plain" data-act="checkin-close" aria-label="Close">✕</button>
          </div>
          <p class="sdh-checkin-sub" data-checkin="sub" aria-live="polite">Day 1 is ready!</p>
          <ol class="sdh-checkin-track" data-checkin="grid" aria-label="Seven-day rewards"></ol>
          <p class="sdh-checkin-grand" data-checkin="grand"></p>
          <div class="sdh-checkin-actions">
            <button type="button" class="sdh-btn sdh-btn-bonus" data-act="checkin-rescue" hidden>${ICON.play}<span>Restore streak</span></button>
            <button type="button" class="sdh-btn sdh-btn-primary sdh-checkin-claim" data-act="checkin-claim">${ICON.check}<span>Claim</span></button>
          </div>
        </div>
      </div>`;
  }

  /** Update the 7-day Daily Check-In chip and modal contents from Career.checkInStatus(). */
  setCheckIn(status, { rewardedReady = true, canAutoOpen = false } = {}) {
    this.checkin = status || null;
    this.checkInRewardedReady = Boolean(rewardedReady);
    this.checkInCanAutoOpen = Boolean(canAutoOpen);
    const chip = this.q('[data-act="open-checkin"]');
    const chipText = this.q('[data-checkin="chipText"]');
    const dot = this.q('[data-checkin="dot"]');
    if (chip && status) {
      const visible = canAutoOpen || status.claimedToday || status.day > 0;
      chip.hidden = !visible;
      chip.classList.toggle('is-claimed', !status.claimable);
      if (chipText) chipText.innerHTML = `DAY ${Number(status.currentDay)}${status.claimable ? '<span> READY</span>' : ''}`;
      if (dot) dot.hidden = !status.claimable;
    }
    if (this.checkinOpen) this.renderCheckInModal();
    this.maybeAutoOpenCheckIn();
  }

  maybeAutoOpenCheckIn() {
    if (
      !this.checkInAutoShown
      && !this.party
      && this.checkInCanAutoOpen
      && this.checkin?.claimable
      && !this.loadingActive
      && !this.adBlocking
      && !this.dialogOpen
      && !this.checkinOpen
      && this.screen === 'menu'
      && !this.sub
    ) {
      this.checkInAutoShown = true;
      this.openCheckIn();
    }
  }

  openCheckIn() {
    const dlg = this.q('.sdh-checkin-dialog');
    if (!dlg || !this.checkin) return;
    this.checkinOpen = true;
    dlg.hidden = false;
    dlg.classList.add('is-open');
    dlg.setAttribute('aria-hidden', 'false');
    this.renderCheckInModal();
    // While it shows "Next reward in 5h 12m", keep that countdown current.
    clearInterval(this.checkinTick);
    this.checkinTick = setInterval(() => { if (this.checkinOpen && this.checkin && !this.checkin.claimable) this.renderCheckInModal(); }, 30000);
    this.applyScreen();
    this.syncBanner();
    (this.q('[data-act="checkin-claim"]:not([hidden])') || this.q('[data-act="checkin-close"]'))?.focus?.();
  }

  /** One tap: claim today, let the tile stamp itself, then the window closes by itself. */
  claimCheckIn() {
    if (this.checkinClaiming || !this.checkin?.claimable) return;
    this.checkinClaiming = true;
    const card = this.q('.sdh-checkin-card');
    card?.classList.add('is-claiming');
    const day = this.checkin.currentDay;
    this.onCheckInClaim?.(false);
    this.q(`.sdh-cd[data-day="${day}"]`)?.classList.add('is-stamp');
    this.later(() => {
      this.checkinClaiming = false;
      card?.classList.remove('is-claiming');
      this.closeCheckIn();
    }, this.reducedMotion?.matches ? 300 : 1100);
  }

  closeCheckIn() {
    const dlg = this.q('.sdh-checkin-dialog');
    if (!dlg) return;
    clearInterval(this.checkinTick);
    this.checkinOpen = false;
    dlg.classList.remove('is-open');
    dlg.setAttribute('aria-hidden', 'true');
    dlg.hidden = true;
    this.applyScreen();
    this.syncBanner();
  }

  renderCheckInModal() {
    const s = this.checkin;
    if (!s) return;
    const cycleEl = this.q('[data-checkin="cycle"]');
    if (cycleEl) cycleEl.textContent = s.cycle > 1 ? `WEEK ${s.cycle} · COME BACK EVERY DAY` : 'COME BACK EVERY DAY';
    // One short line: what to do now, or when the next reward opens (days roll over at midnight UTC).
    const subEl = this.q('[data-checkin="sub"]');
    if (subEl) {
      subEl.classList.toggle('is-ready', Boolean(s.claimable));
      subEl.classList.toggle('is-broken', Boolean(s.streakBroken));
      subEl.textContent = s.streakBroken ? `Streak lost on day ${s.lostDay}. Restore it, or start again.`
        : s.claimable ? `Day ${s.currentDay} is ready!`
          : `Next reward in ${untilUtcMidnight()}`;
    }
    const grid = this.q('[data-checkin="grid"]');
    if (grid) {
      grid.innerHTML = (s.days || []).map((d) => {
        const state = d.claimed ? 'is-done' : d.active ? 'is-active' : 'is-next';
        const reward = d.day === 7
          ? `<span class="sdh-cd-art">${dailyArt(7)}</span><b class="sdh-num">${formatInt(d.credits)}</b><small>+ CAR</small>`
          : `<span class="sdh-cd-art">${dailyArt(d.day)}</span><b class="sdh-num">${formatInt(d.credits)}</b><small>CR</small>`;
        return `
          <li class="sdh-cd ${state}${d.day === 7 ? ' is-grand' : ''}" data-day="${d.day}" title="${esc(d.label)}: ${esc(d.detail)}" style="--i:${d.day - 1}">
            <span class="sdh-cd-day">${d.claimed ? ICON.check : `DAY ${d.day}`}</span>
            ${reward}
          </li>`;
      }).join('');
    }
    const grandEl = this.q('[data-checkin="grand"]');
    const grand = (s.days || []).find((d) => d.day === 7);
    if (grandEl) grandEl.innerHTML = grand ? `<b>DAY 7</b> ${esc(grand.detail)}` : '';
    const claimBtn = this.q('[data-act="checkin-claim"]');
    const rescueBtn = this.q('[data-act="checkin-rescue"]');
    if (claimBtn) {
      claimBtn.hidden = !s.claimable;
      const today = (s.days || []).find((d) => d.active);
      claimBtn.querySelector('span').textContent = today ? `Claim ${formatInt(today.credits)} CR` : 'Claim';
    }
    if (rescueBtn) {
      rescueBtn.hidden = !(s.streakBroken && this.checkInRewardedReady);
      rescueBtn.querySelector('span').textContent = this.profile?.rewardAccess === 'ad' ? 'Restore streak (Ad)' : 'Restore streak free';
    }
    // Nothing to claim (opened from the chip later): no buttons, only the countdown and the close cross.
    this.q('.sdh-checkin-actions')?.toggleAttribute('hidden', !s.claimable && !(rescueBtn && !rescueBtn.hidden));
  }

  /** @param {import('../core/contracts.js').RewardSummary|null} r */
  /**
   * Results, split by importance. tiles: medal, XP and credits (what the run paid). level: the XP bar.
   * banner: a new map or a rival result, only when there is one. details: everything else, folded away.
   */
  rewardsParts(r, modeId, { xpGain = 0, crGain = 0 } = {}) {
    const empty = { tiles: '', level: '', banner: '', details: '', detailCount: 0 };
    if (!r) return empty;
    const kind = MEDAL_TARGETS[modeId]?.kind || 'time';
    const tile = (cls, icon, value, label, extra = '') => `
      <div class="sdh-fin-tile ${cls}">${icon}<b class="sdh-num"${extra}>${value}</b><small>${label}</small></div>`;
    const tiles = [];
    if (r.medal?.tier) {
      const next = r.medal.next ? `Next ${esc(MEDAL_LABELS[r.medal.next.tier] || r.medal.next.tier)} ${formatTarget(kind, r.medal.next.target)}` : 'Top tier';
      tiles.push(`
      <div class="sdh-fin-tile is-medal is-${esc(r.medal.tier)}" title="${next}">${medalBadge(r.medal.tier)}<b>${esc((MEDAL_LABELS[r.medal.tier] || r.medal.tier).toUpperCase())}</b><small>${r.medal.isNew ? 'NEW MEDAL' : 'MEDAL'}</small></div>`);
    }
    tiles.push(tile('is-xp', '', `+${formatInt(xpGain)}`, 'XP', ` data-r="xp" data-count="${xpGain}"`));
    tiles.push(tile('is-cr', ICON.chai, `+${formatInt(crGain)}`, 'CHAI CREDITS', ` data-r="cr" data-count="${crGain}"`));
    const before = r.before || { level: 1, fraction: 0 };
    const after = r.after || before;
    const level = `
      <div class="sdh-xp-block${after.level > before.level ? ' has-levelup' : ''}">
        <div class="sdh-xp-head">
          <span class="sdh-lv-badge sdh-num" data-x="lv">${before.level}</span>
          <span class="sdh-xp-label">DRIVER LEVEL</span>
          <span class="sdh-levelup">LEVEL UP!</span>
        </div>
        <div class="sdh-xp sdh-xp-lg"><i style="transform:scaleX(${Math.max(0, Math.min(1, before.fraction || 0))})"></i></div>
      </div>`;
    const newMap = (r.unlocks || []).find((u) => u.slot === 'map');
    const rv = r.rival;
    const banner = newMap ? `
      <div class="sdh-fin-banner">
        <span><small>NEW MAP UNLOCKED</small><b>${esc(MAPS[newMap.id.slice(4)]?.label || newMap.label)}</b></span>
        <button type="button" class="sdh-fin-banner-go" data-act="goto-map" data-map="${esc(newMap.id.slice(4))}">${ICON.play}<span>DRIVE IT</span></button>
      </div>` : rv ? `
      <div class="sdh-fin-banner ${rv.won ? 'is-won' : 'is-lost'}">
        <span><small>${rv.won ? 'RIVAL BEATEN' : 'RIVAL WINS'}</small><b>${esc(rv.name)} · ${Math.abs(rv.gap).toFixed(2)} s</b></span>
        ${!rv.won ? `<button type="button" class="sdh-fin-banner-go" data-act="duel" data-rival="${esc(rv.id)}">${ICON.restart}<span>REMATCH</span></button>` : rv.next ? `<button type="button" class="sdh-fin-banner-go" data-act="duel" data-rival="${esc(rv.next.id)}">${ICON.play}<span>NEXT RIVAL</span></button>` : ''}
      </div>` : '';
    // Folded away: still there for players who want it, out of the way for everyone else.
    const details = [];
    const m = r.mastery;
    if (m) details.push(`<div class="sdh-mastery-row"><span><b>${esc(m.label)} mastery</b><small>${m.next ? `${formatInt(m.xp)} / ${formatInt(m.next)} XP to the next star` : 'Fully mastered'}</small></span>${masteryMarkup(m.stars)}${m.newStars ? '<span class="sdh-new">NEW STAR</span>' : ''}</div>`);
    if (r.daily?.completed) details.push(`<div class="sdh-daily-done">${ICON.check}<span>Daily challenge complete</span><span class="sdh-streak">${ICON.flame}<b class="sdh-num">${r.daily.streak}</b></span></div>`);
    const others = (r.unlocks || []).filter((u) => u !== newMap);
    if (others.length) details.push(`<div class="sdh-section-label">Unlocked</div><div class="sdh-chips">${others.map((u) => `<span class="sdh-chip is-unlock">${esc(u.label)}</span>`).join('')}</div>`);
    if ((r.achievements || []).length) {
      details.push(`<div class="sdh-section-label">Achievements</div><ul class="sdh-ach-list sdh-ach-compact">${r.achievements.map((a) => `
        <li class="is-unlocked"><span class="sdh-ach-icon">${ICON.medal}</span><span class="sdh-ach-main"><b>${esc(a.title)}</b></span><span class="sdh-ach-xp sdh-num">+${formatInt(a.xp)}</span></li>`).join('')}</ul>`);
    }
    return { tiles: `<div class="sdh-fin-tiles" style="--n:${tiles.length}">${tiles.join('')}</div>`, level, banner, details: details.join(''), detailCount: details.length };
  }

  /** Results screen: the daily challenge or streak and the closest unlock, so there is a reason to come back. */
  upNextMarkup(up) {
    if (!up) return '';
    const rows = [];
    const row = (icon, title, detail, act = '') => rows.push(act
      ? `<li><button type="button" class="sdh-upnext-row" data-act="${act}">${icon}<span><b>${title}</b><small>${detail}</small></span></button></li>`
      : `<li><div class="sdh-upnext-row">${icon}<span><b>${title}</b><small>${detail}</small></span></div></li>`);
    if (up.nextMap) {
      const m = up.nextMap;
      const detail = m.xpToGo > 0
        ? `Level ${m.level} · ${formatInt(m.xpToGo)} XP${m.cost > 0 ? ` + ${formatInt(m.cost)} CR` : ''}`
        : m.ready
          ? `Ready to unlock · ${formatInt(m.cost)} CR`
          : `Level ${m.level} met · ${formatInt(m.cost)} CR`;
      row(ICON.lock, `Next map: ${esc(m.label)}`, detail);
    }
    const daily = up.daily;
    if (daily && !daily.done) row(ICON.flame, 'Daily challenge', `${esc(daily.text)} · +${formatInt(daily.xp)} XP`, 'daily');
    else if (daily?.done) row(ICON.flame, `${daily.streak}-day streak`, 'Back tomorrow');
    const contract = (daily?.contracts || []).find((c) => !c.done);
    if (contract) row(ICON.check, esc(contract.text), `${formatContract(contract.progress)} / ${formatContract(contract.goal)}`);
    if (!up.nextMap && up.unlock) row(ICON.lock, `Next: ${esc(up.unlock.label)}`, `Level ${up.unlock.level} · ${formatInt(up.unlock.xpToGo)} XP to go`);
    // Two rows at most: the next map and today's goal.
    return rows.length ? `<div class="sdh-section-label">Up next</div><ul class="sdh-upnext">${rows.slice(0, 2).join('')}</ul>` : '';
  }

  animateRewards(r) {
    const block = this.q('.sdh-panel-finish .sdh-xp-block');
    const bar = block?.querySelector('.sdh-xp i');
    const lv = block?.querySelector('[data-x="lv"]');
    if (!bar || !lv) return;
    const before = r.before || { level: 1, fraction: 0 };
    const after = r.after || before;
    const levelUp = after.level > before.level;
    const to = Math.max(0, Math.min(1, after.fraction || 0));
    const from = Math.max(0, Math.min(1, before.fraction || 0));
    const finalState = () => {
      bar.style.transform = `scaleX(${to})`;
      lv.textContent = String(after.level);
      if (levelUp) block.classList.add('is-levelup');
    };
    if (this.reducedMotion?.matches || !bar.animate) {
      finalState();
      return;
    }
    const easing = 'cubic-bezier(.3,.7,.2,1)';
    const first = bar.animate([{ transform: `scaleX(${from})` }, { transform: `scaleX(${levelUp ? 1 : to})` }],
      { duration: levelUp ? 900 : 1100, delay: 450, easing, fill: 'forwards' });
    first.onfinish = () => {
      if (!levelUp) { finalState(); first.cancel(); return; }
      lv.textContent = String(after.level);
      block.classList.add('is-levelup');
      const second = bar.animate([{ transform: 'scaleX(0)' }, { transform: `scaleX(${to})` }], { duration: 800, delay: 250, easing, fill: 'forwards' });
      second.onfinish = () => { finalState(); first.cancel(); second.cancel(); };
    };
  }

  // ---------------------------------------------------------------- sub-panels

  rankedModes() {
    return this.modes.filter((m) => recordKind(m) !== 'none');
  }

  openSub(name, source = 'menu') {
    if (name === 'garage') {
      this.setHubTab('garage');
      return;
    }
    if (name === 'settings') {
      this.openSettings(source === 'pause' ? 'pause' : 'menu');
      return;
    }
    this.subSource = source;
    const sameSub = this.sub === name;
    this.sub = name;
    this.applyScreen(!sameSub);
  }

  closeSub() {
    const was = this.sub;
    if (!was) return;
    if (was === 'settings') {
      this.closeSettingsFromUi(false);
      return;
    }
    this.sub = null;
    if (this.screen === 'menu') {
      this.hubTab = this.lastMainTab || 'garage';
      this.applyScreen(false);
      return;
    }
    this.applyScreen(false);
    const opener = this.openPanel()?.querySelector(was === 'leaderboard'
      ? '[data-act="leaderboard"], [data-act="finish-leaderboard"]' : `[data-act="${was}"]`);
    opener?.focus({ preventScroll: true });
  }

  /** Shows the leaderboard on a tab and asks the game for its rows (onLeaderboardRequest). */
  openLeaderboard(modeId, source) {
    const ranked = this.rankedModes();
    const id = ranked.some((m) => m.id === modeId) ? modeId : ranked[0]?.id;
    if (!id) return;
    const src = source || (this.sub === 'leaderboard' ? this.subSource : (this.screen === 'finish' ? 'finish' : 'menu'));
    this.lbMode = id;
    this.syncLeaderboardWindow();
    for (const tab of this.el.querySelectorAll('[data-panel="leaderboard"] [role="tab"]')) {
      const on = tab.dataset.tab === id;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    this.renderLeaderboard();
    this.openSub('leaderboard', src);
    const now = performance.now();
    // openLeaderboard is often called twice for one click (by the button and by the game); ask once.
    if (this.lbRequested.mode !== id || now - this.lbRequested.at > 800) {
      this.lbRequested = { mode: id, at: now };
      this.onLeaderboardRequest(id);
    }
  }

  /** The map being driven: leaderboard medals and headings are for its tracks. */
  setMap(mapId) {
    this.mapId = mapId;
    this.el?.querySelectorAll?.('[data-act="paper-practice"]').forEach(b => { b.hidden = mapId !== 'paper'; });
    if (this.el) this.syncLightingPills();
    this.previewMapId = mapId;
    const hubMap = this.q('[data-hub="mapName"]');
    if (hubMap && MAPS[mapId]) hubMap.textContent = MAPS[mapId].label.toUpperCase();
    this.syncTitleBadges();
    this.renderMapStage();
    if (this.lbMode) this.renderLeaderboard();
  }

  /** Show a map in the Forza map explorer without leaving the current world. */
  previewMap(mapId) {
    if (!MAPS[mapId] || this.previewMapId === mapId) return;
    this.previewMapId = mapId;
    this.replayAnim(this.q('.sdh-forza-view'));
    this.renderMapStage();
  }

  setForzaView(view) {
    this.forzaView = view === 'drone' ? 'drone' : 'map';
    this.renderForzaMap();
    if (this.screen === 'menu' && !this.sub && this.hubTab === 'map' && (this.forzaView === 'drone' || this.previewMapId !== this.mapId)) {
      this.playMapClip();
    } else {
      this.pauseMapClip();
    }
    if (this.forzaView === 'map') this.drawOverviews();
  }

  /** Pick a stage in the Drive Now carousel. Locked stages can be viewed (what it takes to open them), not started. */
  selectForzaMode(modeId) {
    const map = MAPS[this.previewMapId] || MAPS[this.mapId];
    if (!map) return;
    if (map.id !== this.mapId) {
      (this.forzaRemote ??= {})[map.id] = modeId;
      this.renderForzaMap();
      return;
    }
    const mode = this.modes.find((m) => m.id === modeId);
    if (!mode) return;
    this.forzaModeId = modeId;
    const roadId = this.track?.routeRoads?.[mode.route];
    const road = this.track?.roads?.find((r) => r.id === roadId) || this.track?.roads?.[0];
    if (road) this.setActiveRoad(this.mapId === 'lunar' && mode.id === 'roam' ? null : road.id);
    this.renderForzaMap();
  }

  /** Stage arrows: step through the shown map's stages, wrapping around. */
  stepForzaMode(delta) {
    const map = MAPS[this.previewMapId] || MAPS[this.mapId];
    const here = map?.id === this.mapId;
    const modes = here && this.modes.length
      ? this.modes
      : modesForWorld({config:map.config,routes:Object.fromEntries((map.routes||[]).map(id=>[id,true]))});
    const stages = modes.filter((m) => m.id !== 'roam');
    if (stages.length < 2) return;
    const current = here ? this.forzaModeId : this.forzaRemote?.[map.id];
    const idx = Math.max(0, stages.findIndex((m) => m.id === current));
    this.selectForzaMode(stages[(idx + delta + stages.length) % stages.length].id);
  }

  /** One lap of a stage's road, from the loaded map's road data (world units are metres). */
  stageLengthKm(mode) {
    const road = this.stageRoad(mode);
    if (!road || road.points.length < 4) return null;
    const p = road.points;
    let d = 0;
    for (let i = 2; i < p.length; i += 2) d += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    if (road.closed) d += Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]);
    return d / 1000;
  }

  stageRoad(mode) {
    const roadId = this.track?.routeRoads?.[mode?.route];
    return this.track?.roads?.find((r) => r.id === roadId) || null;
  }

  /** The stage's road drawn big for the Drive Now route view: start ring, chequered finish, draws itself in. */
  stageRouteSvg(mode) {
    const road = this.stageRoad(mode);
    if (!road || road.points.length < 4) return '';
    const pts = road.points;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
      minZ = Math.min(minZ, pts[i + 1]); maxZ = Math.max(maxZ, pts[i + 1]);
    }
    const W = 400; const H = 300; const pad = 26;
    const k = Math.min((W - pad * 2) / Math.max(1, maxX - minX), (H - pad * 2) / Math.max(1, maxZ - minZ));
    const ox = (W - (maxX - minX) * k) / 2; const oz = (H - (maxZ - minZ) * k) / 2;
    const step = Math.max(1, Math.floor(pts.length / 2 / 240)) * 2;
    const xy = [];
    for (let i = 0; i < pts.length; i += step) xy.push([ox + (pts[i] - minX) * k, oz + (pts[i + 1] - minZ) * k]);
    const last = [ox + (pts[pts.length - 2] - minX) * k, oz + (pts[pts.length - 1] - minZ) * k];
    xy.push(road.closed ? xy[0] : last);
    const d = `M${xy.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
    const [sx, sy] = xy[0];
    const [fx, fy] = road.closed ? xy[0] : last;
    const flag = `<g class="sdh-rt-flag" transform="translate(${(fx - 9).toFixed(1)} ${(fy - 26).toFixed(1)})">
        <rect width="18" height="18" rx="3" fill="#fff"/>
        <path d="M2 2h4.7v4.7H2zM11.3 2H16v4.7h-4.7zM6.7 6.7h4.6v4.6H6.7zM2 11.3h4.7V16H2zM11.3 11.3H16V16h-4.7z" fill="#111"/>
      </g>`;
    return `<svg class="sdh-route-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-label="${esc(mode.label)} route">
      <path d="${d}" class="sdh-rt-shadow"/>
      <path d="${d}" class="sdh-rt-line" pathLength="1"/>
      <circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="7" class="sdh-rt-start"/>
      ${flag}
    </svg>`;
  }

  /** Region stars (0-3): the share of the region's tracks with a medal. */
  regionStars(map) {
    const modes = map.id === 'apex'
      ? modesForWorld({config:map.config,routes:Object.fromEntries((map.routes||[]).map(id=>[id,true]))}).filter((m) => m.laps > 0)
      : MODES.filter((m) => (map.routes || []).includes(m.route));
    const ids = modes.map((m) => m.id).filter((id) => id !== 'roam');
    const won = ids.filter((id) => this.profile?.medals?.[trackKey(map.id, id)]).length;
    return won ? Math.max(1, Math.round((3 * won) / ids.length)) : 0;
  }

  /** Track lock (meta/trackLock.js) for the loaded map; the APEX park keeps its own session structure. */
  trackOpen(modeId) {
    if (this.mapId === 'apex') return true;
    if (modeId === 'roam') return isRoamOpen(this.modes, this.records, this.profile?.freeRoamUsed?.[this.mapId]);
    return isTrackOpen(this.modes, this.records, modeId);
  }

  /** The car that will race (trial car first), for its class rank. */
  raceCarInfo() {
    const id = this.garage?.trialCar || this.garage?.selected?.car || 'hatch';
    return effectiveClassInfo(getCar(id), this.garageCarEntry(id)?.upgrades || this.garage?.carUpgrades?.[id] || null);
  }

  /** Time limits scale with the car's class rank (catalog.carTimeFactor). */
  carRank() {
    return this.raceCarInfo().rank;
  }

  carClassCode() {
    return this.raceCarInfo().code;
  }

  /** Paint the Forza-style Mountain Map & Event Chooser stage. */
  renderMapStage() {
    this.renderForzaMap();
  }

  stepRegion(direction, focused = null) {
    // The active map and unlocked maps come first, regardless of career order.
    const cards = [...this.el.querySelectorAll('.sdh-forza-region')].sort((a, b) => a.style.order - b.style.order);
    const index = cards.findIndex(card => focused ? card === focused : card.classList.contains('is-current'));
    const next = cards[(index + direction + cards.length) % cards.length];
    if (!next) return;
    if (focused) next.focus({ preventScroll: true });
    this.previewMap(next.dataset.map);
  }

  renderForzaMap() {
    const map = MAPS[this.previewMapId] || MAPS[this.mapId];
    if (!map || !this.el) return;
    const here = map.id === this.mapId;
    const goalsEl = this.q('[data-forza="goals"]');
    if (goalsEl) goalsEl.hidden = !here || goalsEl.dataset.empty === '1' || !goalsEl.innerHTML;
    const shot = this.q('.sdh-map-shot');
    if (shot) {
      const src = map.preview || '';
      if (shot.getAttribute('src') !== src) {
        if (src) shot.src = src;
        else shot.removeAttribute('src');
        if (shot.animate && !this.reducedMotion?.matches) {
          shot.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
        }
      }
      shot.alt = map.previewAlt || `${map.label} from above`;
    }
    const bg = this.q('.sdh-forza-bgimg');
    // Bloodmoon Crimson's still is pixel art: scaled smoothly to fill the screen it turns to blur.
    for (const img of [shot, bg]) if (img) img.style.imageRendering = map.id === 'pixel' ? 'pixelated' : '';
    if (bg && (map.preview || '') !== (bg.getAttribute('src') || '')) {
      if (map.preview) bg.src = map.preview;
      else bg.removeAttribute('src');
    }
    // The still is the poster and the fallback; the flyover fades in over it once it can play.
    const clip = this.q('.sdh-map-clip');
    if (clip) {
      if (map.preview) clip.setAttribute('poster', map.preview);
      else clip.removeAttribute('poster');
      if (map.clip && !this.reducedMotion?.matches && this.screen === 'menu' && !this.sub && this.hubTab === 'map' && (this.forzaView === 'drone' || !here)) {
        this.playMapClip();
      } else {
        this.pauseMapClip();
        clip.classList.remove('is-on');
      }
    }
    const status = this.q('.sdh-map-stage-status');
    if (status) {
      status.textContent = here ? 'ACTIVE REGION' : 'REMOTE PREVIEW';
      status.classList.toggle('is-here', here);
    }
    const nameEl = this.q('.sdh-map-stage-name');
    if (nameEl) nameEl.textContent = map.label;
    const tagEl = this.q('.sdh-map-stage-tag');
    const chipsEl = this.q('.sdh-map-stage-chips');
    if (chipsEl) {
      chipsEl.innerHTML = [
        `<li class="sdh-map-chip is-count">${this.eventCount(map)} events</li>`,
        ...(map.highlights || []).map((text) => `<li class="sdh-map-chip">${esc(localizeUnits(text, this.settings.units))}</li>`),
      ].join('');
    }
    let lockedMaps = 0;
    for (const tab of this.el.querySelectorAll('.sdh-forza-region')) {
      const id = tab.dataset.map;
      const mapState = this.garage?.maps?.[id];
      const mapUnlocked = mapState?.unlocked ?? (id === DEFAULT_MAP);
      const mapLv = mapState?.level || MAP_UNLOCKS[id]?.level || 1;
      const mapCost = mapState?.cost ?? MAP_UNLOCKS[id]?.cost ?? 0;
      // Grid order: the map you are on, other open maps, the "Locked" heading, then locked maps by level.
      const open = mapUnlocked || id === this.mapId;
      tab.style.order = id === this.mapId ? '1' : open ? '2' : String(100 + mapLv);
      if (!open) lockedMaps += 1;
      const on = id === map.id;
      tab.setAttribute('aria-pressed', String(on));
      tab.classList.toggle('is-current', on);
      tab.classList.toggle('is-locked', !mapUnlocked && id !== this.mapId);
      const badge = tab.querySelector('[data-fmap-badge]');
      if (badge) {
        const locked = !mapUnlocked && id !== this.mapId;
        const stars = locked ? 0 : this.regionStars(MAPS[id]);
        const shortCost = mapCost >= 1000 ? `${+(mapCost / 1000).toFixed(1)}K` : mapCost;
        const costTag = mapCost > 0 ? ` · ${shortCost} CR` : '';
        const ready = locked && Boolean(mapState?.canBuy);
        badge.innerHTML = locked
          ? ready
            ? `${ICON.lock}UNLOCK · ${shortCost} CR`
            : `${ICON.lock}LV ${mapLv}${costTag}`
          : `<span class="sdh-stars" aria-label="${stars} of 3 stars">${'<i class="is-on">★</i>'.repeat(stars)}${'<i>★</i>'.repeat(3 - stars)}</span>`;
        badge.classList.toggle('is-loaded', id === this.mapId);
        badge.classList.toggle('is-locked', locked && !ready);
        badge.classList.toggle('is-ready', ready);
      }
    }
    const lockedHead = this.q('.sdh-region-group[data-group="locked"]');
    if (lockedHead) lockedHead.hidden = lockedMaps === 0;
    if (this.hubTab === 'map') revealInStrip(this.q('.sdh-forza-region.is-current'));

    // View toggle: the drawn route needs the loaded map's roads; other regions show their flyover.
    const showDrone = !here || this.forzaView === 'drone';
    const routeEl = this.q('[data-forza="route"]');
    const droneEl = this.q('.sdh-forza-drone');
    if (routeEl) routeEl.hidden = showDrone;
    if (droneEl) droneEl.hidden = !showDrone;
    for (const btn of this.el.querySelectorAll('[data-act="forza-view"]')) {
      const fview = btn.dataset.fview;
      btn.disabled = !here && fview === 'map';
      btn.classList.toggle('is-on', showDrone ? fview === 'drone' : fview === 'map');
    }

    // Active car reminder pill.
    const car = getCar(this.selectedCarId());
    const carPill = this.q('[data-forza="activeCar"]');
    if (carPill && car) carPill.textContent = `${car.label.toUpperCase()} · ${car.classCode || ''}`;

    // Stages of the shown map, one at a time (‹ STAGE 2 • NAME ›). Free roam has its own button.
    const mapModes = here && this.modes.length
      ? this.modes
      : modesForWorld({config:map.config,routes:Object.fromEntries((map.routes||[]).map(id=>[id,true]))});
    const stages = mapModes.filter((m) => m.id !== 'roam');
    if (tagEl) tagEl.innerHTML = `${esc(map.tagline || '')} <i>//</i> <b class="sdh-num">${stages.length}</b> ${stages.length === 1 ? 'STAGE' : 'STAGES'}`;
    const finished = (m) => here && isTrackFinished(this.records[m.id]);
    const openStage = (m) => !here || this.trackOpen(m.id);
    let pickId = here ? this.forzaModeId : this.forzaRemote?.[map.id];
    if (!stages.some((m) => m.id === pickId)) {
      // Land on the next goal: the first open stage not finished yet.
      pickId = (stages.find((m) => openStage(m) && !finished(m)) || firstTrack(stages) || stages[0])?.id;
      if (here) this.forzaModeId = pickId;
      else (this.forzaRemote ??= {})[map.id] = pickId;
    }
    const pickIdx = Math.max(0, stages.findIndex((m) => m.id === pickId));
    const pick = stages[pickIdx] || null;
    const pickOpen = Boolean(pick && openStage(pick));
    const pickKind = pick ? recordKind(pick) : 'none';
    const pickKey = pick ? trackKey(map.id, pick.id) : '';
    const plate = this.q('[data-forza="plate"]');
    if (plate) {
      const html = pick
        ? `<span class="sdh-sp-num">STAGE ${pickIdx + 1}</span><i aria-hidden="true">•</i><b>${esc(pick.label)}</b>${pickOpen ? '' : `<span class="sdh-sp-lock">${ICON.lock}</span>`}`
        : '<b>NO STAGES</b>';
      if (plate.innerHTML !== html) {
        plate.innerHTML = html;
        this.replayAnim(plate, 'is-swap');
      }
      plate.classList.toggle('is-locked', !pickOpen);
    }
    for (const btn of this.el.querySelectorAll('[data-act="forza-step"]')) btn.disabled = stages.length < 2;
    const pipsEl = this.q('[data-forza="pips"]');
    if (pipsEl) {
      pipsEl.innerHTML = stages.map((m, i) => {
        const cls = [i === pickIdx ? 'is-on' : '', finished(m) ? 'is-done' : '', openStage(m) ? '' : 'is-locked'].filter(Boolean).join(' ');
        return `<button type="button" class="sdh-stage-pip ${cls}" data-act="forza-select-mode" data-fmode="${esc(m.id)}" aria-label="Stage ${i + 1}: ${esc(m.label)}" aria-pressed="${i === pickIdx}"></button>`;
      }).join('');
    }
    const mapGate = this.garage?.maps?.[map.id];
    const mapOwned = mapGate?.unlocked ?? (map.id === DEFAULT_MAP);
    const driverLv = this.garage?.level ?? this.profile?.level?.level ?? 1;
    const reqLv = mapGate?.level || MAP_UNLOCKS[map.id]?.level || 2;
    const reqCost = mapGate?.cost ?? MAP_UNLOCKS[map.id]?.cost ?? 0;
    const canBuyMap = Boolean(mapGate?.canBuy);
    const rowsEl = this.q('[data-forza="rows"]');
    if (rowsEl) {
      const rows = [];
      if (pick) {
        const cat = eventCategoryBadge(pick);
        const targets = medalTargets(pickKey);
        const limit = raceTimeLimitFor(pickKey, this.carRank());
        const km = here ? this.stageLengthKm(pick) : null;
        const rec = here ? this.records[pick.id] : null;
        const best = pickKind === 'time' && Number.isFinite(rec?.time) ? formatTime(rec.time)
          : pickKind === 'score' && Number.isFinite(rec?.score) ? `${formatInt(rec.score)} pts` : '—';
        rows.push(`<div class="sdh-sr-type"><dt>${ICON.flag}</dt><dd><span class="sdh-fe-cat ${cat.cls}">${esc(cat.tag)}</span>${esc(pickKind === 'score' ? 'DRIFT EVENT' : 'RACE EVENT')}</dd></div>`);
        const tod = stageTimeOfDay(map.id, pick.id, (!here && map.defaultTimeOfDay) || this.settings?.timeOfDay);
        if (tod) rows.push(`<div class="sdh-sr-tod"><dt>TIME OF DAY</dt><dd>${todIcon(tod)}${TOD_LABEL[tod]}</dd></div>`);
        if (km) rows.push(`<div><dt>LENGTH</dt><dd class="sdh-num">${distanceLabel(km * 1000, this.settings.units)}${pick.laps > 1 ? ` <small>× ${pick.laps} LAPS</small>` : ''}</dd></div>`);
        if (targets?.gold != null) rows.push(`<div><dt>TARGET</dt><dd class="sdh-num">${esc(formatTarget(targets.kind, targets.gold))}</dd></div>`);
        if (limit) rows.push(`<div><dt>TIME LIMIT</dt><dd class="sdh-num">${Math.floor(limit / 60)}:${String(limit % 60).padStart(2, '0')} <small>${esc(this.carClassCode())}</small></dd></div>`);
        if (!pickOpen) rows.push(`<div class="sdh-sr-lock"><dt>${ICON.lock}</dt><dd>FINISH ${esc((trackBefore(mapModes, pick.id)?.label || 'the stage before').toUpperCase())} TO UNLOCK</dd></div>`);
        else if (here && pickKind !== 'none') rows.push(`<div><dt>YOUR BEST</dt><dd class="sdh-num">${esc(best)}</dd></div>`);
        else if (!here) rows.push(`<div class="sdh-sr-lock"><dt>${mapOwned ? ICON.map : ICON.lock}</dt><dd>${mapOwned ? `TRAVEL TO ${esc(map.label.toUpperCase())} TO RACE` : `UNLOCK AT ${esc((mapGate?.requirement || `Level ${reqLv}`).toUpperCase())}`}</dd></div>`);
      }
      rowsEl.innerHTML = rows.join('');
    }
    const medalsEl = this.q('[data-forza="medals"]');
    if (medalsEl) {
      const targets = pick ? medalTargets(pickKey) : null;
      const tiers = targets ? MEDAL_TIERS.filter((t) => t !== 'author' && Number.isFinite(targets[t])) : [];
      const got = here && pick ? this.medals[pick.id]?.medal : null;
      const gotIdx = got ? MEDAL_TIERS.indexOf(got) : -1;
      medalsEl.innerHTML = tiers.length ? `
        <span class="sdh-section-label">MEDAL REWARDS</span>
        <div class="sdh-sm-row">${tiers.map((t) => `
          <div class="sdh-sm-medal is-${t}${gotIdx >= MEDAL_TIERS.indexOf(t) ? ' is-won' : ''}">
            <span class="sdh-sm-coin" aria-hidden="true">★</span>
            <b class="sdh-num">${esc(formatTarget(targets.kind, targets[t]))}${targets.kind === 'score' && t === 'gold' ? '+' : ''}</b>
            <small>${esc(MEDAL_LABELS[t] || t)}</small>
          </div>`).join('')}</div>` : '';
      medalsEl.hidden = !tiers.length;
    }
    if (routeEl && !showDrone) {
      const svg = pick ? this.stageRouteSvg(pick) : '';
      if (routeEl.dataset.route !== `${pick?.route}`) {
        routeEl.innerHTML = svg || `<p class="sdh-td-note">Route map loads with ${esc(map.label)}.</p>`;
        routeEl.dataset.route = `${pick?.route}`;
      }
    }
    const startBtn = this.q('.sdh-forza-start');
    const startLbl = this.q('[data-forza="startLabel"]');
    const roamBtn = this.q('.sdh-forza-roam');
    const buyBtn = this.q('.sdh-map-buy');
    const go = this.q('.sdh-map-go');
    if (startBtn) {
      startBtn.hidden = !here;
      startBtn.disabled = !pickOpen;
    }
    if (roamBtn) {
      roamBtn.hidden = !here;
      const roamOk = this.trackOpen('roam');
      roamBtn.disabled = !roamOk;
      roamBtn.title = roamOk ? '' : `Finish every track on ${map.label} to open free roam`;
      const roamTag = !roamOk ? 'LOCKED' : !allTracksFinished(mapModes, this.records) ? '1 FREE RUN' : '';
      roamBtn.querySelector('span').innerHTML = `FREE ROAM${roamTag ? `<small>${roamTag}</small>` : ''}`;
    }
    if (startLbl) startLbl.textContent = pickOpen ? 'DRIVE STAGE' : 'LOCKED';
    if (buyBtn) {
      const showBuy = !mapOwned && !here;
      buyBtn.hidden = !showBuy;
      if (showBuy) {
        buyBtn.disabled = !canBuyMap;
        buyBtn.innerHTML = canBuyMap
          ? `${ICON.map}<span>UNLOCK · ${formatInt(reqCost)} CR</span>`
          : driverLv < reqLv
            ? `${ICON.lock}<span>LV ${esc(reqLv)} + ${formatInt(reqCost)} CR TO UNLOCK</span>`
            : `${ICON.lock}<span>NEED ${formatInt(reqCost)} CR TO UNLOCK</span>`;
      }
    }
    if (go) {
      go.hidden = here || !mapOwned;
      go.disabled = !mapOwned;
      go.innerHTML = `${ICON.car}<span>TRAVEL &amp; LOAD ${esc(map.label.toUpperCase())}</span>`;
    }
  }

  /** Start the homepage flyover, loading it only when the picker is actually shown. */
  playMapClip() {
    const clip = this.q('.sdh-map-clip');
    if (!clip || this.reducedMotion?.matches) return;
    const map = MAPS[this.previewMapId] || MAPS[this.mapId];
    if (!map?.clip) return;
    if (clip.getAttribute('src') !== map.clip) {
      clip.classList.remove('is-on');
      clip.src = map.clip;
    }
    const playing = clip.play?.();
    if (playing?.catch) playing.catch(() => {});
  }

  pauseMapClip() {
    const clip = this.q('.sdh-map-clip');
    if (clip && !clip.paused) clip.pause();
  }

  /** @param {{status:'loading'|'online'|'local'|'error', entries: import('../core/contracts.js').LeaderboardEntry[]}} data */
  setLoanerResult(message) {
    const row = this.q('[data-loaner-result]');
    if (row) row.textContent = 'Weekly loaner · ' + message;
  }

  syncLeaderboardWindow() {
    for (const btn of this.el.querySelectorAll('[data-act="lb-window"]')) {
      const on = btn.dataset.window === this.lbWindow;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  setLeaderboard(modeId, data) {
    this.leaderboards[modeId] = data || { status: 'loading', entries: [] };
    if (modeId === this.lbMode) this.renderLeaderboard();
  }

  renderLeaderboard() {
    const id = this.lbMode;
    const data = this.leaderboards[id] || { status: 'loading', entries: [] };
    const status = this.q('.sdh-lb-status');
    const list = this.q('.sdh-lb-list');
    const kind = data.event?.kind || MEDAL_TARGETS[id]?.kind || (recordKind(this.modes.find((m) => m.id === id)) === 'score' ? 'score' : 'time');
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const mapLabel = MAPS[this.mapId]?.label;
    const msg = {
      loading: 'Loading…',
      online: `${mapLabel ? `${esc(mapLabel)} · ` : ''}${data.window === 'week' ? 'Online · Monday 00:00 UTC reset · No ghosts' : 'Online · All time'} · ${entries.length} ${entries.length === 1 ? 'driver' : 'drivers'}`,
      loaner: data.event ? `<b>${esc(data.event.label)} · ${data.shared ? 'Shared test board' : data.offline ? 'Offline · Local prototype' : 'Local prototype'}</b>
        <br>${esc(data.event.rule)} · Stock Rally Hatch · Auto · Balanced · ABS and drift assist · No resets, off-road or wrong way
        <br>${kind === 'score' ? 'Highest replay combo · Hold a clean exit for 0.7 s' : 'Lowest time to 0.01 s'} · Earliest tie wins
        <br>Monday 00:00 UTC reset · ${data.shared ? 'Local server' : 'This browser only'} · No XP or PBs
        ${data.rival ? '<br>Beat ' + esc(data.rival.name) + ' · ' + (kind === 'score' ? formatInt(data.rival.score) + ' pts' : formatTime(data.rival.time)) : ''}
        <br><button type="button" class="sdh-btn" data-act="lb-loaner" data-key="${esc(data.event.key)}">Race loaner</button>` : '',
      local: data.explicit ? 'Local only · All time · This browser' : `<b>Local only · All time.</b> This browser’s runs. ${data.configured ? 'Online standings unavailable.' : 'No online board configured.'}`,
      error: '<b>Couldn’t reach the leaderboard.</b> Check your connection and try again.',
    }[data.status] || '';
    status.innerHTML = msg;
    status.className = `sdh-lb-status is-${esc(data.status)}`;
    if (!entries.length) {
      list.innerHTML = data.status === 'loading' ? '' : '<li class="sdh-lb-empty">No runs yet. Set the first one.</li>';
      return;
    }
    let visible = entries;
    if (this.lbNearMe) {
      const meIdx = entries.findIndex((e) => e.isMe);
      if (meIdx >= 0) visible = entries.slice(Math.max(0, meIdx - 4), meIdx + 5);
    }
    list.innerHTML = visible.map((e) => {
      const value = kind === 'score' ? e.score : e.time;
      const shown = kind === 'score' ? formatInt(value) : formatTime(value);
      return `
        <li class="sdh-lb-row${e.isMe ? ' is-me' : ''}">
          <span class="sdh-lb-rank sdh-num">${esc(e.rank)}</span>
          <span class="sdh-lb-name"><b>${esc(e.name)}</b>${e.isMe ? '<em>you</em>' : ''}<small>Lv ${esc(e.level)}</small></span>
          ${data.event ? '' : medalBadge(medalFor(id, value, this.mapId))}
          <span class="sdh-lb-value sdh-num">${shown}</span>
          ${data.event && e.hasGhost ? `<button type="button" class="sdh-icon sdh-icon-sm" data-act="watch-loaner" data-key="${esc(data.event.key)}" data-player="${esc(e.playerId)}" aria-label="Watch weekly replay">${ICON.camera}</button>` :
            e.hasGhost ? `<button type="button" class="sdh-icon sdh-icon-sm" data-act="lb-watch" data-lb-mode="${esc(id)}" data-player="${esc(e.playerId)}" data-name="${esc(e.name)}" aria-label="Watch ${esc(e.name)}’s run" title="Watch replay">${ICON.camera}</button>` : ''}
          ${!data.event && e.hasGhost ? `<button type="button" class="sdh-icon sdh-icon-sm" data-act="lb-ghost" data-lb-mode="${esc(id)}" data-player="${esc(e.playerId)}" aria-label="Race ${esc(e.name)}’s ghost" title="Race ghost">${ICON.ghost}</button>` : '<span class="sdh-icon-sm" aria-hidden="true"></span>'}
        </li>`;
    }).join('');
  }

  /** @param {{id:string,title:string,description:string,xp:number,unlocked:boolean,at:(number|null)}[]} list */
  setAchievements(list) {
    this.achievements = Array.isArray(list) ? list : [];
    const done = this.achievements.filter((a) => a.unlocked);
    const total = this.achievements.length;
    this.q('.sdh-ach-count').innerHTML = `${done.length}<small>/${total}</small>`;
    this.q('.sdh-ach-ring')?.style.setProperty('--p', String(total ? done.length / total : 0));
    const xp = this.q('[data-ach="xp"]');
    if (xp) xp.textContent = formatInt(done.reduce((sum, a) => sum + (a.xp || 0), 0));
    for (const tab of AWARD_TABS) {
      const n = tab.id === 'todo' ? total - done.length
        : tab.id === 'done' ? done.length
          : this.achievements.filter((a) => a.group === tab.id && !a.unlocked).length;
      const el = this.q(`[data-award-count="${tab.id}"]`);
      if (el) el.textContent = n ? String(n) : '';
    }
    this.renderAwards();
  }

  // Keep the instructions outside the grid so opening a challenge never
  // moves the other buttons or changes the current page.
  showAwardHint(button = null) {
    const previous = this.q('.sdh-award-btn[aria-pressed="true"]');
    previous?.setAttribute('aria-pressed', 'false');
    button?.setAttribute('aria-pressed', 'true');
    const tip = this.q('.sdh-award-tip');
    tip.textContent = localizeUnits(button?.dataset.description, this.settings.units) || 'Select a challenge to see how to earn it.';
    tip.classList.toggle('is-active', Boolean(button));
  }

  pageAwards(delta = 0) {
    const box = this.q('.sdh-awards');
    if (!box?.clientHeight) return;
    const nav = this.q('.sdh-award-pages');
    const cards = Array.from(box.querySelectorAll('.sdh-award'));
    const css = getComputedStyle(box);
    const minWidth = parseFloat(css.getPropertyValue('--award-width'));
    const minHeight = parseFloat(css.getPropertyValue('--award-height'));
    const gap = parseFloat(css.getPropertyValue('--award-gap'));
    const columns = Math.max(1, Math.floor((box.clientWidth + gap) / (minWidth + gap)));
    const rows = Math.max(1, Math.floor((box.clientHeight + gap) / (minHeight + gap)));
    const size = columns * rows;
    const selected = cards.findIndex(card => card.querySelector('[aria-pressed="true"]'));
    const first = selected < 0 ? this.awardStart || 0 : selected;
    const { page, pages, start } = itemPage(cards.length, size, first, delta);
    if (delta) this.showAwardHint();
    this.awardStart = start;
    box.style.setProperty('--award-columns', columns);
    box.style.setProperty('--award-rows', rows);
    cards.forEach((card, i) => { card.hidden = Math.floor(i / size) !== page; });
    nav.querySelector('span').textContent = `${page + 1} / ${pages}`;
    for (const btn of nav.querySelectorAll('button')) btn.disabled = pages <= 1;
  }

  /** Show one challenge tab (AWARD_TABS). */
  renderAwards(tab = this.awardTab || 'todo') {
    this.awardTab = tab;
    for (const btn of this.el.querySelectorAll('[data-act="award-tab"]')) {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', String(on));
    }
    const box = this.q('[data-panel="achievements"] .sdh-awards');
    if (box) {
      box.innerHTML = awardsMarkup(this.achievements, tab);
      box.scrollTop = 0;
      this.awardStart = 0;
      this.showAwardHint();
      this.pageAwards();
    }
  }

  /** @param {{items:Array, selected:{paint:string, rim:string, number:string, neon?:string, car?:string}, favorites?:string[]}} garage */
  setGarage(garage) {
    this.garage = garage || { items: [], selected: {}, favorites: [] };
    const activeCar = this.garage.trialCar || this.garage.selected?.car || 'hatch';
    if (!this.previewCarId || !CARS.some((c) => c.id === this.previewCarId) || !this.isGarageShowcaseActive() || this.lastActiveCar !== activeCar) {
      this.previewCarId = activeCar;
    }
    this.lastActiveCar = activeCar;
    const items = this.garage.items || [];
    const sel = this.garage.selected || {};
    const metalTags = new Set(['BRUSHED', 'CHROME', 'FACTORY', 'HERITAGE', 'LEGEND']);
    for (const slot of ['paint', 'rim', 'neon', 'smoke']) {
      const grid = this.q(`[data-slot-grid="${slot}"]`);
      if (!grid) continue;
      const list = items.filter((it) => {
        if (it.slot !== slot) return false;
        if (slot !== 'paint' || this.wrapCategory === 'all') return true;
        if (this.wrapCategory === 'METAL') return metalTags.has(it.finishTag);
        return it.finishTag === this.wrapCategory;
      });
      // Car changes leave most of this DOM intact, especially the detailed rim SVGs.
      const key = JSON.stringify([sel[slot], slot === 'paint' && this.garage.trialPaint,
        list.map(it => [it.value, it.unlocked, it.requirement])]);
      if (this.trayKeys[slot] === key) continue;
      this.trayKeys[slot] = key;
      grid.innerHTML = list.map((it) => {
        const on = (slot === 'paint' ? (this.garage.trialPaint || sel[slot]) : sel[slot]) === it.value;
        const locked = !it.unlocked;
        const previewSel = slot === 'paint' && locked && this.selectedLockedPaint === it.value;
        const color = Number.isFinite(it.color) ? hex(it.color) : 'transparent';
        const altColor = Number.isFinite(it.altColor) ? hex(it.altColor) : color;
        const isSkin = slot === 'paint';
        const isRim = slot === 'rim';
        const hasRimImg = isRim && Boolean(it.rimUrl);
        const swatchKind = isSkin
          ? ' is-skin'
          : isRim
            ? ` is-rim${hasRimImg ? ' has-rim-img' : ''}`
            : slot === 'neon'
              ? (it.value === 'rainbow' ? ' is-neon is-rainbow' : it.value === 'off' ? ' is-neon is-off' : it.altColor != null ? ` is-neon is-dual${it.strobe ? ' is-strobe' : ''}` : ` is-neon${it.pulse ? ' is-pulse' : ''}`)
              : '';
        const flop = Number.isFinite(it.flopColor) ? hex(it.flopColor) : color;
        const crevice = Number.isFinite(it.creviceColor) ? hex(it.creviceColor) : color;
        const skinGrad = isSkin ? `;background-image:linear-gradient(125deg,${crevice} 0%,${color} 52%,${flop} 100%)` : '';
        const tile = TILES[`${slot}:${it.value}`];
        const art = tile === undefined ? '' : `<i class="sdh-swatch-art" aria-hidden="true" style="background-size:${SIDE * 100}% ${SIDE * 100}%;background-position:${(tile % SIDE) * 100 / (SIDE - 1)}% ${Math.floor(tile / SIDE) * 100 / (SIDE - 1)}%"></i>`;
        const rimSvg = isRim
          ? rimShowcaseSvg(it.spokeStyle, color, { className: hasRimImg ? 'sdh-rim-svg sdh-rim-svg-badge' : 'sdh-rim-svg sdh-rim-svg-full', centerLock: Boolean(it.centerLock) })
          : '';
        const neonVars = slot === 'neon' && Number.isFinite(it.altColor) ? `;--c2:${altColor}` : '';
        const tag = (isSkin || isRim) && it.finishTag ? `<em class="sdh-cos-tag">${esc(it.finishTag)}</em>` : '';
        return `
          <button type="button" class="sdh-cos${on ? ' is-selected' : ''}${locked ? ' is-locked' : ''}${previewSel ? ' is-preview-selected' : ''}" data-act="cosmetic" data-slot="${esc(slot)}" data-value="${esc(it.value)}"
            aria-pressed="${on}" aria-disabled="${locked}" title="${esc(it.label)}${locked ? ` · ${esc(it.requirement || 'Locked')}` : ''}">
            <span class="sdh-cos-swatch${swatchKind}" style="--c:${color}${neonVars}${skinGrad}">${art}${rimSvg}${locked ? ICON.lock : ''}${tag}</span>
            <span class="sdh-cos-label">${esc(it.label)}</span>
            <span class="sdh-cos-req">${this.garage.trialPaint === it.value ? 'Trial' : locked ? esc(it.requirement || 'Locked') : on ? 'Equipped' : ''}</span>
          </button>`;
      }).join('');
    }
    const activeRim = items.find((it) => it.slot === 'rim' && it.value === sel.rim) || items.find((it) => it.slot === 'rim');
    const rimHero = this.q('[data-g="rimShowcase"]');
    if (rimHero && activeRim && rimHero.dataset.rim !== activeRim.value) {
      rimHero.dataset.rim = activeRim.value;
      const heroHex = Number.isFinite(activeRim.color) ? hex(activeRim.color) : '#bfc4ca';
      rimHero.innerHTML = `${rimShowcaseSvg(activeRim.spokeStyle, heroHex, { className: 'sdh-rim-svg-hero', centerLock: Boolean(activeRim.centerLock) })}<span><b>${esc(activeRim.label)}</b>${activeRim.finishTag ? `<em class="sdh-rim-hero-tag">${esc(activeRim.finishTag)}</em>` : ''}</span>`;
    }
    this.syncTryWrapButton();
    const custom = items.find((it) => it.slot === 'number' && it.value === 'custom');
    const input = this.q('.sdh-number-input');
    const enabled = Boolean(custom?.unlocked);
    if (input) {
      input.disabled = !enabled;
      for (const button of this.el.querySelectorAll('.sdh-number-field button')) button.disabled = !enabled;
      if (!input.closest('.sdh-number-field').contains(document.activeElement)) input.value = sel.number ?? '';
    }
    const note = this.q('.sdh-number-note');
    if (note) note.textContent = enabled ? '1–2 digits · Both doors' : `Locked · ${custom?.requirement || 'not available'}`;
    this.q('.sdh-number-field')?.classList.toggle('is-locked', !enabled);
    this.renderGarageShowcase();
    if (this.hubTab === 'map') this.renderForzaMap();
    this.pageTray();
    this.syncTitleBadges();
  }

  selectedCarId() {
    return this.previewCarId || this.garage?.trialCar || this.garage?.selected?.car || 'hatch';
  }

  garageCarEntry(carId) {
    return this.garage?.items?.find((it) => it.slot === 'car' && it.value === carId) || null;
  }

  selectCarInGarage(carId) {
    if (!CARS.some((c) => c.id === carId)) return;
    this.previewCarId = carId;
    const entry = this.garageCarEntry(carId);
    const unlocked = entry ? entry.unlocked : true;
    // Returning to the equipped car from a locked preview requires no save,
    // network update or catalogue rebuild. A trial still needs to be cleared.
    const equipped = this.garage?.selected?.car === carId && !this.garage.trialCar;
    if (unlocked && !equipped) {
      this.onCosmetic('car', carId);
    } else {
      this.onPreviewCar(carId);
      this.renderGarageShowcase();
    }
  }

  /** Garage tray under the PAINT / RIMS / NEON / UPGRADES tabs ('customize' and 'view' open Paint). */
  setGarageMode(mode) {
    const tray = GARAGE_TRAYS.includes(mode) ? mode : 'paint';
    const changed = tray !== this.garageTray;
    if (changed && this.inspectEngine) this.setEngineView(false);
    if (changed) this.tuneZoom = true;
    this.garageTray = tray;
    this.garageMode = tray === 'upgrades' ? 'upgrades' : 'customize';
    const isTuning = tray === 'upgrades';
    this.q('.sdh-garage-view')?.classList.toggle('is-tuning', isTuning);
    for (const pane of this.el.querySelectorAll('[data-gtray]')) pane.hidden = pane.dataset.gtray !== tray;
    if (changed) this.replayAnim(this.q(`[data-gtray="${tray}"]`), 'is-enter');
    for (const btn of this.el.querySelectorAll('[data-act="garage-mode"]')) {
      const on = btn.dataset.gmode === tray;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', String(on));
    }
    this.pageTray();
    this.renderHubChrome(this.sub && this.screen === 'menu' ? this.sub : this.hubTab);
    if (this.garage) this.renderGarageShowcase();
  }

  /** Page whole cards in the garage. Keep the first visible option in view on rotation. */
  pageTray(delta = 0) {
    const slot = this.garageTray;
    if (!slot || slot === 'upgrades' || !this.isGarageShowcaseActive()) return;
    const grid = this.q(`[data-slot-grid="${slot}"]`);
    if (!grid?.clientWidth) return;
    const steps = grid.parentElement.querySelectorAll('.sdh-tray-step');
    const count = grid.children.length;
    const minWidth = parseFloat(getComputedStyle(grid).getPropertyValue('--swatch-width'));
    const size = Math.max(1, Math.floor(grid.clientWidth / minWidth));
    const index = this.trayStarts[slot] ?? Math.max(0, Array.from(grid.children).findIndex(b => b.classList.contains('is-selected')));
    const { page, pages, start } = itemPage(count, size, index, delta);
    // Retain the selected swatch through resize as long as it is on the current page.
    this.trayStarts[slot] = delta ? start : index;
    for (const [i, button] of Array.from(grid.children).entries()) {
      button.hidden = Math.floor(i / size) !== page;
    }
    for (const step of steps) step.disabled = pages <= 1;
    grid.style.setProperty('--tray-columns', size);
    grid.setAttribute('aria-label', `${slot} options, page ${page + 1} of ${pages}`);
  }

  stepGarageTray(delta) {
    const trays = GARAGE_TRAYS;
    const idx = Math.max(0, trays.indexOf(this.garageTray));
    this.setGarageMode(trays[(idx + delta + trays.length) % trays.length]);
  }

  setWrapCategory(cat) {
    this.wrapCategory = cat || 'all';
    this.trayStarts.paint = 0;
    for (const btn of this.el.querySelectorAll('[data-act="wrap-filter"]')) {
      btn.classList.toggle('is-on', (btn.dataset.wrapCat || 'all') === this.wrapCategory);
    }
    this.setGarage(this.garage);
  }

  selectLockedPaint(paintId) {
    this.selectedLockedPaint = this.selectedLockedPaint === paintId ? null : paintId;
    for (const btn of this.el.querySelectorAll('[data-slot="paint"]')) {
      btn.classList.toggle('is-preview-selected', Boolean(this.selectedLockedPaint) && btn.dataset.value === this.selectedLockedPaint);
    }
    this.syncTryWrapButton();
  }

  syncTryWrapButton() {
    const btn = this.q('[data-act="paint-try-ad"]');
    if (!btn) return;
    const item = (this.garage?.items || []).find((it) => it.slot === 'paint' && it.value === this.selectedLockedPaint && !it.unlocked);
    const canOffer = Boolean(item && this.garage?.rewardedReady !== false && this.garage?.trialPaint !== item.value);
    btn.hidden = !canOffer;
    if (canOffer) btn.querySelector('span').textContent = `Try ${item.label} (1 Run${this.profile?.rewardAccess === 'ad' ? ' Ad' : ' Free'})`;
  }

  toggleFavorite(carId) {
    if (!carId) return;
    if (this.onFavoriteCar && this.onFavoriteCar !== this.noopRef) {
      this.onFavoriteCar(carId);
    } else if (this.garage) {
      const favs = new Set(this.garage.favorites || []);
      if (favs.has(carId)) favs.delete(carId);
      else favs.add(carId);
      this.garage.favorites = [...favs];
      this.renderGarageShowcase();
    }
  }

  cycleCarSort() {
    const idx = CAR_SORT_MODES.findIndex((m) => m.id === this.carSort);
    this.carSort = CAR_SORT_MODES[(idx + 1) % CAR_SORT_MODES.length].id;
    this.renderGarageShowcase();
  }

  toggleCarSpecs() {
    this.specsOpen = !this.specsOpen;
    this.renderGarageShowcase();
  }

  /** Cars in the chosen sort, owned ones first and locked ones after them by unlock level. */
  carsByLock(favs) {
    const owned = (c) => this.garageCarEntry(c.id)?.unlocked ?? true;
    const sorted = sortCars(CARS, this.carSort, favs);
    return [
      ...sorted.filter(owned),
      ...sorted.filter((c) => !owned(c)).sort((a, b) => (CAR_UNLOCKS[a.id]?.earlyCost || 0) - (CAR_UNLOCKS[b.id]?.earlyCost || 0)),
    ];
  }

  stepCar(delta) {
    const favs = this.garage?.favorites || [];
    const list = this.carsByLock(favs);
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((c) => c.id === this.selectedCarId()));
    const next = list[(idx + delta + list.length) % list.length];
    if (next) this.selectCarInGarage(next.id);
  }

  syncLightingPills() {
    // Paper Vale has three looks: its dawn is the dusk look, so the DAWN pill steps aside and DUSK lights up.
    const paper = Boolean(MAPS[this.mapId]?.looks); // PaperRazzi and Bloodmoon Crimson: three looks, L switches them
    const own = this.settings?.timeOfDay || 'day';
    const fixed = this.mapId === 'apex' || this.mapId === 'lunar';
    const timeField = this.form?.querySelector('input[name$="-timeOfDay"]')?.closest('fieldset');
    if (timeField) timeField.hidden = fixed;
    const tod = fixed ? 'day' : paper && own === 'dawn' ? 'sunset' : own;
    for (const btn of this.el.querySelectorAll('[data-act="garage-time"]')) {
      btn.disabled = fixed;
      btn.hidden = this.mapId === 'lunar' || (fixed && btn.dataset.time !== 'day') || (paper && btn.dataset.time === 'dawn');
      btn.classList.toggle('is-on', btn.dataset.time === tod);
      btn.setAttribute('aria-pressed', String(btn.dataset.time === tod));
    }
    this.syncTimeOfDayButtons(paper, tod);
    this.syncGarageLightsButton();
  }

  /** PaperRazzi's in-race and pause-menu look switch: shown on that map only, showing the look it is in now. */
  syncTimeOfDayButtons(paper = Boolean(MAPS[this.mapId]?.looks), tod = 'day') {
    if (!this.el) return;
    const look = tod === 'night' ? 'night' : tod === 'sunset' ? 'sunset' : 'day';
    const name = { day: 'Day', sunset: 'Dusk', night: 'Night' };
    const next = { day: 'sunset', sunset: 'night', night: 'day' }[look];
    if (this.todButtonsLook === `${paper}:${look}`) return;
    this.todButtonsLook = `${paper}:${look}`;
    const icon = this.q('[data-tod-btn]');
    if (icon) {
      icon.hidden = !paper;
      icon.innerHTML = todIcon(look);
      icon.setAttribute('aria-label', `Time of day: ${name[look]}. Switch to ${name[next]} (L)`);
    }
    const row = this.q('[data-tod-pause]');
    if (row) {
      row.hidden = !paper;
      row.querySelector('svg')?.replaceWith(document.createRange().createContextualFragment(todIcon(look)));
      const label = row.querySelector('[data-p="pauseTod"]');
      if (label) label.textContent = `Time of day: ${name[look]}`;
    }
  }

  setCarLoading(loading, car = null) {
    const stage = this.q('[data-garage-stage]');
    if (!stage) return;
    stage.setAttribute('aria-busy', String(loading));
    const status = stage.querySelector('.sdh-car-load');
    status.hidden = !car;
    if (!car) return;
    const img = status.querySelector('img');
    img.hidden = !car.thumbnail;
    if (car.thumbnail) img.src = car.thumbnail;
    status.querySelector('span').textContent = loading ? `Loading ${car.label}…` : `${car.label} unavailable`;
    status.querySelector('button').hidden = loading;
  }

  setEngineView(open) {
    const button = this.q('[data-act="garage-engine"]');
    if (!button) return;
    const car = getCar(this.selectedCarId());
    this.inspectEngine = Boolean(open && car.bonnet);
    this.q('.sdh-garage-view')?.classList.toggle('is-engine-open', this.inspectEngine);
    this.syncGarageRev();
    const cover = car.modelNodes?.lid === 'rear' ? 'cover' : 'hood';
    button.textContent = this.inspectEngine ? `CLOSE ${cover.toUpperCase()}` : 'ENGINE';
    button.classList.toggle('is-on', this.inspectEngine);
    button.setAttribute('aria-pressed', String(this.inspectEngine));
    button.title = this.inspectEngine ? `Close ${cover}` : `Open ${cover} and inspect engine`;
  }

  syncGarageRev() {
    const button = this.q('[data-act="garage-rev"]');
    const inspecting = this.inspectEngine || this.tuningFocus === 'engine';
    const id = this.selectedCarId();
    const fitted = this.garageCarEntry(id)?.upgrades ?? this.garage?.carUpgrades?.[id];
    const stage = this.tuningFocus === 'engine' ? this.tunePreviewStage : null;
    this.garageRevStage = inspecting ? (stage ?? fitted?.engine ?? 0) : null;
    button.hidden = !inspecting;
    if (!inspecting) return;
    const build = this.garageRevStage ? 'S' + this.garageRevStage : 'STOCK';
    button.textContent = 'REV ' + build;
    button.title = 'Hear the ' + (stage ? 'preview' : 'fitted') + ' engine and exhaust';
    button.setAttribute('aria-label', button.title + ', ' + build);
    button.classList.toggle('is-preview', Boolean(stage));
  }

  syncGarageLightsButton() {
    const btn = this.q('[data-act="garage-lights"]');
    const on = Boolean(this.headlightsOn);
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  renderGarageShowcase() {
    if (!this.el) return;
    const car = getCar(this.selectedCarId());
    if (car.id !== this.shownCarId) {
      // A different car: its name and stat bars sweep in (Hud.replayAnim, hud.css .is-swap).
      if (this.shownCarId) this.replayAnim(this.q('.sdh-garage-view'));
      this.shownCarId = car.id;
      this.tunePreviewStage = null;
      this.tuneZoom = true;
      const engine = this.q('[data-act="garage-engine"]');
      if (engine) engine.hidden = !car.bonnet;
      this.q('.sdh-garage-view')?.classList.toggle('has-bonnet', Boolean(car.bonnet));
      this.setEngineView(false);
    }
    const entry = this.garageCarEntry(car.id);
    const carUpgrades = entry?.upgrades || this.garage?.carUpgrades?.[car.id] || null;
    const unlocked = entry ? entry.unlocked : true;
    const isTrial = this.garage?.trialCar === car.id;
    const canDrive = unlocked || isTrial;
    const cls = effectiveClassInfo(car, carUpgrades);
    const ratings = effectiveCarRatings(car, carUpgrades);
    const favs = new Set(this.garage?.favorites || []);
    const isFav = favs.has(car.id);

    const favBtn = this.q('[data-act="car-favorite"]');
    const favLabel = this.q('[data-g="favLabel"]');
    if (favBtn) {
      favBtn.classList.toggle('is-fav', isFav);
      favBtn.setAttribute('aria-pressed', String(isFav));
      const ico = favBtn.querySelector('.sdh-fav-ico');
      if (ico) ico.innerHTML = isFav ? ICON.starFill : ICON.star;
    }
    if (favLabel) favLabel.textContent = isFav ? 'FAVORITE' : 'ADD TO FAVORITES';

    const titleEl = this.q('[data-g="title"]');
    if (titleEl) {
      const lines = car.titleLines || [car.label.toUpperCase()];
      titleEl.innerHTML = lines.map((line) => esc(line)).join('<br> ');
    }
    const info = this.q('.sdh-model-info');
    if (info) {
      info.hidden = !car.credit;
      const note = this.q('.sdh-model-note');
      if (car.credit) {
        note.querySelector('b').textContent = car.label;
        note.querySelector('p').textContent = car.credit;
      } else note.hidePopover?.();
    }
    const customTitle = this.q('[data-g="customTitle"]');
    if (customTitle) customTitle.textContent = `CUSTOMIZING · ${car.label.toUpperCase()}`;
    const tierEl = this.q('[data-g="tier"]');
    if (tierEl) {
      tierEl.textContent = cls.code.charAt(0);
      tierEl.parentElement.title = `Performance class ${cls.code}`;
    }
    const view = this.q('.sdh-garage-view');
    view?.classList.toggle('is-locked-car', !canDrive);
    const lockMark = this.q('[data-g="lockMark"]');
    if (lockMark) {
      lockMark.hidden = canDrive;
      const lvl = this.q('[data-g="lockLevel"]');
      if (lvl) lvl.textContent = `${formatInt(entry?.earlyCost || CAR_UNLOCKS[car.id]?.earlyCost || 0)} CR`;
    }
    const order = this.carsByLock([...favs]);
    const countEl = this.q('[data-g="carCount"]');
    if (countEl) countEl.textContent = `${Math.max(0, order.findIndex((c) => c.id === car.id)) + 1} / ${order.length}`;
    const doorNum = this.q('[data-g="doorNum"]');
    if (doorNum) doorNum.textContent = this.garage?.selected?.number || '27';
    const classEl = this.q('[data-g="classBadge"]');
    if (classEl) {
      classEl.textContent = cls.code;
      classEl.className = `sdh-class-badge sdh-num is-${esc(cls.band)}`;
    }
    const originEl = this.q('[data-g="origin"]');
    if (originEl) originEl.textContent = car.origin || 'IND';
    const catEl = this.q('[data-g="category"]');
    if (catEl) catEl.textContent = car.category || 'DRIFT SPEC';
    const blurbEl = this.q('[data-g="blurb"]');
    if (blurbEl) blurbEl.textContent = car.blurb || '';

    const lockNote = this.q('[data-g="lockNote"]');
    if (lockNote) {
      if (!unlocked && isTrial) {
        lockNote.hidden = false;
        lockNote.className = 'sdh-car-lock-note is-trial';
        lockNote.textContent = 'TEST DRIVE ACTIVE · Unlocked for your next run';
      } else if (!unlocked) {
        lockNote.hidden = false;
        lockNote.className = 'sdh-car-lock-note';
        lockNote.textContent = `LOCKED · Unlock for ${formatInt(entry?.earlyCost || CAR_UNLOCKS[car.id]?.earlyCost || 0)} Chai Credits`;
      } else {
        lockNote.hidden = true;
      }
    }

    const goBtn = this.q('[data-act="goto-map"]');
    const quickBtn = this.q('[data-act="garage-quick-drive"]');
    const buyEarlyBtn = this.q('[data-act="car-buy-early"]');
    const trialBtn = this.q('[data-act="car-test-drive"]');
    if (goBtn) goBtn.hidden = !canDrive;
    if (quickBtn) quickBtn.hidden = !canDrive;
    if (buyEarlyBtn) {
      const cost = entry?.earlyCost || CAR_UNLOCKS[car.id]?.earlyCost || 0;
      const credits = this.garage?.credits ?? 0;
      buyEarlyBtn.hidden = unlocked || !cost;
      buyEarlyBtn.disabled = credits < cost;
      buyEarlyBtn.querySelector('span').textContent = `UNLOCK · ${formatInt(cost)} CR`;
    }
    if (trialBtn) {
      trialBtn.hidden = unlocked || isTrial || this.profile?.testDriveReady === false;
      trialBtn.querySelector('span').textContent = 'TEST DRIVE · 1 RUN' + (this.profile?.rewardAccess === 'ad' ? ' (AD)' : ' (FREE)');
    }

    const floatBadge = this.q('[data-g="floatBadge"]');
    if (floatBadge) {
      floatBadge.hidden = false;
      const fn = this.q('[data-g="floatName"]');
      const fc = this.q('[data-g="floatClass"]');
      const fl = this.q('[data-g="floatLock"]');
      if (fn) fn.textContent = car.label.toUpperCase();
      if (fc) { fc.textContent = cls.code; fc.className = `sdh-class-badge sdh-num is-${cls.band}`; }
      if (fl) {
        fl.hidden = canDrive;
        fl.textContent = `${formatInt(CAR_UNLOCKS[car.id]?.earlyCost || 0)} CR`;
      }
    }

    const statsEl = this.q('[data-g="stats"]');
    if (statsEl) {
      const previewSlot = this.garageTray === 'upgrades' ? this.selectedUpgradeSlot : null;
      const stage = previewSlot ? (carUpgrades?.[previewSlot] || 0) : MAX_UPGRADE_STAGE;
      const previewRatings = unlocked && previewSlot && stage < MAX_UPGRADE_STAGE
        ? effectiveCarRatings(car, { ...carUpgrades, [previewSlot]: stage + 1 })
        : null;
      const previewRows = previewRatings ? carRatingRows({ ...car, ratings: previewRatings }) : null;
      statsEl.innerHTML = carRatingRows({ ...car, ratings }).map((row, idx) => {
        const nextVal = previewRows?.[idx]?.value ?? row.value;
        const delta = Math.max(0, nextVal - row.value);
        const curScale = Math.max(0.05, Math.min(1, row.value / 10));
        const nextScale = Math.max(curScale, Math.min(1, nextVal / 10));
        return `
        <div class="sdh-stat-row">
          <div class="sdh-stat-head">
            <span class="sdh-stat-label">${row.icon}<span>${esc(row.label)}</span></span>
            <span class="sdh-stat-val sdh-num">${row.value.toFixed(1)}/10${delta >= 0.05 ? `<em class="sdh-stat-gain">+${delta.toFixed(1)}</em>` : ''}</span>
          </div>
          <div class="sdh-stat-bar">${delta >= 0.05 ? `<i class="sdh-stat-delta" style="transform:scaleX(${nextScale})"></i>` : ''}<i style="transform:scaleX(${curScale})"></i></div>
        </div>`;
      }).join('');
    }

    const specsEl = this.q('[data-g="specs"]');
    if (specsEl) {
      specsEl.hidden = !this.specsOpen;
      if (this.specsOpen && car.specs) {
        const s = car.specs;
        specsEl.innerHTML = `
          <div><dt>MASS</dt><dd class="sdh-num">${formatInt(s.massKg)} kg</dd></div>
          <div><dt>TORQUE</dt><dd class="sdh-num">${formatInt(s.peakTorqueNm)} Nm</dd></div>
          <div><dt>REDLINE</dt><dd class="sdh-num">${formatInt(s.redlineRpm)} RPM</dd></div>
          <div><dt>LAYOUT</dt><dd>${esc(s.layoutLabel)}</dd></div>
          <div><dt>SETUP</dt><dd>${esc(s.aeroLabel)}</dd></div>
          <div><dt>NITROUS</dt><dd>${hasCarNitro(car, carUpgrades) ? 'Equipped' : 'Upgrade to equip'}</dd></div>`;
      }
    }

    const tuning = this.garageTray === 'upgrades';
    this.tuningFocus = tuning && this.tuneZoom ? (unlocked ? this.selectedUpgradeSlot : 'engine') : null;
    // A purchase promotes the preview to fitted. Never carry it into another part or car.
    const fittedStage = carUpgrades?.[this.selectedUpgradeSlot] || 0;
    if (!this.tuningFocus || !unlocked || fittedStage >= MAX_UPGRADE_STAGE ||
        this.tunePreviewStage !== fittedStage + 1) this.tunePreviewStage = null;
    this.syncGarageRev();
    const viewToggle = this.q('[data-act="tune-view"]');
    viewToggle.hidden = !tuning;
    if (!viewToggle.hidden) viewToggle.innerHTML = this.tuneZoom ? `${ICON.shrink} FULL CAR` : `${ICON.expand} ZOOM IN`;
    const hint = this.q('[data-garage-stage] .sdh-stage-hint');
    hint.textContent = this.tuningFocus ? 'DRAG TO INSPECT' : 'DRAG TO ROTATE 360°';
    if (tuning) this.renderGarageUpgrades(car, carUpgrades, unlocked);
    else for (const key of ['tuneBanner', 'tunePins']) this.q(`[data-g="${key}"]`).hidden = true;

    const duEl = this.q('[data-g="driveUnit"]');
    if (duEl) duEl.innerHTML = driveUnitSvg(car.drivetrain);
    const dtEl = this.q('[data-g="drivetrain"]');
    if (dtEl) dtEl.textContent = car.drivetrain || 'RWD';
    const gbEl = this.q('[data-g="gearbox"]');
    if (gbEl) gbEl.textContent = car.gearboxLabel || '6-SPD';

    const fallbackImg = this.q('.sdh-garage-fallback-img');
    if (fallbackImg && car.thumbnail && this.stageMode === 'image' && fallbackImg.src !== car.thumbnail) {
      fallbackImg.src = car.thumbnail;
      fallbackImg.alt = car.label;
    }

    const sortMeta = CAR_SORT_MODES.find((m) => m.id === this.carSort) || CAR_SORT_MODES[0];
    const sortLabel = this.q('[data-g="sortLabel"]');
    if (sortLabel) sortLabel.textContent = sortMeta.label;

    const cardsEl = this.q('[data-g="cards"]');
    if (cardsEl) {
      const sorted = this.carsByLock(favs);
      let lockedHeaderShown = false;
      cardsEl.innerHTML = sorted.map((c) => {
        const cEntry = this.garageCarEntry(c.id);
        const cUpgrades = cEntry?.upgrades || this.garage?.carUpgrades?.[c.id];
        const cCls = effectiveClassInfo(c, cUpgrades);
        const cUnlocked = cEntry ? cEntry.unlocked : true;
        const cTrial = this.garage?.trialCar === c.id;
        const selected = c.id === car.id;
        const equipped = c.id === (this.garage?.trialCar || this.garage?.selected?.car || 'hatch');
        const f = favs.has(c.id);
        const badgeText = !cUnlocked && !cTrial
          ? `${formatInt(CAR_UNLOCKS[c.id]?.earlyCost || 0)} CR`
          : cTrial ? 'TRIAL' : equipped ? 'SELECTED' : 'OWNED';
        // A divider between the cars you own and the ones still locked.
        const divider = !cUnlocked && !lockedHeaderShown
          ? `<div class="sdh-lock-divider" aria-hidden="true">${ICON.lock}<span>LOCKED</span></div>` : '';
        if (!cUnlocked) lockedHeaderShown = true;
        return `${divider}
          <div class="sdh-car-card${selected ? ' is-selected' : ''}${!cUnlocked && !cTrial ? ' is-locked' : ''}" role="option" aria-selected="${selected}">
            <button type="button" class="sdh-car-card-main" data-act="car-select" data-car="${esc(c.id)}">
              ${c.thumbnail ? `<img class="sdh-car-card-img" src="${esc(c.thumbnail)}" alt="" decoding="async">` : ''}
              ${!cUnlocked && !cTrial ? `<span class="sdh-lock-badge" aria-label="Locked: ${formatInt(CAR_UNLOCKS[c.id]?.earlyCost || 0)} Chai Credits">${ICON.lock}</span>` : ''}
              <span class="sdh-car-card-top">
                <span class="sdh-car-card-name">${esc(c.label.toUpperCase())}</span>
                <span class="sdh-class-badge sdh-num is-${esc(cCls.band)}">${esc(cCls.code)}</span>
              </span>
              <span class="sdh-car-card-foot">
                <span class="sdh-car-card-role">${esc(c.category)}</span>
                ${cUnlocked ? masteryMarkup(cEntry?.mastery?.stars || 0) : ''}
                ${badgeText ? `<span class="sdh-car-card-eq${!cUnlocked && !cTrial ? ' is-lock' : badgeText === 'OWNED' ? ' is-owned' : ''}">${!cUnlocked && !cTrial ? ICON.lock : ''}${esc(badgeText)}</span>` : ''}
              </span>
            </button>
            <button type="button" class="sdh-car-card-fav${f ? ' is-fav' : ''}" data-act="car-card-fav" data-car="${esc(c.id)}" aria-label="Favorite ${esc(c.label)}" aria-pressed="${f}">
              ${f ? ICON.starFill : ICON.star}
            </button>
          </div>`;
      }).join('');
    }
    this.syncLightingPills();
  }

  renderGarageUpgrades(car, upgrades, carUnlocked) {
    const list = this.q('[data-g="upgradesList"]');
    const isTuning = this.garageTray === 'upgrades';
    const banner = this.q('[data-g="tuneBanner"]');
    const pinsEl = this.q('[data-g="tunePins"]');
    if (banner) banner.hidden = !isTuning;
    if (pinsEl) pinsEl.hidden = !isTuning || !carUnlocked;

    const credits = this.garage?.credits ?? 0;
    const driverLv = this.garage?.level ?? this.profile?.level?.level ?? 1;
    const u = upgrades || { engine: 0, tires: 0, nitro: 0, chassis: 0 };
    const selectedSlot = UPGRADE_SLOTS.some((s) => s.id === this.selectedUpgradeSlot) ? this.selectedUpgradeSlot : 'engine';
    const adReady = Boolean(this.garage?.adCredits?.ready && this.garage?.rewardedReady !== false);
    if (adReady) for (const btn of this.el.querySelectorAll('[data-act="garage-ad-credits"]')) {
      btn.querySelector('span').textContent = '+100 CR' + (this.profile?.rewardAccess === 'ad' ? ' (AD)' : ' (FREE)');
    }
    const earlyCost = CAR_UNLOCKS[car.id]?.earlyCost || 0;

    if (pinsEl && isTuning && carUnlocked) {
      const slot = UPGRADE_SLOTS.find(s => s.id === selectedSlot);
      const content = tuneComparison(slot, computeDynoTelemetry(car, u, selectedSlot), car, this.tunePreviewStage);
      if (pinsEl._content !== content) {
        pinsEl.innerHTML = content;
        pinsEl._content = content;
      }
    }
    if (!list) return;
    if (!carUnlocked) {
      list.innerHTML = `<div class="sdh-upgrade-locked"><b>${esc(car.engineLabel)}</b><br>Unlock <b>${esc(car.label)}</b> first (${formatInt(earlyCost)} CR) to install parts.</div>`;
      list._renderKey = '';
      for (const btn of this.el.querySelectorAll('[data-act="garage-ad-credits"]')) {
        btn.hidden = !(adReady && earlyCost > credits);
      }
      return;
    }

    let needsMoreCr = false;
    for (const slot of UPGRADE_SLOTS) {
      const stage = u[slot.id] || 0;
      const next = stage >= MAX_UPGRADE_STAGE ? null : slot.stages[stage];
      if (next && driverLv >= next.level && credits < next.cost) needsMoreCr = true;
    }
    for (const btn of this.el.querySelectorAll('[data-act="garage-ad-credits"]')) {
      btn.hidden = !(adReady && needsMoreCr);
    }

    const renderKey = `${car.id}|${UPGRADE_SLOTS.map((s) => u[s.id] || 0).join(',')}|${credits}|${driverLv}`;
    if (list._renderKey === renderKey) {
      // Keep keyboard focus on the same control when selecting a part.
      for (const card of list.children) {
        const selected = card.dataset.upgSlot === selectedSlot;
        card.classList.toggle('is-selected', selected);
        card.querySelector('.sdh-upg-select').setAttribute('aria-pressed', String(selected));
        const button = card.querySelector('.sdh-upg-cost');
        button.dataset.act = selected ? 'buy-upgrade' : 'tune-focus';
      }
      return;
    }
    list._renderKey = renderKey;

    list.innerHTML = UPGRADE_SLOTS.map((slot) => {
      const stage = u[slot.id] || 0;
      const maxed = stage >= MAX_UPGRADE_STAGE;
      const next = maxed ? null : slot.stages[stage];
      const lvBlocked = next && driverLv < next.level;
      const crBlocked = next && credits < next.cost;
      const disabled = maxed || lvBlocked || crBlocked;
      const isSelected = slot.id === selectedSlot;
      const pips = slot.stages.map(({ stage: n }) => `<i class="${stage >= n ? 'is-on' : ''}"></i>`).join('');
      const { title, parts } = tunePartInfo(slot.id);
      const stageTag = maxed ? `Stage ${stage}` : stage ? `Stage ${stage} → ${stage + 1}` : 'Stock → Stage 1';
      const cost = next ? `${formatInt(next.cost)} CR` : '';
      const action = maxed ? 'Fully fitted' : lvBlocked ? `Lv ${next.level} · ${cost}` : crBlocked
        ? `${cost} · ${formatInt(next.cost - credits)} short` : cost;
      const effectText = upgradeEffect(car, u, slot.id);
      return `
        <div class="sdh-upg-card${isSelected ? ' is-selected' : ''}${maxed ? ' is-max' : ''}${!disabled ? ' is-ready' : ''}" data-upg-slot="${esc(slot.id)}">
          <button type="button" class="sdh-upg-select" data-act="tune-focus" data-slot="${slot.id}" aria-pressed="${isSelected}" title="${esc(effectText)}">
            <span class="sdh-upg-art">${tuningPartSvg(slot.id, stage)}</span>
            <span class="sdh-upg-cap">
              <b class="sdh-upg-title">${title}</b>
              <span class="sdh-upg-pips" aria-label="Stage ${stage} of ${MAX_UPGRADE_STAGE}">${pips}</span>
            </span>
            <span class="sdh-upg-effect">${maxed ? 'Fully upgraded' : parts[stage]}</span>
            <span class="sdh-upg-stage">${stageTag}</span>
          </button>
          <button type="button" class="sdh-upg-cost${!disabled ? ' is-buy' : ''}${crBlocked && !lvBlocked ? ' is-short' : ''}"
            data-act="${isSelected ? 'buy-upgrade' : 'tune-focus'}" data-slot="${slot.id}"${disabled ? ' disabled' : ''}>
            ${maxed ? ICON.check : lvBlocked ? ICON.lock : ''}
            <span>${disabled ? '' : '<b class="sdh-install">Install · </b><b class="sdh-preview">Preview · </b>'}${action}</span>
          </button>
        </div>`;
    }).join('');
  }

  cancelNumber() {
    const input = this.q('.sdh-number-input');
    if (!input || input.disabled) return;
    input.value = this.garage.selected.number;
    input.removeAttribute('aria-invalid');
    this.onPreviewNumber(input.value);
    this.q('.sdh-number-note').textContent = '1–2 digits · Both doors';
  }

  commitNumber() {
    const input = this.q('.sdh-number-input');
    const v = input.value;
    if (!/^[0-9]{1,2}$/.test(v)) {
      this.cancelNumber();
      this.toast('Door numbers are 1–2 digits', 'warn');
      return;
    }
    if (v !== this.garage?.selected?.number) this.onCosmetic('number', v);
    this.q('.sdh-number-note').textContent = 'Saved · Both doors';
  }

  // ---------------------------------------------------------------- player bar, rename, first-run name

  /** @param {{name:string, level: import('../core/contracts.js').LevelInfo, connection:string, online:(number|null)}} profile */
  setProfile(profile) {
    this.profile = { ...(this.profile || {}), ...(profile || {}) };
    this.renderProfile();
  }

  renderProfile() {
    const p = this.profile || { name: 'Driver', level: { level: 1, fraction: 0, into: 0, span: 150 }, connection: 'offline', online: null };
    const lv = p.level || { level: 1, fraction: 0, into: 0, span: 0 };
    const set = (key, fn) => this.el.querySelectorAll(`[data-p="${key}"]`).forEach(fn);
    set('name', (n) => { n.textContent = p.name || 'Driver'; });
    set('level', (n) => { n.textContent = String(lv.level ?? 1); });
    set('credits', (n) => { n.textContent = formatInt(p.credits ?? 0); });
    set('xp', (n) => { n.style.transform = `scaleX(${Math.max(0, Math.min(1, lv.fraction || 0))})`; });
    set('xpText', (n) => { n.textContent = lv.span ? `Level ${lv.level} · ${formatInt(lv.into)} / ${formatInt(lv.span)} XP` : `Level ${lv.level}`; });
    const hubXp = this.q('[data-hub="xpFraction"]');
    if (hubXp) hubXp.textContent = lv.span ? `${formatInt(lv.into)} / ${formatInt(lv.span)} XP` : `${formatInt(lv.xp)} XP`;
    const conn = ['online', 'connecting', 'local', 'offline'].includes(p.connection) ? p.connection : 'offline';
    const count = Number.isFinite(p.online) ? p.online : null;
    const text = {
      online: count != null ? `Online · ${formatInt(count)}` : 'Online',
      connecting: 'Connecting…',
      local: 'Local only',
      offline: 'Offline',
    }[conn];
    set('conn', (n) => { n.className = `sdh-conn is-${conn}`; n.title = text; });
    set('connText', (n) => { n.textContent = text; });
    // An empty server is not a selling point: the online pill only shows when someone else is on.
    this.el.classList.toggle('is-solo', !(conn === 'online' && count != null && count > 1));
    set('avatar', (n) => {
      if (p.avatarUrl) {
        n.src = p.avatarUrl;
        n.hidden = false;
      } else {
        n.removeAttribute('src');
        n.hidden = true;
      }
    });
    const guestLogin = this.q('[data-act="cg-login"]');
    if (guestLogin) guestLogin.hidden = !(IS_CRAZY_BUILD && p.canLogin && !p.loggedIn);
    set('weekend', (n) => { n.hidden = !p.weekendActive; });
    this.setRookie(Boolean(p.rookie));
    this.renderOnlineChip();
  }

  /**
   * Rookie hub (no finished race yet): Party, Leaderboard, Awards and the medal counter wait (hud.css).
   * When a finish ends rookie mode they come back with a one-time dot until opened.
   */
  setRookie(on) {
    const was = this.el.classList.contains('is-rookie');
    this.el.classList.toggle('is-rookie', on);
    if (was && !on) {
      this.el.querySelectorAll('.sdh-hub-tab[data-hub-tab="party"], .sdh-hub-tab[data-hub-tab="leaderboard"], .sdh-hub-tab[data-hub-tab="achievements"]')
        .forEach((node) => node.classList.add('has-new'));
    }
  }

  /** The hub tabs a player can see right now (rookie mode hides some). */
  visibleHubTabs() {
    const rookie = this.el.classList.contains('is-rookie');
    return HUB_TABS.filter((t) => t.bar !== false && (!rookie || !ROOKIE_HIDDEN_TABS.includes(t.id)));
  }

  renderOnlineChip() {
    const conn = this.profile?.connection;
    const chip = this.q('.sdh-online-chip');
    const n = Number.isFinite(this.profile?.online) ? this.profile.online : this.players.length;
    chip.classList.toggle('is-on', conn === 'online' || conn === 'connecting');
    chip.className = `sdh-online-chip${conn === 'online' || conn === 'connecting' ? ' is-on' : ''} is-${conn || 'offline'}`;
    chip.querySelector('span').textContent = conn === 'connecting' ? 'Connecting' : `${formatInt(n)} online`;
  }

  startRename() {
    if (this.renaming || IS_CRAZY_BUILD || !this.q('.sdh-pb-input')) return;
    const btn = this.q('.sdh-pb-name');
    const input = this.q('.sdh-pb-input');
    this.renaming = true;
    input.value = this.profile?.name || '';
    btn.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  }

  endRename(commit) {
    if (!this.renaming) return;
    this.renaming = false;
    const btn = this.q('.sdh-pb-name');
    const input = this.q('.sdh-pb-input');
    const name = validateName(input.value);
    input.hidden = true;
    btn.hidden = false;
    if (commit && name && name !== this.profile?.name) {
      this.setProfile({ name });
      this.onRename(name);
    } else if (commit && !name && input.value.trim() !== (this.profile?.name || '')) {
      this.toast('Names are 2–16 letters, digits, space, - or _', 'warn');
    }
    if (this.screen === 'menu' && !this.sub) btn.focus({ preventScroll: true });
  }

  /** First-run dialog. Confirm or Skip both end in onRename(name). */
  promptName(currentName = '') {
    if (IS_CRAZY_BUILD) return; // CrazyGames names come from the account and can't be changed
    const dialog = this.q('.sdh-dialog');
    const input = this.q('.sdh-name-input');
    this.dialogSuggested = String(currentName || '');
    input.value = this.dialogSuggested;
    this.q('.sdh-name-error').textContent = '';
    this.dialogOpen = true;
    this.dialogReturnFocus = document.activeElement;
    dialog.classList.add('is-open');
    dialog.setAttribute('aria-hidden', 'false');
    this.el.querySelectorAll('.sdh-panel').forEach((p) => p.setAttribute('inert', ''));
    input.focus();
    input.select();
  }

  closeDialog() {
    const dialog = this.q('.sdh-dialog');
    this.dialogOpen = false;
    dialog.classList.remove('is-open');
    dialog.setAttribute('aria-hidden', 'true');
    this.currentPanel = null;
    this.applyScreen();
    if (this.dialogReturnFocus?.isConnected) this.dialogReturnFocus.focus?.();
    this.dialogReturnFocus = null;
  }

  confirmName() {
    const input = this.q('.sdh-name-input');
    const name = validateName(input.value);
    if (!name) {
      const shapeOk = /^[A-Za-z0-9 _-]{2,16}$/.test(String(input.value ?? '').replace(/\s+/g, ' ').trim());
      this.q('.sdh-name-error').textContent = shapeOk
        ? 'That name is not allowed on public leaderboards. Pick another.'
        : 'Use 2–16 characters: letters, digits, space, - or _.';
      input.focus();
      return;
    }
    this.closeDialog();
    this.setProfile({ name });
    this.onRename(name);
    this.q('.sdh-name-cta')?.remove();
  }

  skipName() {
    const name = validateName(this.dialogSuggested) || this.dialogSuggested || this.profile?.name || 'Driver';
    this.closeDialog();
    this.setProfile({ name });
    this.onRename(name);
    this.q('.sdh-name-cta')?.remove();
  }

  // ---------------------------------------------------------------- daily, players, ghost, notifications

  /** @param {import('../core/contracts.js').DailyChallenge|null} daily */
  /** The current map's rivals (Career.rivals()). */
  setRivals(rivals) {
    const list = Array.isArray(rivals) ? rivals : [];
    this.rivals = list;
    this.renderChallenges();
    const box = this.q('.sdh-rivals');
    box.hidden = list.length === 0;
    this.q('[data-rivals]').innerHTML = list.map((r) => {
      const locked = r.state === 'locked';
      const beaten = r.state === 'beaten';
      return `
        <li class="sdh-rival is-${esc(r.tier)} is-${esc(r.state)}" title="${esc(r.bio)}">
          <span class="sdh-rival-tier">${esc(r.tierLabel)}</span>
          <div class="sdh-rival-main">
            <b>${esc(r.name)}</b>
            <small>${esc(r.modeLabel)} · <span class="sdh-num">${esc(formatTime(r.time))}</span></small>
          </div>
          <button type="button" class="sdh-btn sdh-rival-go" data-act="duel" data-rival="${esc(r.id)}" ${locked ? 'disabled' : ''} aria-label="${locked ? 'Locked' : beaten ? 'Rematch' : 'Duel'} ${esc(r.name)}">${locked ? ICON.lock : beaten ? ICON.check : ICON.play}<span>${locked ? '' : beaten ? 'Again' : `+${formatInt(r.credits)}`}</span></button>
        </li>`;
    }).join('');
  }

  /** Populate map-specific story/adventure missions inside the Events hub (Tokyo Night, Hollow Radio). */
  setMapQuests(quests) {
    const box = this.q('.sdh-quests');
    if (!box) return;
    const items = Array.isArray(quests?.items) ? quests.items : [];
    box.hidden = items.length === 0;
    if (!items.length) return;
    this.q('[data-q="title"]').textContent = quests.title || 'Map Adventures';
    this.q('[data-q="summary"]').textContent = quests.summary || '';
    this.q('[data-quests]').innerHTML = items.map((q) => `
      <li class="sdh-quest${q.done ? ' is-done' : ''}${q.active ? ' is-active' : ''}${q.locked ? ' is-locked' : ''}" title="${esc(q.detail || '')}">
        <div class="sdh-quest-main">
          <b>${esc(q.title)}</b>
          <small>${esc(q.detail || '')}</small>
        </div>
        <button type="button" class="sdh-btn sdh-quest-go" data-act="quest-start" data-quest="${esc(q.id)}" ${q.locked ? 'disabled' : ''}>
          ${q.locked ? ICON.lock : q.done ? ICON.check : ICON.play}<span>${q.locked ? 'Locked' : q.done ? 'Replay' : q.active ? 'Active' : 'Start'}</span>
        </button>
      </li>`).join('');
  }

  setDaily(daily) {
    this.daily = daily || null;
    this.renderDaily();
    this.renderChallenges();
  }

  renderDaily() {
    const card = this.q('.sdh-daily');
    const d = this.daily;
    card.classList.toggle('is-empty', !d);
    card.classList.toggle('is-done', Boolean(d?.done));
    const set = (k, v) => { this.q(`[data-d="${k}"]`).textContent = v; };
    this.q('[data-d="contracts"]').innerHTML = [...(d?.contracts || []), ...(d?.regional ? [d.regional] : [])].map((c) => `
      <li class="${c.done ? 'is-done' : ''}"><span>${c.done ? ICON.check : ''}${esc(c.text)}</span><b class="sdh-num">${c.done ? 'Done' : `${formatContract(c.progress)}/${formatContract(c.goal)}`}</b><i style="transform:scaleX(${c.goal ? c.progress / c.goal : 0})"></i></li>`).join('');
    if (!d) {
      set('text', 'No challenge today');
      set('mode', ''); set('xp', ''); set('streak', '0'); set('btn', 'Start');
      this.q('[data-act="daily"]').disabled = true;
      return;
    }
    const extra = [d.timeOfDay ? d.timeOfDay.charAt(0).toUpperCase() + d.timeOfDay.slice(1) : '', d.clean ? 'No resets' : ''].filter(Boolean).join(' · ');
    set('text', d.text || '');
    set('mode', `${d.modeLabel || d.modeId}${extra ? ` · ${extra}` : ''}`);
    set('xp', d.done ? 'Completed' : `+${formatInt(d.xp)} XP${d.boost > 1 ? ` · x${d.boost} streak` : ''}`);
    set('streak', String(d.streak || 0));
    set('btn', d.done ? 'Replay' : 'Start');
    // Seven days in a row, each paying more (streakBoost): ticked days, today, and what tomorrow is worth.
    const filled = Math.min(7, d.streak);
    const today = d.done ? -1 : Math.min(6, d.streak);
    this.q('[data-d="week"]').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const state = i < filled ? 'is-done' : i === today ? 'is-today' : '';
      return `<li class="${state}" title="Day ${i + 1}: x${streakBoost(i + 1)} rewards"><span>${i < filled ? ICON.check : `D${i + 1}`}</span><small class="sdh-num">x${streakBoost(i + 1)}</small></li>`;
    }).join('');
    this.q('[data-act="daily"]').disabled = false;
    this.q('.sdh-daily .sdh-streak').classList.toggle('is-hot', (d.streak || 0) > 0);
  }

  /** @param {{id:string, name:string, level:number, modeLabel:string, isMe:boolean}[]} players */
  setPlayers(players) {
    this.players = Array.isArray(players) ? players : [];
    this.renderPlayers();
    this.renderOnlineChip();
  }

  renderPlayers() {
    const list = this.q('.sdh-players-list');
    const n = this.players.length;
    this.q('[data-p="playersCount"]').textContent = String(n);
    this.q('.sdh-players').classList.toggle('is-empty', n === 0);
    list.innerHTML = n ? this.players.map((p) => `
      <li class="${p.isMe ? 'is-me' : ''}"><span class="sdh-lv-badge sdh-lv-sm sdh-num">${esc(p.level)}</span><b>${esc(p.name)}</b>${p.isMe ? '<em>you</em>' : ''}<small>${esc(p.modeLabel || '')}</small></li>`).join('')
      : '<li class="sdh-players-none">No other drivers on the mountain right now.</li>';
    const dots = this.q('[data-hub="convoyDots"]');
    if (dots) {
      const shown = this.players.slice(0, 4);
      dots.innerHTML = shown.length
        ? shown.map((p) => `<span class="sdh-convoy-avatar${p.isMe ? ' is-me' : ''}" title="${esc(p.name)}">${esc((p.name || 'D').charAt(0).toUpperCase())}</span>`).join('')
        : '<span class="sdh-convoy-avatar is-me">D</span>';
    }
  }

  /** @param {{name:string, kind:'pb'|'leaderboard', visible?:boolean}|null} ghost */
  setGhost(ghost) {
    this.ghost = ghost || null;
    this.renderGhost();
  }

  renderGhost() {
    const chip = this.q('.sdh-ghost-chip');
    const g = this.ghost;
    chip.classList.toggle('is-on', Boolean(g));
    chip.classList.toggle('is-hidden-ghost', Boolean(g) && g.visible === false);
    chip.querySelector('span').textContent = g ? (g.visible === false ? 'Ghost off' : g.kind === 'pb' ? 'Local best' : g.kind === 'rival' ? `Pace ghost · ${g.name}` : g.kind === 'pace' ? 'Bronze pace' : `Recording · ${g.name}`) : '';
    this.q('.sdh-ghost-delta .sdh-k').textContent = ({ rival: 'PACE RIVAL', pb: 'MY BEST', pace: 'BRONZE PACE', leaderboard: 'RECORDING' })[g?.kind] || 'GHOST';
  }

  /** @param {import('../core/contracts.js').CareerEvent} event Queued: one card at a time. */
  notify(event) {
    if (!event || !event.title) return;
    // The live fitted label and highlighted hardware confirm an install without covering the engine.
    if (event.slotId && this.garageTray === 'upgrades' && this.isGarageShowcaseActive()) return;
    if (this.driving) {
      this.heldNotify.push(event);
      if (this.heldNotify.length > 30) this.heldNotify.shift();
      return;
    }
    this.notifyQueue.push(event);
    if (this.notifyQueue.length > 8) this.notifyQueue.shift();
    this.pumpNotify();
  }

  pumpNotify() {
    if (this.notifyBusy || !this.notifyQueue.length) return;
    const ev = this.notifyQueue.shift();
    this.notifyBusy = true;
    const type = ['achievement', 'levelUp', 'unlock', 'medal', 'daily', 'highlight'].includes(ev.type) ? ev.type : 'achievement';
    const tier = type === 'medal' ? MEDAL_TIERS.find((t) => `${ev.title} ${ev.detail || ''}`.toLowerCase().includes(t)) : null;
    const icon = type === 'medal' ? medalBadge(tier || 'gold', ' sdh-medal-md')
      : type === 'levelUp' ? `<span class="sdh-lv-badge sdh-num">${esc((ev.title.match(/\d+/) || ['↑'])[0])}</span>`
        : type === 'daily' ? ICON.flame : type === 'unlock' ? ICON.car : type === 'highlight' ? ICON.flag : ICON.medal;
    const kicker = { achievement: 'Achievement', levelUp: 'Level up', unlock: 'Unlocked', medal: 'Medal', daily: 'Daily challenge', highlight: 'From your run' }[type];
    const item = document.createElement('div');
    item.className = `sdh-notify is-${type}`;
    item.innerHTML = `<span class="sdh-notify-icon">${icon}</span>
      <span class="sdh-notify-main"><small>${kicker}</small><b>${esc(ev.title)}</b>${ev.detail ? `<span>${esc(ev.detail)}</span>` : ''}</span>
      ${Number.isFinite(ev.xp) && ev.xp > 0 ? `<span class="sdh-notify-xp sdh-num">+${formatInt(ev.xp)} XP</span>` : ''}`;
    this.toastsEl.prepend(item);
    this.later(() => item.classList.add('is-leaving'), 3000);
    this.later(() => {
      item.remove();
      this.notifyBusy = false;
      this.pumpNotify();
    }, 3400);
  }

  // ---------------------------------------------------------------- hill-road moments

  /** 'calm' (free roam: speed stone, minimap, player chip only) or 'race' (full telemetry). */
  setHudMode(mode) {
    this.hudMode = mode === 'calm' ? 'calm' : 'race';
    this.el.classList.toggle('is-calm', this.hudMode === 'calm');
  }

  /**
   * Milestone stone that slides up from the bottom edge. Queued: one at a time, ~1.8 s each.
   * @param {{index:number, total:number, split:(number|null), label?:string, km:(number|null)}} cp
   */
  showCheckpoint(cp = {}) {
    this.cpQueue = this.cpQueue || [];
    this.cpQueue.push(cp);
    if (this.cpQueue.length > 6) this.cpQueue.shift();
    this.pumpCheckpoint();
  }

  pumpCheckpoint() {
    if (this.cpBusy || !this.cpQueue?.length) return;
    const cp = this.cpQueue.shift();
    this.cpBusy = true;
    const km = Number.isFinite(cp.km) ? (cp.km >= 10 ? Math.round(cp.km) : Math.round(cp.km * 10) / 10) : null;
    const count = Number.isFinite(cp.index) && Number.isFinite(cp.total) ? `${cp.index}/${cp.total}` : '';
    const split = Number.isFinite(cp.split)
      ? `<em class="sdh-cp-split sdh-num ${cp.split < 0 ? 'is-ahead' : cp.split > 0 ? 'is-behind' : 'is-even'}">${formatDelta(cp.split)}</em>` : '';
    // One slim strip at the top: label, count, distance to the next gate, and the split if there is one.
    const el = document.createElement('div');
    el.className = 'sdh-cp';
    el.innerHTML = `
      <span class="sdh-cp-cap">${esc(cp.label || 'CHECKPOINT')}</span>
      ${count ? `<b class="sdh-cp-big sdh-num">${esc(count)}</b>` : ''}
      ${km != null ? `<span class="sdh-cp-sub sdh-num">${distanceLabel(km * 1000, this.settings.units).toUpperCase()}</span>` : ''}${split}`;
    this.q('.sdh-checkpoints').appendChild(el);
    this.later(() => el.classList.add('is-leaving'), 1500);
    this.later(() => {
      el.remove();
      this.cpBusy = false;
      this.pumpCheckpoint();
    }, 1800);
  }

  /** Yellow-and-black hill-road slogan board for ~2.5 s. Random original slogan when text is omitted. */
  showSlogan(text) {
    const board = this.q('.sdh-slogan');
    const list = slogansFor(this.mapId);
    const line = text || list[Math.floor(Math.random() * list.length)];
    board.querySelector('span').textContent = line;
    board.classList.remove('is-on');
    void board.offsetWidth; // restart the drop-in animation (event-time only, never per frame)
    board.classList.add('is-on');
    if (this.sloganTimer) clearTimeout(this.sloganTimer);
    this.sloganTimer = this.later(() => board.classList.remove('is-on'), 2500);
    return line;
  }

  millSpeed(text) {
    const chip = this.q('.sdh-mill-speed');
    if (!chip) return;
    clearTimeout(this.millTimer);
    chip.textContent = text;
    chip.hidden = !text;
    if (text) this.millTimer = this.later(() => { chip.hidden = true; }, 2600);
  }

  driftOutcome(reason, bank) {
    const label = { bank: 'Banked', expired: 'Link expired', impact: 'Impact · slide lost',
      spin: 'Spin · slide lost', roll: 'Roll · slide lost', air: 'Airborne · slide lost', water: 'Water · slide lost' }[reason];
    if (label) this.flashStyleCallout({ kind: reason === 'bank' ? 'bank' : 'lost', label, bonus: reason === 'bank' ? bank : 0 });
  }

  flashDriveSafe() {
    const v = this.v;
    v.driftStamp.set(true);
    if (this.stampTimer) clearTimeout(this.stampTimer);
    this.stampTimer = this.later(() => v.driftStamp.set(false), 900);
  }

  /** Pop a dynamic style maneuver banner above the drift combo meter (Wall Tap, Reverse Entry, etc.). */
  flashStyleCallout(ev) {
    if (!ev || !ev.label) return;
    const el = this.q('.sdh-drift-style');
    if (!el) return;
    el.querySelector('span').textContent = String(ev.label);
    el.querySelector('em').textContent = Number.isFinite(ev.bonus) && ev.bonus > 0 ? `+${formatInt(ev.bonus)}` : '';
    el.dataset.kind = ev.kind || 'transition';
    el.classList.remove('is-on');
    void el.offsetWidth;
    el.classList.add('is-on');
    if (this.styleTimer) clearTimeout(this.styleTimer);
    this.styleTimer = this.later(() => el.classList.remove('is-on'), 1350);
  }

  /** Update the finish ticket XP/CR displays after claiming a 2x rewarded bonus. */
  applyAdDoubleBonus(bonus) {
    if (!bonus) return;
    const xpEl = this.q('[data-r="xp"]');
    const crEl = this.q('[data-r="cr"]');
    // The tiles carry the unit underneath; data-count changes so a running count-up stops.
    if (xpEl) { xpEl.dataset.count = String(bonus.xpBonus * 2); xpEl.textContent = `+${formatInt(bonus.xpBonus * 2)}`; }
    if (crEl) { crEl.dataset.count = String(bonus.crBonus * 2); crEl.textContent = `+${formatInt(bonus.crBonus * 2)}`; }
    const dbl = this.q('[data-act="double-rewards"]');
    if (dbl) dbl.hidden = true;
    if (bonus.level) {
      const bar = this.q('.sdh-panel-finish .sdh-xp i');
      const lv = this.q('.sdh-panel-finish [data-x="lv"]');
      if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, bonus.level.fraction || 0))})`;
      if (lv) lv.textContent = String(bonus.level.level);
    }
  }

  // ---------------------------------------------------------------- per-frame

  setModeLayout(session) {
    // Regions share mode IDs and layouts. The title has its own cached text writer.
    this.v.modeLabel.set(session.modeLabel || this.modes.find((m) => m.id === session.modeId)?.label || '');
    const laps = session.laps || 0;
    const kind = laps > 0 ? 'time' : (session.timeLimit != null || session.timeLeft != null) ? 'score' : 'roam';
    const hasRaceLimit = kind === 'time' && session.timeLeft != null;
    const key = `${this.mapId}|${session.modeId}|${kind}|${laps}|${hasRaceLimit ? 1 : 0}|${this.profile?.rookie}`;
    if (key === this.modeKey) return;
    this.modeKey = key;
    this.modeKind = kind;
    this.hasRaceLimit = hasRaceLimit;
    const [a, b, c] = this.v.rows;
    this.medalGoal = null;
    if (kind === 'time' && hasRaceLimit && this.profile?.rookie && !this.records?.[session.modeId]?.time) {
      const bronze = medalTargets(trackKey(this.mapId, session.modeId))?.bronze;
      if (Number.isFinite(bronze)) this.medalGoal = bronze;
    }
    c.el.classList.remove('is-warn', 'is-crit');
    if (kind === 'time') {
      a.k.set(this.medalGoal ? 'BRONZE' : 'LAST'); b.k.set('BEST');
      a.el.classList.toggle('is-goal', Boolean(this.medalGoal));
      a.show.set(true); b.show.set(!this.medalGoal);
      if (hasRaceLimit) {
        c.k.set('TIME LEFT'); c.show.set(true);
      } else {
        c.k.set('TOTAL'); c.show.set(laps > 1);
      }
    } else if (kind === 'score') {
      a.el.classList.toggle('is-goal', false);
      a.k.set('SCORE'); b.k.set('BEST'); c.k.set('');
      a.show.set(true); b.show.set(true); c.show.set(false);
    } else {
      a.k.set(''); b.k.set(''); c.k.set('');
      a.show.set(false); b.show.set(false); c.show.set(false);
    }
    for (const r of this.v.rows) r.v.raw = undefined;
    this.v.progressOn.set(kind !== 'roam');
    this.v.lap.raw = undefined;
  }

  rebuildGauge(rpmMax) {
    // Prayer-flag tachometer: blocks light left to right; the scale runs ~8 % past the redline.
    this.gaugeMax = Math.max(1000, rpmMax * 1.08);
    this.rpmMax = rpmMax;
    const red = rpmMax / this.gaugeMax;
    const tach = this.q('.sdh-tach');
    tach.replaceChildren();
    this.tachFlags = [];
    for (let i = 0; i < TACH_BLOCKS; i += 1) {
      const b = document.createElement('i');
      const zoneRed = (i + 1) / TACH_BLOCKS > red + 1e-6;
      b.className = `is-${TACH_COLORS[i % TACH_COLORS.length]}${zoneRed ? ' is-redzone' : ''}`;
      tach.appendChild(b);
      this.tachFlags.push(new Flag(b, 'is-lit'));
    }
    this.tachLit = -1;
  }

  /** @param {import('../core/contracts.js').HudFrame} f */
  update(f) {
    if (!f) return;
    const v = this.v;
    const mph = this.settings.units === 'mph';

    // Speedometer -----------------------------------------------------
    const speed = speedValue(Math.abs(f.speedKmh || 0), this.settings.units);
    v.speed.setKey(speed, String);
    v.speedFast.set(speed >= (mph ? 102 : 165) || Boolean(f.boosting));
    // The pulse is tied to boost onset and ends even while the button is held.
    const kmh = Math.abs(f.speedKmh || 0);
    const fxTime = performance.now();
    if (f.boosting && !this.fxBoosting) this.fxStarted = fxTime;
    this.fxBoosting = Boolean(f.boosting);
    const fx = speedStreaks(kmh, fxTime - (this.fxStarted ?? -Infinity), this.reducedMotion?.matches);
    if (fx !== this.speedFx) {
      this.speedFx = fx;
      this.speedFxEl ??= this.q('.sdh-speedfx');
      this.speedFxEl.style.setProperty('--fx', String(Math.max(0, fx)));
      this.speedFxEl.classList.toggle('is-wind', fx > 0); // animate only while visible: an idle infinite animation still costs a composite every frame
    }
    const gear = f.gear ?? 'N';
    v.gear.setKey(gear, String);
    // A quick punch on each shift (event-time only; nothing animates while the gear holds).
    if (gear !== this.lastGear) {
      if (this.lastGear !== undefined && !this.reducedMotion?.matches) {
        this.q('.sdh-gear')?.animate?.([{ transform: 'skewX(-10deg) scale(1.35)', color: 'var(--marigold)' }, { transform: 'skewX(-10deg) scale(1)' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' });
      }
      this.lastGear = gear;
    }
    v.reverse.set(gear === 'R');
    const rpmMax = f.rpmMax > 0 ? f.rpmMax : 7000;
    if (rpmMax !== this.rpmMax) this.rebuildGauge(rpmMax);
    const rpm = Math.max(0, f.rpm || 0);
    const lit = Math.round(Math.min(1, rpm / this.gaugeMax) * TACH_BLOCKS);
    if (lit !== this.tachLit) {
      this.tachLit = lit;
      for (let i = 0; i < TACH_BLOCKS; i += 1) this.tachFlags[i].set(i < lit);
    }
    const ratio = rpm / rpmMax;
    v.redzone.set(ratio >= 0.97);
    v.shift.set(ratio >= 0.9 && typeof gear === 'number');
    v.gas.setKey(Math.round((f.throttle || 0) * 20), (k) => `scaleY(${k / 20})`);
    v.brake.setKey(Math.round((f.brake || 0) * 20), (k) => `scaleY(${k / 20})`);
    v.nitroOff.set(f.boost === null);
    const boost = Math.max(0, Math.min(100, f.boost ?? 0));
    v.nitro.setKey(Math.round(boost * 2), (k) => `scaleX(${k / 200})`);
    v.nitroLow.set(boost < 15);
    // Filling (drifting, near misses): the bar glows so the player sees where N2O comes from.
    v.nitroCharge.set(boost > (this.lastBoost ?? boost) + 0.001);
    this.lastBoost = boost;
    v.boosting.set(Boolean(f.boosting));
    v.accelerating.set(f.throttle > .2);
    v.sliding.set(f.drift?.active);
    v.braking.set(f.brake > .1);
    // The touch N2O button shows its own tank, since the meter is hidden on phones.
    const tank = Math.round(boost / 5);
    if (tank !== this.touchTank) {
      this.touchTank = tank;
      const button = this.touchRoot.querySelector('.sdt-boost');
      button?.style.setProperty('--fill', String(tank / 20));
      button?.classList.toggle('is-empty', tank < 1);
    }

    // Session -----------------------------------------------------------
    const s = f.session;
    const d = f.drift;
    const total = driftTotal(d);
    if (s) {
      this.setModeLayout(s);
      const kind = this.modeKind;
      if (kind === 'time') {
        const lapKey = s.lap * 1000 + s.laps;
        v.lap.setKey(lapKey, () => `LAP ${Math.min(s.lap, s.laps)}/${s.laps}`);
        v.mainTime.setKey(Math.floor((s.lapTime || 0) * 100), (cs) => formatTime(cs / 100));
        v.mainWarn.set(false);
        const [a, b, c] = v.rows;
        a.v.setKey(this.medalGoal ?? s.lastLap ?? -1, (t) => (t < 0 ? '--:--.--' : formatTime(t)));
        b.v.setKey(s.bestLap ?? -1, (t) => (t < 0 ? '--:--.--' : formatTime(t)));
        a.good.set(s.lastLap != null && s.lastLap === s.bestLap);
        if (this.hasRaceLimit) {
          const left = Math.max(0, s.timeLeft ?? 0);
          c.v.setKey(Math.floor(left * 10), (ds) => formatTime(ds / 10).slice(0, -1));
          c.el.classList.toggle('is-warn', left <= 15 && left > 5);
          c.el.classList.toggle('is-crit', left <= 5);
        } else {
          c.el.classList.remove('is-warn', 'is-crit');
          if (s.laps > 1) c.v.setKey(Math.floor((s.elapsed || 0) * 10), (ds) => formatTime(ds / 10).slice(0, -1));
        }
      } else if (kind === 'score') {
        v.lap.set('TIME LEFT');
        const left = Math.max(0, s.timeLeft ?? 0);
        v.mainTime.setKey(Math.floor(left * 100), (cs) => formatTime(cs / 100));
        v.mainWarn.set(left < 10);
        const [a, b] = v.rows;
        a.v.setKey(total, formatInt);
        const best = this.records[s.modeId]?.score;
        b.v.setKey(Number.isFinite(best) ? best : -1, (n) => (n < 0 ? '—' : formatInt(n)));
      } else {
        v.lap.set('FREE ROAM');
        v.mainTime.setKey(Math.floor((s.elapsed || 0) * 10), (ds) => formatTime(ds / 10).slice(0, -1));
        v.mainWarn.set(false);
      }
      if (kind !== 'roam') v.progress.setKey(Math.round(Math.max(0, Math.min(1, s.progress || 0)) * 500), (k) => `scaleX(${k / 500})`);
      v.timing.set(kind !== 'roam' && (s.elapsed || 0) > 0);
      v.wrongWay.set(Boolean(s.wrongWay));
      v.offRoad.set(Boolean(s.offRoad) && !s.wrongWay);
      // Races put the car back after OFF_TRACK_RESET seconds off the road: count it down on the warning.
      const back = kind !== 'roam' && s.offRoad ? Math.max(0, Math.ceil(OFF_TRACK_RESET - (s.offRoadFor || 0))) : null;
      if (back !== this.offRoadBack) {
        this.offRoadBack = back;
        this.offRoadTextEl ??= this.q('.sdh-offroad-text');
        if (this.offRoadTextEl) this.offRoadTextEl.textContent = back === null ? 'Off road' : `Off track · reset in ${back}s ·`;
      }
    }

    // Live Ghost Split Delta ---------------------------------------------
    const gd = f.ghostDelta;
    const hasDelta = this.ghost?.visible !== false && Number.isFinite(gd) && s && this.modeKind === 'time';
    v.ghostDeltaOn.set(hasDelta);
    if (hasDelta) {
      const q = Math.round(gd * 100);
      v.ghostDeltaVal.setKey(q, (v100) => formatDelta(v100 / 100));
      v.ghostDeltaAhead.set(q <= -1);
      v.ghostDeltaBehind.set(q >= 1);
    }

    // Drift combo --------------------------------------------------------
    if (d) {
      const alive = d.active || (d.bank > 0 && d.comboTimer > 0);
      // Drift Attack keeps the breakdown after a loss or timeout, without the combo meter.
      v.driftOn.set(alive || (this.modeKind === 'score' && d.bank > 0));
      v.driftSettled.set(!alive && this.modeKind === 'score');
      v.driftBank.setKey(d.bank || 0, formatInt);
      v.driftLive.setKey(d.score || 0, formatInt);
      v.driftScore.setKey(total, formatInt);
      v.driftActive.set(Boolean(d.active));
      if (alive) {
        const ideal = Math.round(d.idealAngleDeg ?? 38);
        v.driftBand.setKey(ideal, (n) => `AIM ${n - 8}–${n + 8}°`);
        v.driftInBand.set(Math.abs(Math.round(Math.abs(d.angleDeg || 0)) - ideal) <= 8);
        const tenths = Math.floor(Math.min(5, Math.max(1, d.multiplierExact ?? d.multiplier ?? 1)) * 10);
        v.driftGrow.setKey(tenths, (k) => String(1 + Math.min(0.24, (k / 10 - 1) * 0.06)));
        v.driftAngle.setKey(Math.round(Math.abs(d.angleDeg || 0)), (n) => `${n}°`);
        v.driftMult.setKey(tenths, (n) => `×${(n / 10).toFixed(1)}`);
        const t = d.comboWindow > 0 ? Math.max(0, Math.min(1, d.comboTimer / d.comboWindow)) : 0;
        v.driftTimer.setKey(Math.round(t * 200), (k) => `scaleX(${k / 200})`);
      }
    }

    // Altitude and grade ---------------------------------------------------
    const alt = (f.altitude || 0) * (mph ? M_TO_FT : 1);
    v.alt.setKey(Math.round(alt), formatInt);
    const grade = f.grade || 0;
    const g10 = Math.round(grade * 10);
    v.grade.setKey(g10, (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n / 10).toFixed(1)}%`);
    v.gradeTilt.setKey(Math.round(Math.max(-30, Math.min(30, grade))), (n) => `scaleX(${n < 0 ? -1 : 1})`);
    v.gradeSteep.set(Math.abs(grade) >= 10);
    v.gradeDown.set(grade < -0.5);

    // Minimap -------------------------------------------------------------
    const p = f.position;
    if (p && this.screen === 'race') {
      const heading = f.heading || 0;
      this.minimap.update(p.x, p.z, heading);
      this.elevation.update(f.altitude || 0, p.x, p.z, performance.now());
      if (!this.lastCar) this.lastCar = { x: 0, z: 0, heading: 0 };
      this.lastCar.x = p.x;
      this.lastCar.z = p.z;
      this.lastCar.heading = heading;
    }

    // Camera chip shown briefly after a change ------------------------------
    if (f.camera && f.camera !== this.cameraLabel) {
      const first = this.cameraLabel === undefined;
      this.cameraLabel = f.camera;
      v.camChip.set(String(f.camera).toUpperCase());
      if (!first) {
        v.camChipOn.set(true);
        if (this.camTimer) clearTimeout(this.camTimer);
        this.camTimer = this.later(() => v.camChipOn.set(false), 1400);
      }
    }

    if (this.debugVisible && f.debug !== undefined && f.debug !== this.debugText) {
      this.debugText = f.debug;
      this.debugEl.textContent = f.debug;
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.garageSheet) URL.revokeObjectURL(this.garageSheet);
    clearInterval(this.checkinTick);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('resize', this.onWindowResize);
    window.visualViewport?.removeEventListener('resize', this.onWindowResize);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    this.touchRoot.removeEventListener('touchmodechange', this.onTouchMode);
    this.el.removeEventListener('click', this.onClick);
    this.el.removeEventListener('wheel', this.onStripWheel);
    this.overviewObserver?.disconnect();
    this.trayObserver?.disconnect();
    this.stageObserver?.disconnect();
    this.awardsObserver?.disconnect();
    this.driftBg?.destroy();
    this.driftBg = null;
    for (const id of this.timers) clearTimeout(id);
    clearInterval(this.loadingSloganTimer);
    this.timers.clear();
    this.minimap.destroy();
    this.elevation.destroy();
    this.el.remove();
    if (this.injectedStyles) {
      stylesRefCount -= 1;
      if (stylesRefCount <= 0) {
        document.querySelector('link[data-sdh-styles]')?.remove();
        document.querySelector('link[data-sdh-theme]')?.remove();
      }
    }
  }
}
