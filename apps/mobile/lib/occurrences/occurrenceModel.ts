// ✒️ 123ECRITURE — lib/occurrences/occurrenceModel.ts — modèle des entrées du dictionnaire d'occurrences
//////////////////////////////////////////////////////////////////////////////
//
// Une entrée d'occurrence (`.123ecriture/occurrences.json`, fichier caché du
// coffre, synchronisé) : un NOM (`word`, nom historique du champ conservé
// pour rester compatible avec les fichiers existants), une liste de
// MOTS-CLÉS ou expressions reconnus dans le texte, une DÉFINITION en
// Markdown (`description`, idem), un lien facultatif vers une note et une
// couleur facultative.
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN/Electron) : partagé par le pont
//     Electron, le pont web, le pont natif et l'éditeur. Testé dans
//     occurrenceModel.test.ts.
//   • Compatibilité : une entrée ancienne sans `keywords` est reconnue par
//     son nom seul (`effectiveKeywords`). Le fichier n'est réécrit qu'à une
//     vraie modification (aucune migration en masse au chargement).
//   • `updatedAt` est posé à chaque modification : la fusion de synchro
//     (lib/sync/configMerge.ts) fusionne par `id`, et le plus récent gagne
//     sur un même champ modifié des deux côtés.
//
// SOMMAIRE :
//   1. Normalisation (lecture tolérante)
//   2. Mots-clés effectifs
//   3. Création / modification
//
//////////////////////////////////////////////////////////////////////////////

export type OccurrenceRecord = {
  id: string;
  word: string;
  description: string;
  createdAt: string;
  keywords?: string[];
  notePath?: string;
  color?: string;
  updatedAt?: string;
};

export type OccurrenceRecordPatch = {
  word?: string;
  description?: string;
  keywords?: string[];
  // null = retirer le lien / la couleur.
  notePath?: string | null;
  color?: string | null;
};

//////// 1. Normalisation (lecture tolérante) ////////////////////////////////

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Lecture tolérante d'un occurrences.json : tout ce qui n'a pas d'id ou de
// nom est ignoré (jamais d'exception), les champs facultatifs mal typés
// sont retirés.
export function normalizeOccurrenceRecords(raw: unknown): OccurrenceRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: OccurrenceRecord[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    if (typeof item.id !== 'string' || !item.id || typeof item.word !== 'string') continue;
    const entry: OccurrenceRecord = {
      id: item.id,
      word: item.word,
      description: typeof item.description === 'string' ? item.description : '',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    };
    if (Array.isArray(item.keywords)) entry.keywords = cleanKeywords(item.keywords.filter((k): k is string => typeof k === 'string'));
    if (typeof item.notePath === 'string' && item.notePath.trim()) entry.notePath = item.notePath.trim();
    if (typeof item.color === 'string' && item.color.trim()) entry.color = item.color.trim();
    if (typeof item.updatedAt === 'string') entry.updatedAt = item.updatedAt;
    out.push(entry);
  }
  return out;
}

export function parseOccurrencesText(text: string): OccurrenceRecord[] {
  try {
    return normalizeOccurrenceRecords(JSON.parse(text));
  } catch {
    return [];
  }
}

//////// 2. Mots-clés effectifs ///////////////////////////////////////////////

// Espaces rognés et réduits, doublons retirés (comparaison sans casse, les
// accents restent distincts : « Élan » ≠ « elan »).
export function cleanKeywords(keywords: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keywords) {
    const k = raw.replace(/\s+/g, ' ').trim().normalize('NFC');
    if (!k) continue;
    const key = k.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(k);
  }
  return out;
}

export function effectiveKeywords(entry: Pick<OccurrenceRecord, 'word' | 'keywords'>): string[] {
  return entry.keywords ? entry.keywords : cleanKeywords([entry.word]);
}

//////// 3. Création / modification //////////////////////////////////////////

export function createOccurrenceRecord(
  entries: readonly OccurrenceRecord[],
  word: string,
  description: string | undefined,
  id: string,
  now: Date = new Date(),
): OccurrenceRecord[] {
  const trimmed = (word ?? '').trim();
  if (!trimmed) throw new Error('Le mot ne peut pas être vide.');
  if (entries.some((e) => e.word.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error('Ce mot existe déjà dans le dictionnaire.');
  }
  const stamp = now.toISOString();
  return [
    ...entries,
    { id, word: trimmed, description: (description ?? '').trim(), createdAt: stamp, keywords: cleanKeywords([trimmed]), updatedAt: stamp },
  ];
}

// Applique un patch ; renvoie les entrées et, si le nom a changé, l'ancien
// et le nouveau nom (l'appelant réécrit alors les `{{ancien}}` historiques).
export function applyOccurrencePatch(
  entries: readonly OccurrenceRecord[],
  id: string,
  patch: OccurrenceRecordPatch | undefined,
  now: Date = new Date(),
): { entries: OccurrenceRecord[]; renamed: { from: string; to: string } | null } {
  const index = entries.findIndex((e) => e.id === id);
  if (index < 0) throw new Error('Occurrence introuvable.');
  const existing = entries[index];
  const next: OccurrenceRecord = { ...existing };
  let renamed: { from: string; to: string } | null = null;
  if (patch?.word !== undefined) {
    const trimmed = patch.word.trim();
    if (!trimmed) throw new Error('Le mot ne peut pas être vide.');
    if (entries.some((e) => e.id !== id && e.word.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error('Ce mot existe déjà dans le dictionnaire.');
    }
    if (trimmed !== existing.word) {
      renamed = { from: existing.word, to: trimmed };
      next.word = trimmed;
    }
  }
  if (patch?.description !== undefined) next.description = patch.description;
  if (patch?.keywords !== undefined) next.keywords = cleanKeywords(patch.keywords);
  if (patch?.notePath !== undefined) {
    if (patch.notePath && patch.notePath.trim()) next.notePath = patch.notePath.trim();
    else delete next.notePath;
  }
  if (patch?.color !== undefined) {
    if (patch.color && patch.color.trim()) next.color = patch.color.trim();
    else delete next.color;
  }
  next.updatedAt = now.toISOString();
  const out = entries.slice();
  out[index] = next;
  return { entries: out, renamed };
}

// Sérialisation stable (indentation 2, comme les autres registres).
export function serializeOccurrences(entries: readonly OccurrenceRecord[]): string {
  return JSON.stringify(entries, null, 2);
}
