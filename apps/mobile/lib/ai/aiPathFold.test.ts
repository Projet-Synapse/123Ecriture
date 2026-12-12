import { describe, expect, it } from 'vitest';

import { foldPathKey, isAiLocked, isDirectlyLocked, lockingPath, normalizeLockedPaths, toggleAiLock } from './aiLock';
import { allowedFoldersHint, decideAiAction, DEFAULT_AI_GATEWAY, isVisibleToAi, type AiGatewaySettings, type AiJournalEntry } from './aiPolicy';
import { denialKind, runVaultAiToolDetailed, type McpDeps } from './mcpCore';
import { foldLoose, resolveLoosePath } from './vaultQuery';

// Normalisation des chemins (dossiers autorisés + verrous) : emoji avec ou sans U+FE0F,
// apostrophes ’ / ', NFC — et surtout : RIEN de verrouillé ni de hors liste ne devient accessible.

const BASE = '0. ⚙️ BASE'; // avec U+FE0F
const HOMME = "2. 🧑 L'HOMME VOLANT"; // apostrophe droite
const FILES: Record<string, string> = {
  [BASE + '/Règles.md']: 'CONTENU-REGLES',
  [HOMME + '/Intrigue.md']: 'CONTENU-INTRIGUE',
  [HOMME + '/🌍 WORLDBUILDING/Monde.md']: 'CONTENU-MONDE',
  [HOMME + '/Secret/Plan.md']: 'CONTENU-SECRET-PLAN',
  'Privé/journal.md': 'CONTENU-PRIVE',
  'Privé-bis/autre.md': 'CONTENU-PRIVE-BIS',
  '1. 👁️ L’ENCHANTERESSE/Lieux.md': 'CONTENU-ENCHANTERESSE',
  'Hors liste/x.md': 'CONTENU-HORS-LISTE',
  '.123ecriture/ai-journal.json': 'CONTENU-INTERNE',
};

function gw(extra: Partial<AiGatewaySettings> = {}): AiGatewaySettings {
  return { ...DEFAULT_AI_GATEWAY, enabled: true, ...extra };
}
function setup(settings: AiGatewaySettings, locked: string[] = [], files: Record<string, string> = FILES) {
  const journal: AiJournalEntry[] = [];
  const deps: McpDeps = {
    load: async () => ({ settings, locked }),
    listFiles: async () => Object.keys(files),
    readFile: async (p) => {
      if (!(p in files)) throw new Error('missing');
      return files[p];
    },
    log: (e) => journal.push(e),
    listDepthDefault: 2,
  };
  return { deps, journal };
}
const out = (run: Awaited<ReturnType<typeof runVaultAiToolDetailed>>) => run.result.content.map((c) => c.text).join('\n');
const ALLOWED = [BASE, HOMME, '1. 👁️ L’ENCHANTERESSE'];

describe('foldPathKey / verrous : graphies équivalentes', () => {
  it('ignore U+FE0F, U+FE0E, NFC/NFD, casse et apostrophes typographiques', () => {
    expect(foldPathKey('0. ⚙ BASE')).toBe(foldPathKey('0. ⚙️ BASE'));
    expect(foldPathKey('0. ⚙\uFE0E BASE')).toBe(foldPathKey('0. ⚙️ BASE'));
    expect(foldPathKey("L’homme ‘x’ ʼy")).toBe(foldPathKey("l'HOMME 'x' 'y"));
    expect(foldPathKey('Prive\u0301')).toBe(foldPathKey('Privé'));
  });
  it('un verrou couvre toutes les graphies, héritage et limite de segment conservés', () => {
    const locked = [BASE, "Zone d’ombre"];
    expect(isAiLocked('0. ⚙ BASE/Règles.md', locked)).toBe(true);
    expect(isAiLocked('0. ⚙️ base', locked)).toBe(true);
    expect(isAiLocked("Zone d'ombre/x.md", locked)).toBe(true);
    expect(lockingPath('0. ⚙ BASE/x.md', locked)).toBe(BASE); // le verrou renvoyé est celui de la liste
    expect(isAiLocked('0. ⚙ BASE bis/x.md', locked)).toBe(false);
    expect(isAiLocked('Privé-bis/x', ['Privé'])).toBe(false);
  });
  it('la liste des verrous dédoublonne les graphies équivalentes et le menu 🔒 les reconnaît', () => {
    expect(normalizeLockedPaths(['0. ⚙️ BASE', '0. ⚙ BASE'])).toEqual(['0. ⚙️ BASE']);
    expect(isDirectlyLocked('0. ⚙ BASE', [BASE])).toBe(true);
    expect(toggleAiLock([BASE], '0. ⚙ BASE')).toEqual([]);
  });
});

