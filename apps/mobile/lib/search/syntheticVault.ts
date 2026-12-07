// ✒️ 123ECRITURE — lib/search/syntheticVault.ts — coffre synthétique (tests de perf)
//////////////////////////////////////////////////////////////////////////////
//
// Génère, de façon DÉTERMINISTE (graine fixe), un coffre réaliste de N notes :
// dossiers imbriqués, noms accentués/avec apostrophes/emoji, frontmatter,
// #tags, [[liens]], ~2 Ko de texte français (jusqu'à ~8). Sert aux tests de perf de la
// recherche (vitest) et au banc de mesure (scripts/bench-recherche-electron.mjs) —
// jamais au code applicatif.
//
//////////////////////////////////////////////////////////////////////////////

import type { VaultSearchSource } from './vaultSearch';

export type SyntheticNote = { relPath: string; content: string };

// PRNG mulberry32 : mêmes nombres à chaque exécution.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  "le la les un une des de du et ou mais donc or ni car que qui quoi dont où dans sur sous avec sans pour par en vers chez entre " +
  "dragon elfe guerre royaume château forêt épée magie sorcière chevalier légende prophétie ténèbres lumière montagne rivière " +
  "économie géopolitique société culture religion histoire langue personnage intrigue chapitre scène dialogue décor ambiance " +
  "l'homme l'ombre l'éclat d'été d'hiver aujourd'hui œuvre cœur élève être où déjà très plus moins toujours jamais souvent " +
  "voyage frontière marchand village capitale conseil traité alliance trahison serment héritage couronne tempête océan désert"
).split(' ');

const TAGS = ['worldbuilding', 'personnage', 'intrigue', 'géopolitique', 'magie', 'lieu', 'brouillon', 'idée', 'chapitre', 'à-relire'];
const FOLDER_NAMES = ['⚙️ Base', 'Monde', 'Personnages', 'Chapitres', 'Lieux', 'Factions', "L'Histoire", 'Idées', 'Brouillons', 'Référence'];
const NOTE_PREFIXES = ['Guide', 'Fiche', 'Notes', 'Scène', 'Carte', "Journal d'", 'Chronologie', 'Lexique', 'Plan', 'Étude'];

export function generateSyntheticVault(count: number, seed = 123): SyntheticNote[] {
  const rand = rng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const notes: SyntheticNote[] = [];
  const titles: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const depth = 1 + Math.floor(rand() * 3);
    const folders: string[] = [];
    for (let d = 0; d < depth; d += 1) folders.push(`${pick(FOLDER_NAMES)} ${Math.floor(rand() * 8)}`);
    const title = `${pick(NOTE_PREFIXES)} ${pick(WORDS)} ${pick(WORDS)} ${i}`;
    titles.push(title);
    const paragraphs = 1 + Math.floor(rand() * 8);
    const lines: string[] = ['---', `statut: ${pick(['brouillon', 'en cours', 'fini'])}`, `tags: [${pick(TAGS)}]`, '---', `# ${title}`, ''];
    for (let p = 0; p < paragraphs; p += 1) {
      const sentences = 3 + Math.floor(rand() * 6);
      let para = '';
      for (let s = 0; s < sentences; s += 1) {
        const n = 6 + Math.floor(rand() * 14);
        const sentence: string[] = [];
        for (let w = 0; w < n; w += 1) sentence.push(pick(WORDS));
        if (rand() < 0.15) sentence.push(`#${pick(TAGS)}`);
        if (rand() < 0.1 && titles.length > 1) sentence.push(`[[${pick(titles)}]]`);
        para += `${sentence.join(' ')}. `;
      }
      lines.push(para.trim(), '');
    }
    notes.push({ relPath: `${folders.join('/')}/${title}.mdx`, content: lines.join('\n') });
  }
  return notes;
}

//////// Coffre en mémoire (source de recherche) ///////////////////////////////

// Arborescence + contenu en mémoire d'un coffre synthétique, au format
// attendu par searchVault/createEllieVaultSearch. `reads` compte les lectures
// de notes (cache, annulation) ; `files`/`mtimes` permettent de « modifier »
// une note.
export function buildSyntheticSource(count: number, seed: number, opts?: { delayMs?: number }) {
  const notes = generateSyntheticVault(count, seed);
  const files = new Map<string, string>();
  const mtimes = new Map<string, number>();
  const root: { children: VaultTreeNode[] } = { children: [] };
  const folders = new Map<string, VaultFolderNode>();
  const folderOf = (parts: string[]): { children: VaultTreeNode[] } => {
    let cur: { children: VaultTreeNode[] } = root;
    let acc = '';
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p;
      let f = folders.get(acc);
      if (!f) {
        f = { type: 'folder', relPath: acc, name: p, children: [] };
        folders.set(acc, f);
        cur.children.push(f);
      }
      cur = f;
    }
    return cur;
  };
  let m = 1000;
  for (const n of notes) {
    const parts = n.relPath.split('/');
    const fileName = parts.pop() as string;
    files.set(n.relPath, n.content);
    mtimes.set(n.relPath, m);
    folderOf(parts).children.push({ type: 'note', relPath: n.relPath, name: fileName.replace(/\.mdx$/, ''), kind: 'markdown', modifiedAt: m });
    m += 1;
  }
  let reads = 0;
  const source: Pick<VaultSearchSource, 'listTree' | 'readNote'> = {
    listTree: async () => root.children,
    readNote: async (p) => {
      reads += 1;
      if (opts?.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      return files.get(p) ?? '';
    },
  };
  return { source, files, mtimes, root, folderOf, get reads() { return reads; } };
}

