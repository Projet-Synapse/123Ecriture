// ✒️ 123ECRITURE — lib/sync/aiMerge.ts — fusion de l'historique des conversations Assistant
//////////////////////////////////////////////////////////////////////////////
//
// `.123ecriture/ai-conversations.json` voyage avec le coffre (liste
// blanche SYNCED_META_FILES). Deux appareils peuvent y écrire entre deux
// cycles : on ne l'écrase JAMAIS, on fusionne PAR CONVERSATION (`id`) :
//   - présente des deux côtés, modifiée d'un seul côté (contre la base) :
//     le côté modifié l'emporte ;
//   - modifiée des deux côtés (ou pas de base) : la plus récente gagne
//     (`updatedAt`) ; à égalité, celle qui a le plus de messages, puis le
//     cloud (référence partagée) ;
//   - absente d'un côté mais présente dans la BASE (dernier état synchronisé)
//     et inchangée de l'autre : c'est une SUPPRESSION, elle est appliquée et
//     ne ressuscite pas ; si l'autre côté l'a modifiée depuis, on la garde ;
//   - sans base fiable : union (aucune suppression possible, rien de perdu).
// Résultat trié par `updatedAt` décroissant, limité à AI_MERGE_MAX.
//
// Module PUR (JSON brut : les champs inconnus d'une version future sont
// conservés). Utilisé par configMerge (moteur de synchro) et par aiStore
// (relecture du disque avant écriture).
//
//////////////////////////////////////////////////////////////////////////////

export const AI_CONVERSATIONS_FILE = '.123ecriture/ai-conversations.json';
export const AI_MERGE_MAX = 50;

export type RawConversation = Record<string, unknown> & { id: string };

function isRawConversation(v: unknown): v is RawConversation {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { id?: unknown }).id === 'string' && (v as { id: string }).id !== '';
}

function stamp(c: RawConversation): number {
  const t = typeof c.updatedAt === 'string' ? Date.parse(c.updatedAt) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function titleStamp(c: RawConversation): number {
  const t = typeof c.titleUpdatedAt === 'string' ? Date.parse(c.titleUpdatedAt) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

function messageCount(c: RawConversation): number {
  return Array.isArray(c.messages) ? c.messages.length : 0;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Une seule entrée par id (la plus récente) ; les entrées sans id sont ignorées.
function indexById(list: readonly unknown[]): Map<string, RawConversation> {
  const out = new Map<string, RawConversation>();
  for (const item of list) {
    if (!isRawConversation(item)) continue;
    const known = out.get(item.id);
    if (!known || stamp(item) >= stamp(known)) out.set(item.id, item);
  }
  return out;
}

// Deux versions différentes d'une même conversation : la plus récente gagne.
function newest(local: RawConversation, remote: RawConversation): RawConversation {
  const dl = stamp(local) - stamp(remote);
  if (dl !== 0) return dl > 0 ? local : remote;
  const dm = messageCount(local) - messageCount(remote);
  if (dm !== 0) return dm > 0 ? local : remote;
  return remote;
}

export function mergeAiConversationLists(
  base: readonly unknown[] | null,
  local: readonly unknown[],
  remote: readonly unknown[],
  max = AI_MERGE_MAX,
): RawConversation[] {
  const b = base ? indexById(base) : null;
  const l = indexById(local);
  const r = indexById(remote);
  const out: RawConversation[] = [];
  for (const id of new Set([...r.keys(), ...l.keys()])) {
    const cl = l.get(id);
    const cr = r.get(id);
    const cb = b?.get(id);
    let picked: RawConversation | undefined;
    if (cl && cr) {
      if (same(cl, cr)) picked = cl;
      else if (cb && same(cl, cb)) picked = cr; // seul le cloud a changé
      else if (cb && same(cr, cb)) picked = cl; // seul cet appareil a changé
      else picked = newest(cl, cr);
    } else if (cl) {
      // Absente du cloud : supprimée là-bas si on ne l'a pas touchée depuis.
      picked = cb && same(cl, cb) ? undefined : cl;
    } else if (cr) {
      // Absente d'ici : supprimée ici si le cloud ne l'a pas touchée depuis.
      picked = cb && same(cr, cb) ? undefined : cr;
    }
    if (picked) out.push(picked);
  }
  // Titre choisi à la main : une version plus récente par ses messages peut
  // venir d'un appareil (ou d'une génération) parti de l'ancien titre. On
  // reporte alors le renommage le plus récent sur la version retenue.
  for (let i = 0; i < out.length; i += 1) {
    const picked = out[i];
    const versions = [l.get(picked.id), r.get(picked.id)].filter((v): v is RawConversation => !!v);
    let best: RawConversation | undefined;
    for (const v of versions) {
      if (v.titleCustom !== true || typeof v.title !== 'string' || !v.title.trim()) continue;
      if (!best || titleStamp(v) > titleStamp(best)) best = v;
    }
    if (!best || best === picked) continue;
    if (picked.titleCustom === true && titleStamp(picked) >= titleStamp(best)) continue;
    out[i] = {
      ...picked,
      title: best.title,
      titleCustom: true,
      ...(typeof best.titleUpdatedAt === 'string' ? { titleUpdatedAt: best.titleUpdatedAt } : {}),
    };
  }
  out.sort((x, y) => stamp(y) - stamp(x));
  return out.slice(0, max);
}

// Variante texte pour le moteur : null = un côté n'est pas un tableau JSON.
// `baseText` null/illisible = pas de base (union).
export function mergeAiConversationsText(baseText: string | null, localText: string, remoteText: string): string | null {
  const parse = (text: string | null): unknown[] | null => {
    if (text === null) return null;
    try {
      const v = JSON.parse(text) as unknown;
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };
  const l = parse(localText);
  const r = parse(remoteText);
  if (!l || !r) return null;
  const merged = mergeAiConversationLists(parse(baseText), l, r);
  // Même format que l'écrivain de l'app (2 espaces + saut de ligne final).
  return `${JSON.stringify(merged, null, 2)}\n`;
}