describe('decideAiAction : dossiers autorisés', () => {
  const s = gw({ allowedFolders: ALLOWED });
  it('F1 / F2 : variantes d’écriture d’un dossier autorisé acceptées', () => {
    expect(decideAiAction(s, [], { action: 'read', path: '0. ⚙ BASE/Règles.md' }).decision).toBe('allow');
    expect(decideAiAction(s, [], { action: 'read', path: '2. 🧑 L’HOMME VOLANT/Intrigue.md' }).decision).toBe('allow');
    expect(decideAiAction(s, [], { action: 'read', path: "1. 👁 L'ENCHANTERESSE/Lieux.md" }).decision).toBe('allow');
  });
  it('rien de plus n’est autorisé : préfixe sans frontière, autre emoji, accents, autre dossier', () => {
    for (const path of ['0. ⚙️ BASEMENT/x.md', '2. 🧑 L’HOMME VOLANTS/x.md', '0. 🛠 BASE/x.md', 'Hors liste/x.md', 'Privé/journal.md', '1. L’ENCHANTERESSE/x.md']) {
      expect(decideAiAction(s, [], { action: 'read', path }).decision, path).toBe('deny');
    }
    // accents et ZWJ ne sont PAS repliés par la politique
    expect(decideAiAction(gw({ allowedFolders: ['Privé'] }), [], { action: 'read', path: 'Prive/x.md' }).decision).toBe('deny');
    expect(decideAiAction(gw({ allowedFolders: ['👩‍💻 Dev'] }), [], { action: 'read', path: '👩💻 Dev/x.md' }).decision).toBe('deny');
  });
  it('un verrou l’emporte toujours, sous toutes les graphies, même dans un dossier autorisé', () => {
    const locked = [HOMME + '/Secret'];
    for (const path of [HOMME + '/Secret/Plan.md', '2. 🧑 L’HOMME VOLANT/secret/Plan.md', '2. 🧑\uFE0F L’HOMME VOLANT/Secret\uFE0F/Plan.md']) {
      const d = decideAiAction(s, locked, { action: 'read', path });
      expect(d.decision, path).toBe('deny');
      expect(d.reason).toMatch(/verrouillé/);
    }
    expect(isVisibleToAi(s, locked, HOMME + '/Secret/Plan.md')).toBe(false);
  });
  it('un caractère invisible ne cache jamais un dossier interne ni un « .. »', () => {
    for (const path of ['\uFE0F.123ecriture/ai-journal.json', 'a/.\uFE0F./b.md', '.\uFE0F./x.md', BASE + '/\uFE0F.git/config', '\uFE0F..\uFE0F/x']) {
      const d = decideAiAction(gw(), [], { action: 'read', path });
      expect(d.decision, JSON.stringify(path)).toBe('deny');
    }
    expect(isVisibleToAi(gw(), [], '.123ecriture/ai-journal.json')).toBe(false);
  });
});

