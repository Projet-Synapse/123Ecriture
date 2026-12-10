// ✒️ 123ECRITURE — lib/properties/systemDates.ts — dates « Créé/Modifié » : clés de l'utilisatrice vs clés système
//////////////////////////////////////////////////////////////////////////////
//
// Pourquoi ce fichier (bug v0.5.6, « la propriété Modifié se duplique ») :
// l'app matérialise à chaque sauvegarde ses clés système `created` /
// `modified` (voir ensureTimestamps dans frontmatter.ts). Une note venue
// d'Obsidian porte souvent DÉJÀ sa propre date de modification sous un
// autre nom — `Modifié`, `✏️ Modifié`, `modifié`, `updated`,
// `last modified`... (Templater, « Update time on edit »...). L'app
// ajoutait alors `modified` À CÔTÉ : deux lignes « Modifié » dans le
// panneau Propriétés, et chaque note modifiée recevait le doublon.
//
// Règle désormais : la clé de l'UTILISATRICE gagne.
//   • findDateAlias repère une clé « alias » de date de création ou de
//     modification, nom normalisé (casse, accents NFC/NFD, emoji,
//     ponctuation ignorés). La clé EXACTE `created`/`modified` reste la
//     clé système et n'est jamais un alias.
//   • Alias de modification présent → l'app n'écrit plus `modified` ; elle
//     actualise l'alias en CONSERVANT son format d'origine
//     (« 12 août 2026 - 12:19 » reste au même format) — sauf si
//     l'utilisatrice vient de le modifier à la main (sa valeur est
//     gardée), ou si le format n'est pas reconnu (valeur laissée telle
//     quelle : jamais de réécriture hasardeuse).
//   • Doublon DÉJÀ écrit dans un fichier : `modified` est retiré à la
//     sauvegarde suivante, seulement si sa valeur ressemble à une date
//     (ce que l'app y écrivait) — une valeur texte libre est conservée.
//   • Alias de création présent → `created` n'est plus ajouté (un
//     `created` déjà écrit est conservé : c'est une vraie information).
//
// SOMMAIRE :
//   1. Normalisation des noms et alias reconnus
//   2. findDateAlias / isAppDateValue
//   3. formatDateLike — nouvelle date au format d'une valeur existante
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Normalisation des noms et alias reconnus //////////////////////////

// Nom de clé comparable : NFD + diacritiques retirés (« Modifié » NFC et
// NFD donnent la même chose), tout ce qui n'est ni lettre ni chiffre
// (emoji ✏️, `_`, `-`, `:`) devient un espace, minuscules.
export function normalizePropertyKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

const MODIFIED_ALIASES = new Set([
  'modified',
  'modifie',
  'modifiee',
  'modifier',
  'modifie le',
  'modification',
  'date modification',
  'date de modification',
  'derniere modification',
  'date de derniere modification',
  'mis a jour',
  'mise a jour',
  'maj',
  'updated',
  'updated at',
  'update',
  'last modified',
  'last updated',
  'last edited',
  'modified at',
  'modified date',
  'modified on',
  'date modified',
  'date updated',
  'edited',
  'mtime',
]);

const CREATED_ALIASES = new Set([
  'created',
  'cree',
  'creee',
  'cree le',
  'creation',
  'date creation',
  'date de creation',
  'created at',
  'created on',
  'created date',
  'creation date',
  'date created',
  'ctime',
]);

export type SystemDateKind = 'created' | 'modified';

//////// 2. findDateAlias / isAppDateValue ////////////////////////////////////

// Première clé de l'utilisatrice qui désigne la même date que la clé
// système `kind` (null si aucune). La clé système elle-même est exclue.
export function findDateAlias(data: Record<string, unknown>, kind: SystemDateKind): string | null {
  const aliases = kind === 'modified' ? MODIFIED_ALIASES : CREATED_ALIASES;
  for (const key of Object.keys(data)) {
    if (key === kind) continue;
    if (aliases.has(normalizePropertyKey(key))) return key;
  }
  return null;
}

// Valeur du type de celles que l'app écrit dans `created`/`modified` (date
// ISO ou Date js-yaml) — seule une telle valeur est retirée au
// dédoublonnage ; un texte libre est conservé.
export function isAppDateValue(value: unknown): boolean {
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  if (typeof value !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(value.trim());
}

//////// 3. formatDateLike — nouvelle date au format d'une valeur existante ///

export const FRENCH_MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];
// Abréviations usuelles (Intl fr-FR, moment fr) — comparées sans accents
// ni point final.
const FRENCH_MONTHS_SHORT = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
export const FRENCH_WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const stripAccents = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function matchCase(sample: string, word: string): string {
  if (sample === sample.toUpperCase() && sample !== sample.toLowerCase()) return word.toUpperCase();
  if (sample[0] && sample[0] === sample[0].toUpperCase() && sample[0] !== sample[0].toLowerCase()) {
    return word[0].toUpperCase() + word.slice(1);
  }
  return word;
}

