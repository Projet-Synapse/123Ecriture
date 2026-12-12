// ✒️ 123ECRITURE — lib/occurrences/linkSuggestIgnore.ts — « Ignorer » de la suggestion de lien
//////////////////////////////////////////////////////////////////////////////
//
// Mémorise, PAR NOTE et PAR OCCURRENCE, le choix « Ignorer » de la
// suggestion de lien (lib/editor/occurrencePreview.ts) : la bulle continue
// d'afficher la définition mais ne propose plus de lier ce mot dans cette
// note. Stockage local à l'appareil (localStorage, disponible dans
// Electron, le navigateur et la WebView Android ; repli en mémoire) — un
// choix d'interface, pas une donnée du coffre : rien n'est synchronisé et
// la note n'est jamais modifiée.
//
// Module PUR (stockage injectable), testé dans linkSuggestIgnore.test.ts.
//
//////////////////////////////////////////////////////////////////////////////

export type KeyValueStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export const IGNORE_STORAGE_KEY = '123ecriture.occurrenceLinkIgnore.v1';
// Au-delà, les plus anciens choix sont oubliés (borne la taille stockée).
export const MAX_IGNORED = 2000;

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function createLinkSuggestIgnore(storage: KeyValueStorage | null = defaultStorage()) {
  let cache: string[] | null = null;
  const memory: string[] = [];
  const load = (): string[] => {
    if (cache) return cache;
    if (!storage) return (cache = memory);
    try {
      const parsed: unknown = JSON.parse(storage.getItem(IGNORE_STORAGE_KEY) ?? '[]');
      cache = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      cache = [];
    }
    return cache;
  };
  const key = (noteKey: string, entryId: string) => noteKey + '\u0000' + entryId;
  return {
    isIgnored(noteKey: string | null | undefined, entryId: string): boolean {
      if (!noteKey) return false;
      return load().includes(key(noteKey, entryId));
    },
    ignore(noteKey: string | null | undefined, entryId: string): void {
      if (!noteKey) return;
      const list = load();
      const k = key(noteKey, entryId);
      if (list.includes(k)) return;
      list.push(k);
      if (list.length > MAX_IGNORED) list.splice(0, list.length - MAX_IGNORED);
      try {
        storage?.setItem(IGNORE_STORAGE_KEY, JSON.stringify(list));
      } catch {
        // Stockage plein/indisponible : le choix reste en mémoire pour la session.
      }
    },
  };
}

export const linkSuggestIgnore = createLinkSuggestIgnore();
