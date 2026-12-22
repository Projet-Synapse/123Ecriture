import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  decideAiAction,
  DEFAULT_AI_GATEWAY,
  isVisibleToAi,
  normalizeAiGateway,
  remapGatewayFolderPaths,
  type AiGatewaySettings,
  type AiJournalEntry,
} from './aiPolicy';
import { runVaultAiToolDetailed, type McpDeps } from './mcpCore';
import {
  foldSegmentLoose,
  isActiveVaultPlaceholder,
  resolveParentFolderPath,
  resolveVaultMatch,
  resolveVaultSegmentPath,
} from './vaultQuery';
import { createVaultGateway, flushVaultJournals } from '../../../../apps/desktop/electron/vaultGatewayCore';

const tempDirs: string[] = [];

afterEach(async () => {
  await flushVaultJournals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeVault(files: Record<string, string>, prefs?: { aiGateway?: Partial<AiGatewaySettings>; aiLockedPaths?: string[] }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '123ecr-tolerant-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf-8');
  }
  if (prefs) {
    const pFile = path.join(dir, '.123ecriture', 'preferences.json');
    fs.mkdirSync(path.dirname(pFile), { recursive: true });
    fs.writeFileSync(pFile, JSON.stringify(prefs, null, 2), 'utf-8');
  }
  return dir;
}

describe('1. Dossiers verrouillés (liste noire) + migration allowedFolders', () => {
  it('liste vide par défaut : tout le coffre actif est autorisé (sauf verrous 🔒 et dossiers internes)', () => {
    expect(DEFAULT_AI_GATEWAY.lockedFolders).toEqual([]);
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: 'Roman/Chapitre 1.md' }).decision).toBe('allow');
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: 'Journal/2026.md' }).decision).toBe('allow');
    expect(decideAiAction(DEFAULT_AI_GATEWAY, ['Journal'], { action: 'read', path: 'Journal/2026.md' }).decision).toBe('deny');
    expect(decideAiAction(DEFAULT_AI_GATEWAY, [], { action: 'read', path: '.123ecriture/preferences.json' }).decision).toBe('deny');
  });

  it('dossier verrouillé + sous-dossiers refusés pour lecture, recherche et écriture', () => {
    const gw: AiGatewaySettings = {
      ...DEFAULT_AI_GATEWAY,
      permissions: { ...DEFAULT_AI_GATEWAY.permissions, create: 'allow', edit: 'allow', move: 'allow', delete: 'allow' },
      lockedFolders: ['Perso/Intime'],
    };
    expect(decideAiAction(gw, [], { action: 'read', path: 'Perso/Intime/Journal.md' }).decision).toBe('deny');
    expect(decideAiAction(gw, [], { action: 'read', path: 'Perso/Intime/2026/Mars.md' }).decision).toBe('deny');
    expect(decideAiAction(gw, [], { action: 'edit', path: 'Perso/Intime/Journal.md' }).decision).toBe('deny');
    expect(decideAiAction(gw, [], { action: 'move', path: 'Public/a.md', destPath: 'Perso/Intime/a.md' }).decision).toBe('deny');
    expect(isVisibleToAi(gw, [], 'Perso/Intime/Journal.md')).toBe(false);
    // Frère / parent non verrouillé reste ouvert
    expect(decideAiAction(gw, [], { action: 'read', path: 'Perso/Public.md' }).decision).toBe('allow');
    expect(decideAiAction(gw, [], { action: 'read', path: 'Perso/Intime-bis/ok.md' }).decision).toBe('allow');
  });

  it('migration propre : un ancien allowedFolders stocké est ignoré et ne bloque plus le coffre actif', () => {
    const migrated = normalizeAiGateway({
      enabled: true,
      allowedFolders: ['UniquementCeDossier'],
    });
    expect(migrated.lockedFolders).toEqual([]);
    expect('allowedFolders' in migrated).toBe(false);
    expect(decideAiAction(migrated, [], { action: 'read', path: 'AutreDossier/Note.md' }).decision).toBe('allow');
  });
});

describe('2. remapGatewayFolderPaths (renommage / déplacement de dossier)', () => {
  it('met à jour correspondance exacte, sous-dossiers, alwaysAllowedFiles et déduplique sans toucher aux autres dossiers', () => {
    const base: AiGatewaySettings = {
      ...DEFAULT_AI_GATEWAY,
      lockedFolders: ['2. 🦸 L’HOMME VOLANT', "2. 🦸 L'HOMME VOLANT/Privé", 'Autres/Notes', 'Archives/Héros'],
      alwaysAllowedFiles: {
        v1: ["2. 🦸 L'HOMME VOLANT/Chapitre 1.md", 'Autres/Libre.md'],
        v2: ["2. 🦸 L'HOMME VOLANT/AutreCoffre.md"],
      },
    };
    const next = remapGatewayFolderPaths(base, "2. 🦸 L'HOMME VOLANT", 'Archives/Héros', 'v1');
    expect(next).not.toBe(base);
    expect(next.lockedFolders).toEqual(['Archives/Héros', 'Archives/Héros/Privé', 'Autres/Notes']);
    expect(next.alwaysAllowedFiles).toEqual({
      v1: ['Archives/Héros/Chapitre 1.md', 'Autres/Libre.md'],
      v2: ["2. 🦸 L'HOMME VOLANT/AutreCoffre.md"],
    });
  });

  it('renvoie la même référence si aucun chemin n’est concerné', () => {
    const base: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, lockedFolders: ['Privé'] };
    expect(remapGatewayFolderPaths(base, 'Public', 'Archives/Public')).toBe(base);
    expect(remapGatewayFolderPaths(base, 'Privé', 'Privé')).toBe(base);
  });
});

