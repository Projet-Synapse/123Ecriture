import { beforeEach, describe, expect, it } from 'vitest';

import { clearVaultSearchCache } from '../search/vaultSearch';
import { DEFAULT_AI_GATEWAY, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { buildEllieToolsPrompt } from './ellieChat';
import { summarizeToolResult } from './ellieProcess';
import { createEllieVaultSearch, flattenVaultFiles } from './ellieVault';
import { runVaultAiTool, type McpDeps } from './mcpCore';
import { foldLoose, isPlainQuery, relaxedWords, shouldRelax } from './vaultQuery';

// Cas réel de la v0.5.3 : la phrase de l'utilisatrice envoyée telle quelle à
// `search` (« homme volant templates worldbuilding storytelling implémentation »)
// ne trouvait rien (ET sur tous les mots) alors que le dossier « l’homme volant »
// existe. Ellie en concluait que le projet n'existait pas.
const LONG_QUERY = 'homme volant templates worldbuilding storytelling implémentation';

const note = (relPath: string): VaultTreeNode =>
  ({ type: 'note', name: relPath.split('/').pop()!.replace(/\.md$/, ''), relPath, kind: 'markdown' }) as VaultTreeNode;
const folder = (relPath: string, children: VaultTreeNode[]): VaultTreeNode =>
  ({ type: 'folder', name: relPath.split('/').pop()!, relPath, children }) as VaultTreeNode;

// Apostrophe TYPOGRAPHIQUE dans le coffre, droite dans les requêtes.
const HV = 'L’homme volant';
const files: Record<string, string> = {
  [`${HV}/Templates/Fiche personnage.md`]: 'Un modèle de fiche.',
  [`${HV}/Résumés/Résumé du tome 1.md`]: 'Le héros apprend à voler au-dessus de la ville.',
  [`${HV}/Résumés/Résumé du tome 2.md`]: 'Suite de l’histoire.',
  [`${HV}/Worldbuilding.md`]: 'La géographie de la cité volante.',
  'Privé/Homme volant secret.md': 'homme volant : notes privées',
  'L’ENCHANTERESSE/Acte 1.md': 'rien à voir',
  'L’ENCHANTERESSE/Acte 2.md': 'rien à voir',
  'L’ENCHANTERESSE/Acte 3.md': 'rien à voir',
};
const tree: VaultTreeNode[] = [
  folder(HV, [
    folder(`${HV}/Templates`, [note(`${HV}/Templates/Fiche personnage.md`)]),
    folder(`${HV}/Résumés`, [note(`${HV}/Résumés/Résumé du tome 1.md`), note(`${HV}/Résumés/Résumé du tome 2.md`)]),
    note(`${HV}/Worldbuilding.md`),
  ]),
  folder('Privé', [note('Privé/Homme volant secret.md')]),
  folder('L’ENCHANTERESSE', ['Acte 1', 'Acte 2', 'Acte 3'].map((n) => note(`L’ENCHANTERESSE/${n}.md`))),
];

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

function makeDeps(settings: AiGatewaySettings = enabled, locked: string[] = ['Privé'], extra: Partial<McpDeps> = {}) {
  const journal: AiJournalEntry[] = [];
  const load = async () => ({ settings, locked });
  const deps: McpDeps = {
    load,
    listFiles: async () => flattenVaultFiles(tree),
    readFile: async (p) => {
      if (!(p in files)) throw new Error('absent');
      return files[p];
    },
    log: (e) => journal.push(e),
    search: createEllieVaultSearch(load, { listTree: async () => tree, readNote: async (p) => files[p] }),
    ...extra,
  };
  return { deps, journal };
}

const run = async (deps: McpDeps, name: string, args: Record<string, unknown>) => {
  const r = await runVaultAiTool(name, args, deps);
  return { text: r.content[0].text, isError: Boolean(r.isError) };
};

beforeEach(() => clearVaultSearchCache());

describe('requêtes : mots et repli', () => {
  it('replie accents, casse et apostrophes', () => {
    expect(foldLoose('L’Homme  Volant — Résumé')).toBe("l'homme  volant — resume");
  });

  it('extrait les mots significatifs (sans mots vides)', () => {
    expect(relaxedWords('l’homme volant et les templates du projet')).toEqual(['homme', 'volant', 'templates']);
    expect(relaxedWords(LONG_QUERY)).toEqual(['homme', 'volant', 'templates', 'worldbuilding', 'storytelling', 'implementation']);
    expect(shouldRelax('volant')).toBe(false);
    expect(shouldRelax(LONG_QUERY)).toBe(true);
  });

  it('ne reformule pas une requête avec opérateurs', () => {
    for (const q of ['"homme volant"', 'homme OR volant', 'homme -volant', 'path:Privé homme', 'tag:#x homme', '(a b)', '[statut:x] a']) {
      expect(isPlainQuery(q), q).toBe(false);
      expect(relaxedWords(q), q).toEqual([]);
    }
  });
});

describe('search : une phrase longue trouve quand même le dossier', () => {
  it('reproduit le bug v0.5.3 : la phrase entière (ET) ne donne rien en direct', async () => {
    const search = createEllieVaultSearch(async () => ({ settings: enabled, locked: [] }), { listTree: async () => tree, readNote: async (p) => files[p] });
    const hits = await search(LONG_QUERY, 20);
    // Avant le correctif : []. Maintenant : repli mot par mot.
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.relaxed)).toBe(true);
  });

  it('renvoie le dossier et ses notes, annonce le repli, sans fuite des notes verrouillées', async () => {
    const { deps, journal } = makeDeps();
    const r = await run(deps, 'search', { query: LONG_QUERY });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^ℹ️ Aucune note ne contient tous ces mots/);
    expect(r.text).toContain(`${HV}/Worldbuilding.md`);
    expect(r.text).toContain(`${HV}/Templates/Fiche personnage.md`);
    expect(r.text).toContain(`${HV}\n`); // le dossier lui-même
    expect(r.text).not.toContain('Privé');
    expect(r.text).not.toContain('ENCHANTERESSE');
    expect(journal.at(-1)).toMatchObject({ action: 'search', decision: 'allow' });
    expect(summarizeToolResult('search', r.text, false).detail).toMatch(/partiel/);
  });

  it('les notes contenant le plus de mots passent en premier', async () => {
    const { deps } = makeDeps();
    const r = await run(deps, 'search', { query: 'volant tome résumé storytelling' });
    const firstPath = r.text.split('\n').find((l) => l && !l.startsWith(' ') && !l.startsWith('ℹ️'))!;
    expect(firstPath).toContain('Résumé du tome');
  });

  it('apostrophe droite ou typographique, accents et casse : même résultat', async () => {
    const { deps } = makeDeps();
    for (const q of ["l'homme volant", 'L’HOMME VOLANT', 'homme volant', 'homme  volant']) {
      const r = await run(deps, 'search', { query: q });
      expect(r.text, q).toContain(`${HV}/Worldbuilding.md`);
      expect(r.text, q).not.toContain('ℹ️');
    }
  });

  it('verrous 🔒 et dossiers autorisés strictement respectés, même en repli', async () => {
    const locked = makeDeps(enabled, [HV, 'Privé']);
    const r1 = await run(locked.deps, 'search', { query: LONG_QUERY });
    expect(r1.text).toMatch(/^Aucun résultat/);
    expect(r1.text).not.toContain(HV);
    expect(r1.text).not.toContain('Privé');
    // Seul le dossier du projet est verrouillé : le reste reste visible.
    const onlyProject = makeDeps(enabled, [HV]);
    const r1b = await run(onlyProject.deps, 'search', { query: LONG_QUERY });
    expect(r1b.text).not.toContain(HV);
    expect(r1b.text).toContain('Privé/Homme volant secret.md');
    const restricted = makeDeps({ ...enabled, allowedFolders: ['L’ENCHANTERESSE'] }, []);
    const r2 = await run(restricted.deps, 'search', { query: LONG_QUERY });
    expect(r2.text).toMatch(/^Aucun résultat/);
  });

  it('rien du tout : « Aucun résultat » + conduite à tenir (lister le coffre)', async () => {
    const { deps } = makeDeps();
    const r = await run(deps, 'search', { query: 'dragon licorne quantique' });
    expect(r.text).toMatch(/^Aucun résultat\./);
    expect(r.text).toContain('list_files');
    expect(summarizeToolResult('search', r.text, false).detail).toBe('Aucun résultat');
  });

  it('même repli sans recherche riche (passerelle MCP)', async () => {
    const { deps } = makeDeps(enabled, ['Privé'], { search: undefined });
    const r = await run(deps, 'search', { query: LONG_QUERY });
    expect(r.text).toMatch(/^ℹ️ Aucune note ne contient tous ces mots/);
    expect(r.text).toContain(`${HV}/Worldbuilding.md`);
    expect(r.text).not.toContain('Privé');
    const direct = await run(deps, 'search', { query: "l'HOMME volant" });
    expect(direct.text).toContain(`${HV}/Worldbuilding.md`);
    expect(direct.text).not.toContain('ℹ️');
  });

  it('permission « Lire » non accordée : refus explicite, pas un faux « Aucun résultat »', async () => {
    const { deps } = makeDeps({ ...enabled, permissions: { ...enabled.permissions, read: 'ask' } });
    const r = await run(deps, 'search', { query: 'volant' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^Refusé/);
    expect((await run(deps, 'list_files', {})).isError).toBe(true);
  });
});

