// ✒️ 123ECRITURE — lib/sync/configGuard.ts — garde des métadonnées JSON synchronisées
//////////////////////////////////////////////////////////////////////////////
//
// JSON.parse accepte une clé en DOUBLE (la dernière gagne) : un fichier de
// configuration abîmé par une fusion textuelle (incident du 24/10 : deux
// « dueDate » dans une tâche, texte mélangé) passait donc la garde et
// voyageait d'appareil en appareil. Ici, avant toute fusion, réception ou
// envoi d'une métadonnée synchronisée :
//   • texte JSON valide, SANS clé en double dans aucun objet ;
//   • forme attendue : tasks.json = tableau d'objets avec `id` et `listId`
//     (chaînes) ; tasklists.json = { lists: [objets avec `id`] } ;
//     preferences/appearance = objet.
// Échec → l'appelant REFUSE l'opération (rien d'écrit, rien d'envoyé) et
// journalise ; le fichier local n'est jamais écrasé.
//
//////////////////////////////////////////////////////////////////////////////

import { SYNCED_META_FILES } from './syncRules';

export type ConfigGuardResult = { ok: true; value: unknown } | { ok: false; reason: string };

export function isGuardedConfigFile(relPath: string): boolean {
  return SYNCED_META_FILES.includes(relPath);
}

// Recherche des clés en double : parcours lexical minimal (chaînes,
// échappements, imbrication). Suppose un texte déjà accepté par JSON.parse.
export function findDuplicateKey(text: string): string | null {
  const stack: { isObject: boolean; keys: Set<string>; expectKey: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const raw = text.slice(i, j + 1);
      const top = stack[stack.length - 1];
      if (top && top.isObject && top.expectKey) {
        const key = JSON.parse(raw) as string;
        if (top.keys.has(key)) return key;
        top.keys.add(key);
        top.expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === '{') stack.push({ isObject: true, keys: new Set(), expectKey: true });
    else if (c === '[') stack.push({ isObject: false, keys: new Set(), expectKey: false });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') {
      const top = stack[stack.length - 1];
      if (top?.isObject) top.expectKey = true;
    }
    i += 1;
  }
  return null;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateConfigText(relPath: string, text: string): ConfigGuardResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'JSON illisible' };
  }
  const dup = findDuplicateKey(text);
  if (dup !== null) return { ok: false, reason: `clé « ${dup} » en double` };
  if (relPath === '.123ecriture/tasks.json') {
    if (!Array.isArray(value)) return { ok: false, reason: 'tasks.json doit être un tableau' };
    const bad = value.findIndex(
      (t) => !isPlainObject(t) || typeof t.id !== 'string' || !t.id || typeof t.listId !== 'string' || !t.listId,
    );
    if (bad >= 0) return { ok: false, reason: `tâche n°${bad + 1} sans id ou listId` };
  } else if (relPath === '.123ecriture/tasklists.json') {
    if (!isPlainObject(value) || !Array.isArray(value.lists)) return { ok: false, reason: 'tasklists.json sans tableau « lists »' };
    const bad = value.lists.findIndex((l) => !isPlainObject(l) || typeof l.id !== 'string' || !l.id);
    if (bad >= 0) return { ok: false, reason: `liste n°${bad + 1} sans id` };
  } else if (relPath === '.123ecriture/events.json') {
    if (!Array.isArray(value)) return { ok: false, reason: 'events.json doit être un tableau' };
    const bad = value.findIndex((e) => !isPlainObject(e) || typeof e.id !== 'string' || !e.id);
    if (bad >= 0) return { ok: false, reason: `évènement n°${bad + 1} sans id` };
  } else if (relPath === '.123ecriture/ellie-conversations.json') {
    if (!Array.isArray(value)) return { ok: false, reason: 'ellie-conversations.json doit être un tableau' };
    const bad = value.findIndex((c) => !isPlainObject(c) || typeof c.id !== 'string' || !c.id || !Array.isArray(c.messages));
    if (bad >= 0) return { ok: false, reason: `conversation n°${bad + 1} sans id ou sans messages` };
  } else if (relPath === '.123ecriture/supertags.json') {
    if (!isPlainObject(value) || !Array.isArray(value.supertags)) return { ok: false, reason: 'supertags.json sans tableau « supertags »' };
    const bad = value.supertags.findIndex((t) => !isPlainObject(t) || typeof t.id !== 'string' || !t.id || typeof t.name !== 'string');
    if (bad >= 0) return { ok: false, reason: `supertag n°${bad + 1} sans id ou nom` };
  } else if (relPath === '.123ecriture/maps.json') {
    if (!isPlainObject(value) || !Array.isArray(value.maps)) return { ok: false, reason: 'maps.json sans tableau « maps »' };
    const bad = value.maps.findIndex((m) => !isPlainObject(m) || typeof m.id !== 'string' || !m.id || typeof m.image !== 'string');
    if (bad >= 0) return { ok: false, reason: 'carte n°' + (bad + 1) + ' sans id ou image' };
  } else if (relPath === '.123ecriture/ellie-setup.json') {
    if (!isPlainObject(value) || (value.harnesses !== undefined && !Array.isArray(value.harnesses))) return { ok: false, reason: 'ellie-setup.json : « harnesses » doit être un tableau' };
    const bad = (value.harnesses as unknown[] | undefined)?.findIndex((h) => !isPlainObject(h) || typeof h.id !== 'string' || !h.id || typeof h.name !== 'string') ?? -1;
    if (bad >= 0) return { ok: false, reason: `harnais n°${bad + 1} sans id ou nom` };
  } else if (relPath === '.123ecriture/properties.json') {
    if (!Array.isArray(value)) return { ok: false, reason: 'properties.json doit être un tableau' };
    const bad = value.findIndex((p) => !isPlainObject(p) || typeof p.id !== 'string' || !p.id || typeof p.name !== 'string');
    if (bad >= 0) return { ok: false, reason: `propriété n°${bad + 1} sans id ou nom` };
  } else if (relPath === '.123ecriture/occurrences.json') {
    if (!Array.isArray(value)) return { ok: false, reason: 'occurrences.json doit être un tableau' };
    const bad = value.findIndex((o) => !isPlainObject(o) || typeof o.id !== 'string' || !o.id || typeof o.word !== 'string');
    if (bad >= 0) return { ok: false, reason: `occurrence n°${bad + 1} sans id ou nom` };
  } else if (!isPlainObject(value)) {
    return { ok: false, reason: 'objet JSON attendu' };
  }
  return { ok: true, value };
}