describe('3. Paramètre vault tolérant', () => {
  const authorized = [
    { id: 'v1', name: '✒️ WORLDBUILDING' },
    { id: 'v2', name: '💐 EPANOUISSEMENT PERSONNEL' },
    { id: 'v3', name: '📚 ÉTUDES' },
  ];

  it('vide et placeholders génériques → coffre actif', () => {
    expect(resolveVaultMatch(undefined, authorized)).toEqual({ kind: 'active' });
    expect(resolveVaultMatch('', authorized)).toEqual({ kind: 'active' });
    for (const p of ['coffre', 'Coffre', 'actif', 'ACTIF', 'default', 'défaut', 'current', 'ce coffre', 'coffre actif', 'vault', 'main']) {
      expect(isActiveVaultPlaceholder(p), p).toBe(true);
      expect(resolveVaultMatch(p, authorized), p).toEqual({ kind: 'active' });
    }
  });

  it('correspondance souple sans emoji / casse / accents / espaces', () => {
    expect(resolveVaultMatch('worldbuilding', authorized)).toEqual({ kind: 'match', vault: authorized[0] });
    expect(resolveVaultMatch('Epanouissement   personnel', authorized)).toEqual({ kind: 'match', vault: authorized[1] });
    expect(resolveVaultMatch('etudes', authorized)).toEqual({ kind: 'match', vault: authorized[2] });
  });

  it('coffre vraiment inconnu → not_found et message d’erreur guidant vers vault vide', async () => {
    expect(resolveVaultMatch('Inexistant', authorized)).toEqual({ kind: 'not_found' });

    const v1Dir = makeVault({ 'Note.md': 'Bonjour' });
    const v2Dir = makeVault({ 'Bio.md': 'Bien-être' });
    const gw = createVaultGateway({
      getVaults: () => [
        { id: 'v1', name: '✒️ WORLDBUILDING', path: v1Dir, cloudLinked: false, remoteVaultId: null },
        { id: 'v2', name: '💐 EPANOUISSEMENT PERSONNEL', path: v2Dir, cloudLinked: false, remoteVaultId: null },
      ],
      getActiveVaultId: () => 'v1',
      getAppPreferences: () => ({
        aiGateway: { ...DEFAULT_AI_GATEWAY, enabled: true, allowedVaultIds: ['v1', 'v2'] },
        aiLockedPaths: [],
      }),
    });

    // Placeholder "coffre" → coffre actif (v1)
    const rPlaceholder = await gw.callTool('read_file', { vault: 'coffre', path: 'Note.md' });
    expect(rPlaceholder.result.isError).toBeUndefined();
    expect(rPlaceholder.result.content[0].text).toBe('Bonjour');

    // Nom sans emoji + casse → v2
    const rLoose = await gw.callTool('read_file', { vault: 'Epanouissement personnel', path: 'Bio.md' });
    expect(rLoose.result.isError).toBeUndefined();
    expect(rLoose.result.content[0].text).toBe('Bien-être');

    // Coffre vraiment inconnu → erreur explicite rappelant de laisser vault vide
    const rUnknown = await gw.callTool('list_files', { vault: 'Murphy' });
    expect(rUnknown.result.isError).toBe(true);
    expect(rUnknown.result.content[0].text).toContain('Laisse le paramètre « vault » vide');
  });
});

