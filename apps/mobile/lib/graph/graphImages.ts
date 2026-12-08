// ✒️ 123ECRITURE — lib/graph/graphImages.ts — image d'une note pour son nœud
//////////////////////////////////////////////////////////////////////////////
//
// Quelle image afficher sur le nœud d'une note (option « Images sur les
// nœuds ») : la propriété `image` / `cover` (ou `couverture`) du
// frontmatter, sinon la PREMIÈRE image intégrée du texte (`![[photo.png]]`
// ou `![légende](chemin.png)`). Une adresse web est utilisée telle quelle ;
// une cible du coffre est lue par le pont (`readAttachmentDataUrl`, qui
// cherche aussi par nom dans tout le coffre, voir lib/notes/embedResolution.ts).
//
// Invariants du fichier :
//   • Module PUR (aucun import React/RN), testé dans graphImages.test.ts.
//   • Seules les cibles qui SONT des images (extension) sont retenues : un
//     `![[autre note]]` intégré n'est pas une image.
//   • Le cache (ImageCache) est borné en nombre d'entrées (LRU) et ignore les
//     images trop lourdes : le graphe reste léger, même sur un grand coffre.
//
//////////////////////////////////////////////////////////////////////////////

import { isImageEmbedTarget } from '../notes/embedResolution';

export type NoteImageRef = { kind: 'vault'; target: string } | { kind: 'url'; url: string };

const IMAGE_KEYS = ['image', 'cover', 'couverture'];

function cleanTarget(raw: string): string {
  let t = raw.trim();
  // `![[x.png|200]]`, `[[x.png]]`
  const wiki = /^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/.exec(t);
  if (wiki) return wiki[1].trim();
  // `![alt](chemin "titre")`
  const md = /^!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)$/.exec(t);
  if (md) t = md[1] ?? md[2];
  return t.replace(/^<|>$/g, '').trim();
}

function toRef(raw: string): NoteImageRef | null {
  const target = cleanTarget(raw);
  if (!target) return null;
  if (/^https?:\/\//i.test(target)) return { kind: 'url', url: target };
  if (/^data:image\//i.test(target)) return { kind: 'url', url: target };
  const withoutQuery = target.split(/[?#]/)[0];
  if (!isImageEmbedTarget(withoutQuery)) return null;
  return { kind: 'vault', target: withoutQuery };
}

const EMBED_WIKI = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const EMBED_MD = /!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\s*\)/g;

export function noteImageRef(properties: Record<string, unknown> | undefined, body: string): NoteImageRef | null {
  if (properties) {
    for (const key of IMAGE_KEYS) {
      const found = Object.keys(properties).find((k) => k.toLowerCase() === key);
      if (!found) continue;
      const value = properties[found];
      const first = Array.isArray(value) ? value[0] : value;
      if (typeof first === 'string') {
        const ref = toRef(first);
        if (ref) return ref;
      }
    }
  }
  // Première image intégrée, dans l'ordre du texte (wiki ou Markdown).
  const candidates: { index: number; raw: string }[] = [];
  for (const m of body.matchAll(EMBED_WIKI)) candidates.push({ index: m.index ?? 0, raw: m[1] });
  for (const m of body.matchAll(EMBED_MD)) candidates.push({ index: m.index ?? 0, raw: m[1] ?? m[2] });
  candidates.sort((a, b) => a.index - b.index);
  for (const c of candidates) {
    const ref = toRef(c.raw);
    if (ref) return ref;
  }
  return null;
}

// Cache borné (LRU) des images lues : clé → promesse de data URL (ou null).
// `maxBytes` : au-delà, l'image est ignorée (null) — une photo de 10 Mo ne
// doit pas peser sur le dessin de centaines de nœuds.
export const MAX_IMAGE_CACHE = 150;
export const MAX_IMAGE_DATA_URL = 2_000_000;

export function createImageCache(load: (key: string) => Promise<string | null>, max = MAX_IMAGE_CACHE, maxBytes = MAX_IMAGE_DATA_URL) {
  const map = new Map<string, Promise<string | null>>();
  return {
    get(key: string): Promise<string | null> {
      const hit = map.get(key);
      if (hit) {
        map.delete(key);
        map.set(key, hit);
        return hit;
      }
      const pending = load(key).then(
        (url) => (typeof url === 'string' && url.length <= maxBytes ? url : null),
        () => null,
      );
      map.set(key, pending);
      while (map.size > max) {
        const oldest = map.keys().next().value as string;
        map.delete(oldest);
      }
      return pending;
    },
    get size() {
      return map.size;
    },
    clear() {
      map.clear();
    },
  };
}