describe('list_files : voir la structure du coffre', () => {
  it('petit coffre : liste à plat, sans les fichiers verrouillés', async () => {
    const { deps } = makeDeps();
    const r = await run(deps, 'list_files', {});
    expect(r.text).toContain(`${HV}/Templates/Fiche personnage.md`);
    expect(r.text).not.toContain('Privé');
  });

  it('grand coffre : vue par dossiers au lieu d’une liste tronquée', async () => {
    const { deps } = makeDeps(enabled, ['Privé'], { maxListed: 3 });
    const r = await run(deps, 'list_files', {});
    expect(r.text).toContain(`📁 ${HV}/ (4 fichiers)`);
    expect(r.text).toContain('📁 L’ENCHANTERESSE/ (3 fichiers)');
    expect(r.text).not.toContain('Privé');
    expect(summarizeToolResult('list_files', r.text, false).detail).toBe('2 dossiers');
    // Entrer dans le dossier avec une apostrophe DROITE et une autre casse.
    const inside = await run(deps, 'list_files', { folder: "l'homme volant" });
    expect(inside.text).toContain(`📁 ${HV}/Résumés/ (2 fichiers)`);
    expect(inside.text).toContain(`${HV}/Worldbuilding.md`);
  });

  it('dossier introuvable : propose les dossiers proches', async () => {
    const { deps } = makeDeps();
    const r = await run(deps, 'list_files', { folder: 'homme volant' });
    expect(r.text).toContain(`📁 ${HV}/`);
    const none = await run(deps, 'list_files', { folder: 'Inexistant' });
    expect(none.text).toContain('aucun fichier');
  });

  it('un dossier verrouillé n’est jamais listé ni suggéré', async () => {
    const { deps } = makeDeps(enabled, [HV]);
    const r = await run(deps, 'list_files', { folder: HV });
    expect(r.text).not.toContain('Worldbuilding');
    const sugg = await run(deps, 'list_files', { folder: 'homme volant' });
    expect(sugg.text).not.toContain('Worldbuilding');
    expect(sugg.text).not.toContain(`📁 ${HV}`);
  });
});

describe('consignes d’outils', () => {
  it('disent de lister le coffre avant de conclure et de chercher court', () => {
    const p = buildEllieToolsPrompt({ web: false, mode: 'native' });
    expect(p).toContain('NE CONCLUS PAS');
    expect(p).toContain('list_files');
    expect(p).toContain('mots-clés courts');
  });
});
