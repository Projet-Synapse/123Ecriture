// ✒️ 123ECRITURE — lib/mentions/wordIndex.ts — ensemble compact des mots d'une note (pré-filtre des mentions)
//////////////////////////////////////////////////////////////////////////////
//
// Pour chercher les mentions non liées d'un mot dans un gros coffre sans
// relire des milliers de notes à chaque fois, l'index des liens
// (lib/linkIndex) retient, pour CHAQUE note, l'ensemble de ses mots sous
// forme d'empreintes 32 bits (minuscules, triées, dédoublonnées), encodées
// en base64 : ~1,2 Ko pour une note de 300 mots différents, et le texte de
// la note n'est JAMAIS conservé.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans wordIndex.test.ts.
//   • Le pré-filtre est un SURENSEMBLE : une note qui contient réellement un
//     terme contient forcément les empreintes de tous ses mots → jamais de
//     faux négatif ; une collision d'empreinte ne donne qu'un faux positif,
//     écarté ensuite par la vraie recherche (mentionScan.ts).
//   • Mêmes frontières de mots que le reconnaisseur d'occurrences
//     (lettres, chiffres, marques combinantes, « _ ») ; les accents restent
//     distincts (« élan » ≠ « elan »), la casse est ignorée.
//   • Aucune dépendance à Buffer/btoa (absents ou variables selon Hermes,
//     Electron, navigateur) : base64 écrit à la main.
//
//////////////////////////////////////////////////////////////////////////////

const NON_ASCII = /[^\u0000-\u007f]/;

// FNV-1a 32 bits sur les unités UTF-16.
export function hashWord(word: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function normalizeText(text: string): string {
  return NON_ASCII.test(text) ? text.normalize('NFC') : text;
}

// Un caractère fait-il partie d'un mot ? Table pour l'ASCII, cache paresseux
// (une seule évaluation de l'expression Unicode par caractère distinct) au-delà.
const IS_WORD = new Uint8Array(0x10000); // 0 = inconnu, 1 = mot, 2 = autre
for (let c = 0; c < 128; c++) {
  const ch = String.fromCharCode(c);
  IS_WORD[c] = /[a-z0-9_]/i.test(ch) ? 1 : 2;
}
const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;
function isWordCode(code: number): boolean {
  let v = IS_WORD[code];
  if (v === 0) {
    v = WORD_CHAR.test(String.fromCharCode(code)) ? 1 : 2;
    IS_WORD[code] = v;
  }
  return v === 1;
}

// Empreintes (distinctes) des mots d'un texte déjà normalisé et en minuscules.
function collectHashes(source: string, into: Set<number>): void {
  let h = 0x811c9dc5;
  let inWord = false;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (isWordCode(code)) {
      h ^= code;
      h = Math.imul(h, 0x01000193);
      inWord = true;
    } else if (inWord) {
      into.add(h >>> 0);
      h = 0x811c9dc5;
      inWord = false;
    }
  }
  if (inWord) into.add(h >>> 0);
}

// Empreintes (triées, sans doublon) de tous les mots du texte.
export function wordHashes(text: string): Uint32Array {
  const seen = new Set<number>();
  collectHashes(normalizeText(text).toLowerCase(), seen);
  const out = Uint32Array.from(seen);
  out.sort();
  return out;
}

// Empreintes des mots d'un terme recherché (mot-clé, titre, alias).
export function termHashes(term: string): number[] {
  const set = new Set<number>();
  collectHashes(normalizeText(term).toLowerCase(), set);
  return [...set];
}

//////// base64 (sans Buffer ni btoa) ///////////////////////////////////////////

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) t[ALPHABET.charCodeAt(i)] = i;
  return t;
})();

export function encodeWordSet(hashes: Uint32Array): string {
  const bytes = new Uint8Array(hashes.length * 4);
  for (let i = 0; i < hashes.length; i++) {
    const v = hashes[i];
    bytes[i * 4] = v & 0xff;
    bytes[i * 4 + 1] = (v >>> 8) & 0xff;
    bytes[i * 4 + 2] = (v >>> 16) & 0xff;
    bytes[i * 4 + 3] = (v >>> 24) & 0xff;
  }
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    parts.push(ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | (b >> 4)] + ALPHABET[((b & 15) << 2) | (c >> 6)] + ALPHABET[c & 63]);
  }
  // Pas de remplissage « = » : la longueur en octets est un multiple de 4.
  return parts.join('').slice(0, Math.ceil((bytes.length * 4) / 3));
}

export function decodeWordSet(encoded: string): Uint32Array {
  const byteLength = Math.floor((encoded.length * 3) / 4);
  const count = Math.floor(byteLength / 4);
  const out = new Uint32Array(count);
  let acc = 0;
  let bits = 0;
  let byteIndex = 0;
  for (let i = 0; i < encoded.length && byteIndex < count * 4; i++) {
    const code = encoded.charCodeAt(i);
    const v = code < 128 ? LOOKUP[code] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      const byte = (acc >> bits) & 0xff;
      acc &= (1 << bits) - 1;
      const word = byteIndex >> 2;
      out[word] |= byte << ((byteIndex & 3) * 8);
      byteIndex += 1;
    }
  }
  // `|=` sur Uint32Array reste non signé ; rien d'autre à corriger.
  return out;
}

// La note (ensemble trié) contient-elle les empreintes de TOUS ces mots ?
export function hasAllHashes(sorted: Uint32Array, hashes: readonly number[]): boolean {
  for (const h of hashes) {
    let lo = 0;
    let hi = sorted.length - 1;
    let found = false;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = sorted[mid];
      if (v === h) {
        found = true;
        break;
      }
      if (v < h) lo = mid + 1;
      else hi = mid - 1;
    }
    if (!found) return false;
  }
  return true;
}
