// The illustrated role cards (build/14 section 2.1). Each role has a picture in public/cards, except the Examiner,
// whose card is the HTML face below with the Hunters' eye emblem. The face is always rendered under the picture, so
// a picture that fails to load uncovers it. The card text is copied exactly from the printed cards.

import type { Role } from '../shared/protocol.js';
import { escapeHtml } from './dom.js';

export type RoleCardKey = 'hunter' | 'guardian' | 'examiner' | 'infiltrator' | 'mastermind';

interface CardFace {
  title: string;
  side: 'hunter' | 'infiltrator';
  sections: [string, string][]; // label, text: exactly as printed on the card
  art: boolean; // a picture exists in public/cards
  sign: RoleCardKey; // which emblem stands for this role
}

const HUNTERS: [string, string] = ['Hunters', 'Find and vote out every Infiltrator to win.'];
const INFILTRATORS: [string, string] = ['Infiltrators', 'Blend in. Equal or outnumber the Hunters to win.'];

const FACES: Record<RoleCardKey, CardFace> = {
  hunter: { title: 'Hunters', side: 'hunter', sections: [HUNTERS, ['Your role', 'Observe. Question. Vote.']], art: true, sign: 'hunter' },
  guardian: { title: 'Guardian', side: 'hunter', sections: [HUNTERS, ['Special role', 'Shield one player each blackout, including yourself. Blocks Erase, not votes.']], art: true, sign: 'guardian' },
  examiner: { title: 'Examiner', side: 'hunter', sections: [HUNTERS, ['Special role', 'Examine one player each blackout and learn whether they are human or AI.']], art: false, sign: 'hunter' },
  infiltrator: { title: 'Infiltrator', side: 'infiltrator', sections: [INFILTRATORS, ['Blackout', 'Suggest a target to your Mastermind.']], art: true, sign: 'infiltrator' },
  mastermind: { title: 'Mastermind', side: 'infiltrator', sections: [INFILTRATORS, ['Special role', 'Choose the blackout target. Only your Erase counts.']], art: true, sign: 'mastermind' },
};

const ROOT = `${import.meta.env.BASE_URL}cards/`;

/** The card for a role: an Infiltrator who is the Mastermind gets the Mastermind card. */
export function roleCardKey(role: Role, isMastermind: boolean): RoleCardKey {
  if (role === 'infiltrator') return isMastermind ? 'mastermind' : 'infiltrator';
  return role;
}

/** The emblem for the role chip. */
export function roleSignHtml(key: RoleCardKey): string {
  return `<img class="role-sign" src="${escapeHtml(`${ROOT}${FACES[key].sign}-sign.webp`)}" alt="" draggable="false" />`;
}

/** The whole card: the HTML face, the picture over it when one exists, and the codename when given. */
export function roleArtHtml(key: RoleCardKey, codename?: string): string {
  const face = FACES[key];
  const you = codename === undefined ? '' : `You are ${codename}. `;
  const label = `${you}${face.title}. ${face.sections.map(([name, text]) => `${name}: ${text}`).join(' ')}`;
  const text = face.sections.map(([name, line]) => `<p><span>${escapeHtml(name)}</span>${escapeHtml(line)}</p>`).join('');
  const picture = face.art
    ? `<img class="role-art-picture" src="${escapeHtml(`${ROOT}${key}.webp`)}" alt="" draggable="false" />`
    : '';
  const name =
    codename === undefined
      ? ''
      : `<div class="role-art-you" aria-hidden="true"><span>You are</span><b>${escapeHtml(codename)}</b></div>`;
  return (
    `<div class="role-art ${face.side}" data-card="${key}" role="img" aria-label="${escapeHtml(label)}">` +
    '<div class="role-art-face" aria-hidden="true">' +
    '<span class="role-art-kicker brand-name">unverifAId</span>' +
    `<img class="role-art-sign" src="${escapeHtml(`${ROOT}${face.sign}-sign.webp`)}" alt="" draggable="false" />` +
    `<span class="role-art-title">${escapeHtml(face.title)}</span>` +
    '<span class="role-art-rule"></span>' +
    `<div class="role-art-text">${text}</div>` +
    '</div>' +
    picture +
    name +
    '</div>'
  );
}

/** A picture or sign that fails to load gets `broken`, which hides it and uncovers what lies under it. */
export function hideBrokenPictures(root: HTMLElement): void {
  root.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (typeof HTMLImageElement !== 'undefined' && target instanceof HTMLImageElement) target.classList.add('broken');
    },
    true,
  );
}

let preloaded = false;

/** Warms the cache with every card picture and every distinct sign, once per page. */
export function preloadRoleCards(): void {
  if (preloaded || typeof Image === 'undefined') return;
  preloaded = true;
  for (const [key, face] of Object.entries(FACES) as [RoleCardKey, CardFace][]) {
    if (face.art) new Image().src = `${ROOT}${key}.webp`;
    if (face.sign === key) new Image().src = `${ROOT}${key}-sign.webp`;
  }
}