describe('4. Résolution souple des chemins (emojis + préfixes numériques) + sécurité stricte', () => {
  const FILES: Record<string, string> = {
    "2. 🦸 L'HOMME VOLANT/📖 STORYTELLING/01 - Chapitre 1.md": 'Contenu du chapitre 1',
    "2. 🦸 L'HOMME VOLANT/🔒 SECRET/Plan.md": 'Top secret',
    '1. 🌿 PROJET/A.md': 'A',
    '2. 🌿 PROJET/B.md': 'B',
  };

  function makeDeps(settings: AiGatewaySettings = DEFAULT_AI_GATEWAY, locked: string[] = []): { deps: McpDeps; journal: AiJournalEntry[]; written: Record<string, string> } {
    const store = { ...FILES };
    const journal: AiJournalEntry[] = [];
    const deps: McpDeps = {
      vaultId: 'v1',
      vaultName: 'Test',
      load: async () => ({ settings, locked }),
      listFiles: async () => Object.keys(store),
      readFile: async (p) => {
        if (!(p in store)) throw new Error('ENOENT');
        return store[p];
      },
      write: {
        createFile: async (p, c) => {
          store[p] = c;
        },
        editFile: async (p, c) => {
          store[p] = c;
        },
        moveFile: async (src, dst) => {
          store[dst] = store[src];
          delete store[src];
        },
        deleteFile: async (p) => {
          delete store[p];
        },
      },
      log: (e) => journal.push(e),
    };
    return { deps, journal, written: store };
  }

  it('foldSegmentLoose ignore emojis, préfixes numériques, casse et accents', () => {
    expect(foldSegmentLoose("2. 🦸 L'HOMME VOLANT")).toBe("l'homme volant");
    expect(foldSegmentLoose('📖 STORYTELLING')).toBe('storytelling');
    expect(foldSegmentLoose('01 - Chapitre 1.md')).toBe('chapitre 1.md');
    expect(foldSegmentLoose('2026')).toBe('2026');
  });

  it('résout segment par segment L’Homme Volant/Storytelling → 2. 🦸 L’HOMME VOLANT/📖 STORYTELLING', async () => {
    const all = Object.keys(FILES);
    expect(resolveVaultSegmentPath("L'Homme Volant/Storytelling", all, 'folder')).toEqual({
      match: "2. 🦸 L'HOMME VOLANT/📖 STORYTELLING",
    });
    expect(resolveVaultSegmentPath("L'Homme Volant/Storytelling/Chapitre 1", all, 'file')).toEqual({
      match: "2. 🦸 L'HOMME VOLANT/📖 STORYTELLING/01 - Chapitre 1.md",
    });
    expect(resolveParentFolderPath("L'Homme Volant/Storytelling/Nouveau.md", all)).toBe(
      "2. 🦸 L'HOMME VOLANT/📖 STORYTELLING/Nouveau.md",
    );

    const { deps } = makeDeps();
    const listRes = await runVaultAiToolDetailed('list_files', { folder: "L'Homme Volant/Storytelling" }, deps);
    expect(listRes.result.isError).toBeUndefined();
    expect(listRes.result.content[0].text).toContain("2. 🦸 L'HOMME VOLANT/📖 STORYTELLING/01 - Chapitre 1.md");

    const readRes = await runVaultAiToolDetailed('read_file', { path: "L'Homme Volant/Storytelling/Chapitre 1" }, deps);
    expect(readRes.result.isError).toBeUndefined();
    expect(readRes.result.content[0].text).toBe('Contenu du chapitre 1');
  });

  it('ne résout PAS un cas ambigu (1. 🌿 PROJET vs 2. 🌿 PROJET)', () => {
    const all = Object.keys(FILES);
    expect(resolveVaultSegmentPath('Projet', all, 'folder')).toEqual({ ambiguous: true });
  });

  it('SÉCURITÉ : un chemin approximatif ne peut JAMAIS contourner un dossier verrouillé (lecture ni écriture)', async () => {
    const gw: AiGatewaySettings = {
      ...DEFAULT_AI_GATEWAY,
      permissions: { ...DEFAULT_AI_GATEWAY.permissions, create: 'allow', edit: 'allow', delete: 'allow' },
      lockedFolders: ["2. 🦸 L'HOMME VOLANT/🔒 SECRET"],
    };
    const { deps, written } = makeDeps(gw);

    const listDenied = await runVaultAiToolDetailed('list_files', { folder: "L'Homme Volant/Secret" }, deps);
    expect(listDenied.result.isError).toBe(true);
    expect(listDenied.trace.denied?.kind).toBe('locked');

    const readDenied = await runVaultAiToolDetailed('read_file', { path: "L'Homme Volant/Secret/Plan.md" }, deps);
    expect(readDenied.result.isError).toBe(true);
    expect(readDenied.result.content[0].text).not.toContain('Top secret');
    expect(readDenied.trace.denied?.kind).toBe('locked');

    const editDenied = await runVaultAiToolDetailed('edit_file', { path: "L'Homme Volant/Secret/Plan.md", content: 'Hacked' }, deps);
    expect(editDenied.result.isError).toBe(true);
    expect(editDenied.trace.denied?.kind).toBe('locked');
    expect(written["2. 🦸 L'HOMME VOLANT/🔒 SECRET/Plan.md"]).toBe('Top secret');

    const createDenied = await runVaultAiToolDetailed('create_file', { path: "L'Homme Volant/Secret/Intrusion.md", content: 'Nope' }, deps);
    expect(createDenied.result.isError).toBe(true);
    expect(createDenied.trace.denied?.kind).toBe('locked');
    expect(written["2. 🦸 L'HOMME VOLANT/🔒 SECRET/Intrusion.md"]).toBeUndefined();
  });
});