// Rend `date` (heure LOCALE de l'appareil) dans le même format que
// `sample`, ou null si le format de `sample` n'est pas reconnu (l'appelant
// laisse alors la valeur intacte). Formats reconnus :
//   • Date js-yaml (valeur non guillemetée `2026-08-12`) → Date
//   • ISO : `2026-08-12`, `2026-08-12T12:19`, `2026-08-12 12:19:05`,
//     `2026-08-12T10:19:05.000Z` (rendu en UTC comme toISOString)
//   • `12/08/2026`, `12/08/2026 12:19`, `12-08-2026`
//   • français long : `12 août 2026`, `12 août 2026 - 12:19`,
//     `mercredi 12 août 2026 à 12h19`, `12 oct. 2026, 16:42`
export function formatDateLike(sample: unknown, date: Date): string | Date | null {
  if (sample instanceof Date) {
    // js-yaml : une date seule (`2026-08-12`) devient minuit UTC — on garde
    // une date seule (jour LOCAL) ; sinon l'instant exact.
    const isDateOnly =
      sample.getUTCHours() === 0 && sample.getUTCMinutes() === 0 && sample.getUTCSeconds() === 0 && sample.getUTCMilliseconds() === 0;
    return isDateOnly ? new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) : new Date(date.getTime());
  }
  if (typeof sample !== 'string') return null;
  const s = sample.trim();
  if (!s) return null;

  // ISO et variantes.
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:([T ])(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (iso) {
    const [, , , , sep, , , sec, ms, zone] = iso;
    if (zone) return zone === 'Z' && ms ? date.toISOString() : zone === 'Z' ? date.toISOString().replace(/\.\d{3}Z$/, 'Z') : null;
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    if (!sep) return day;
    let out = `${day}${sep}${pad(date.getHours())}:${pad(date.getMinutes())}`;
    if (sec !== undefined) out += `:${pad(date.getSeconds())}`;
    if (ms) out += `.${pad(date.getMilliseconds(), 3)}`;
    return out;
  }

  // Numérique jour/mois/année.
  const dmy = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?:(\s+(?:à\s+)?|,\s*|\s*-\s*)(\d{1,2})([:h])(\d{2}))?$/.exec(s);
  if (dmy) {
    const [, d, sep, m, , timeSep, h, timeChar] = dmy;
    const dd = d.length === 2 ? pad(date.getDate()) : String(date.getDate());
    const mm = m.length === 2 ? pad(date.getMonth() + 1) : String(date.getMonth() + 1);
    let out = `${dd}${sep}${mm}${sep}${date.getFullYear()}`;
    if (timeSep !== undefined) {
      const hh = h.length === 2 ? pad(date.getHours()) : String(date.getHours());
      out += `${timeSep}${hh}${timeChar}${pad(date.getMinutes())}`;
    }
    return out;
  }

  // Français long.
  const fr =
    /^(?:(\p{L}+)(,?\s+))?(\d{1,2})(\s+)(\p{L}+)(\.?)(\s+)(\d{4})(?:(\s+(?:à\s+)?|,\s*|\s*-\s*)(\d{1,2})([:h])(\d{2}))?$/u.exec(s);
  if (fr) {
    const [, weekday, weekdaySep, d, sp1, month, dot, sp2, , timeSep, h, timeChar] = fr;
    if (weekday && !FRENCH_WEEKDAYS.includes(stripAccents(weekday))) return null;
    const monthKey = stripAccents(month);
    const longIndex = FRENCH_MONTHS.findIndex((name) => stripAccents(name) === monthKey);
    const shortIndex = FRENCH_MONTHS_SHORT.findIndex((name) => stripAccents(name) === monthKey);
    if (longIndex < 0 && shortIndex < 0) return null;
    // Forme courte seulement si l'échantillon était abrégé (point ou
    // abréviation distincte du nom complet, ex. « oct. »).
    const short = longIndex < 0 || (dot === '.' && shortIndex >= 0);
    const monthName = short ? FRENCH_MONTHS_SHORT[date.getMonth()] : FRENCH_MONTHS[date.getMonth()];
    // Un mois court identique au long (mai, juin, mars, août) ne prend pas de point.
    const monthDot = short && dot && monthName !== FRENCH_MONTHS[date.getMonth()] ? '.' : '';
    const dd = d.length === 2 ? pad(date.getDate()) : String(date.getDate());
    let out = '';
    if (weekday) out += `${matchCase(weekday, FRENCH_WEEKDAYS[date.getDay()])}${weekdaySep}`;
    out += `${dd}${sp1}${matchCase(month, monthName)}${monthDot}${sp2}${date.getFullYear()}`;
    if (timeSep !== undefined) {
      const hh = h.length === 2 ? pad(date.getHours()) : String(date.getHours());
      out += `${timeSep}${hh}${timeChar}${pad(date.getMinutes())}`;
    }
    return out;
  }
  return null;
}