describe('refus « hors des dossiers autorisés » : liste des dossiers autorisés', () => {
  it('liste les dossiers autorisés', () => {
    const d = decideAiAction(gw({ allowedFolders: ALLOWED }), [], { action: 'read', path: 'Hors liste/x.md' });
    expect(d.reason).toContain('est hors des dossiers autorisés.');
    for (const f of ALLOWED) expect(d.reason).toContain('« ' + f + ' »');
    expect(denialKind(d.reason)).toBe('outside');
  });
  it('ne cite jamais un dossier verrouillé, ni rien qui soit dedans', () => {
    const settings = gw({ allowedFolders: ['Ouvert', 'Coffre fermé', 'Zone/Dedans'] });
    const locked = ['Coffre fermé', 'Zone'];
    const d = decideAiAction(settings, locked, { action: 'read', path: 'Ailleurs/x.md' });
    expect(d.decision).toBe('deny');
    expect(d.reason).toContain('« Ouvert »');
    expect(d.reason).not.toContain('Coffre fermé');
    expect(d.reason).not.toContain('Zone');
    // un verrou à l'intérieur d'un dossier autorisé n'apparaît pas non plus
    const d2 = decideAiAction(gw({ allowedFolders: ['A'] }), ['A/Secret'], { action: 'read', path: 'Z/x.md' });
    expect(d2.reason).toContain('« A »');
    expect(d2.reason).not.toContain('Secret');
    // tout est verrouillé : aucune liste
    expect(allowedFoldersHint(gw({ allowedFolders: ['A'] }), ['A'])).toBe('');
  });
  it('un refus pour verrou ne liste pas les dossiers autorisés et reste « locked »', () => {
    const d = decideAiAction(gw({ allowedFolders: ['A'] }), ['A/Secret'], { action: 'read', path: 'A/Secret/x.md' });
    expect(d.reason).toMatch(/verrouillé/);
    expect(d.reason).not.toMatch(/Dossiers autorisés/);
    expect(denialKind(d.reason)).toBe('locked');
  });
  it('la liste est bornée, et un nom de dossier contenant « verrouillé » ne change pas le type du refus', () => {
    const many = Array.from({ length: 30 }, (_, n) => 'D' + n);
    expect(allowedFoldersHint(gw({ allowedFolders: many }), [])).toContain('(+18)');
    const d = decideAiAction(gw({ allowedFolders: ['Zone verrouillée'] }), [], { action: 'read', path: 'X/y.md' });
    expect(denialKind(d.reason)).toBe('outside');
  });
});

describe('outils : le chemin réel du coffre, jamais celui écrit par l’IA', () => {
  const settings = gw({ allowedFolders: ALLOWED });

  it('F1 list_files « 0. ⚙ BASE » (sans U+FE0F) : autorisé, chemin réel dans le journal, la trace et la liste', async () => {
    const { deps, journal } = setup(settings);
    const run = await runVaultAiToolDetailed('list_files', { folder: '0. ⚙ BASE' }, deps);
    expect(run.result.isError).toBeUndefined();
    expect(out(run)).toContain(BASE + '/Règles.md');
    expect(run.trace.path).toBe(BASE);
    expect(run.trace.correctedFrom).toBe('0. ⚙ BASE');
    expect(journal.at(-1)?.path).toBe(BASE);
    expect(out(run)).not.toContain('0. ⚙ BASE/');
  });
  it('F2 read_file « 2. 🧑 L’HOMME VOLANT/Intrigue.md » (apostrophe typographique) : lit la vraie note', async () => {
    const { deps, journal } = setup(settings);
    const run = await runVaultAiToolDetailed('read_file', { path: '2. 🧑 L’HOMME VOLANT/Intrigue.md' }, deps);
    expect(out(run)).toBe('CONTENU-INTRIGUE');
    expect(run.trace.path).toBe(HOMME + '/Intrigue.md');
    expect(run.trace.correctedFrom).toBe('2. 🧑 L’HOMME VOLANT/Intrigue.md');
    expect(journal.at(-1)).toMatchObject({ path: HOMME + '/Intrigue.md', decision: 'allow' });
  });
  it('read_file sous un dossier réel écrit avec ’ (coffre) et demandé avec \' ; emoji sans U+FE0F', async () => {
    const { deps } = setup(settings);
    const run = await runVaultAiToolDetailed('read_file', { path: "1. 👁 L'ENCHANTERESSE/lieux" }, deps);
    expect(out(run)).toBe('CONTENU-ENCHANTERESSE');
    expect(run.trace.path).toBe('1. 👁️ L’ENCHANTERESSE/Lieux.md');
  });
  it('un refus « hors des dossiers autorisés » liste les dossiers autorisés (pour se corriger)', async () => {
    const { deps } = setup(settings);
    const run = await runVaultAiToolDetailed('read_file', { path: 'Hors liste/x.md' }, deps);
    expect(run.result.isError).toBe(true);
    expect(run.trace.denied?.kind).toBe('outside');
    expect(out(run)).toContain('« ' + BASE + ' »');
    expect(out(run)).not.toContain('CONTENU-HORS-LISTE');
    const list = await runVaultAiToolDetailed('list_files', { folder: 'Hors liste' }, deps);
    expect(list.trace.denied?.kind).toBe('outside');
    expect(out(list)).toContain('Dossiers autorisés');
  });

  // Non-régression de sécurité : la normalisation ne rend rien accessible.
  it('SÉCURITÉ : un dossier verrouillé reste invisible et illisible sous toutes ses graphies', async () => {
    const locked = [HOMME + '/Secret', '0. ⚙️ BASE'];
    const { deps, journal } = setup(settings, locked);
    for (const path of [HOMME + '/Secret/Plan.md', '2. 🧑 L’HOMME VOLANT/Secret/Plan.md', '2. 🧑 L’HOMME VOLANT/SECRET/plan.md', '0. ⚙ BASE/Règles.md', '0. ⚙️ BASE/Règles.md']) {
      const run = await runVaultAiToolDetailed('read_file', { path }, deps);
      expect(run.result.isError, path).toBe(true);
      expect(out(run), path).not.toMatch(/CONTENU-/);
      expect(run.trace.denied?.kind, path).toBe('locked');
    }
    for (const folder of ['0. ⚙ BASE', '2. 🧑 L’HOMME VOLANT/Secret']) {
      const run = await runVaultAiToolDetailed('list_files', { folder }, deps);
      expect(out(run), folder).not.toMatch(/Plan\.md|Règles\.md/);
    }
    // la racine et les dossiers voisins ne montrent pas le verrouillé
    const root = await runVaultAiToolDetailed('list_files', { depth: 3 }, deps);
    expect(out(root)).not.toMatch(/Plan\.md|Règles\.md|Secret/);
    expect(journal.some((j) => j.decision === 'allow' && /Secret|Règles/.test(j.path))).toBe(false);
  });
  it('SÉCURITÉ : une graphie approchée ne fait jamais deviner ni lire un fichier verrouillé (résolution floue)', async () => {
    const { deps } = setup(gw(), ['Privé']);
    for (const path of ['Prive/journal.md', 'PRIVÉ/JOURNAL', 'Privé/journal', 'Priv\u00e9\uFE0F/journal.md', 'priv/journal.md']) {
      const run = await runVaultAiToolDetailed('read_file', { path }, deps);
      expect(out(run), path).not.toContain('CONTENU-PRIVE');
      expect(out(run), path).not.toContain('journal.md\n');
    }
    // le dossier voisin « Privé-bis » reste lisible : le verrou s'arrête à la limite de segment
    const ok = await runVaultAiToolDetailed('read_file', { path: 'Privé-bis/autre.md' }, deps);
    expect(out(ok)).toBe('CONTENU-PRIVE-BIS');
  });
  it('SÉCURITÉ : hors liste reste hors liste (graphie approchée, chemin résolu, recherche)', async () => {
    const { deps } = setup(settings);
    for (const path of ['Hors liste/x.md', 'hors liste/x', 'Hors\uFE0F liste/x.md', 'Hors liste/../Hors liste/x.md']) {
      const run = await runVaultAiToolDetailed('read_file', { path }, deps);
      expect(out(run), path).not.toContain('CONTENU-HORS-LISTE');
    }
    const found = await runVaultAiToolDetailed('search', { query: 'x' }, deps);
    expect(out(found)).not.toContain('Hors liste');
    const root = await runVaultAiToolDetailed('list_files', { depth: 3 }, deps);
    expect(out(root)).not.toMatch(/Hors liste|Privé/);
  });
  it('SÉCURITÉ : le dossier interne .123ecriture reste inaccessible, caractères invisibles compris', async () => {
    const { deps } = setup(gw());
    for (const path of ['.123ecriture/ai-journal.json', '\uFE0F.123ecriture/ai-journal.json', '.\uFE0F123ecriture/ai-journal.json']) {
      const run = await runVaultAiToolDetailed('read_file', { path }, deps);
      expect(out(run), JSON.stringify(path)).not.toContain('CONTENU-INTERNE');
    }
  });
  it('SÉCURITÉ : deux dossiers qui ne diffèrent que par la graphie — le verrou protège les deux', async () => {
    const files = { "Zone d'ombre/a.md": 'CONTENU-A', 'Zone d’ombre/b.md': 'CONTENU-B' };
    const { deps } = setup(gw(), ["Zone d'ombre"], files);
    for (const path of ["Zone d'ombre/a.md", 'Zone d’ombre/b.md']) {
      const run = await runVaultAiToolDetailed('read_file', { path }, deps);
      expect(out(run), path).not.toMatch(/CONTENU-/);
    }
  });
  it('la résolution floue ne renvoie rien d’ambigu', () => {
    const files = ["Zone d'ombre/a.md", 'Zone d’ombre/a.md'];
    expect(resolveLoosePath('zone d’ombre/a', files).match).toBeUndefined();
    expect(foldLoose('0. ⚙ BASE')).toBe(foldLoose('0. ⚙️ BASE'));
  });
});
