import { describe, expect, it } from 'vitest';

import { mergeConfigJson, isStructuredConfigFile } from '../sync/configMerge';
import { validateConfigText } from '../sync/configGuard';
import { isHashableRelPath } from '../sync/syncRules';
import { harnessFromSetup } from './aiSetup';
import {
  AI_SETUP_PATH,
  EMPTY_AI_SETUP_FILE,
  createAiSetupStore,
  mergeAiSetupWithoutBase,
  normalizeAiSetupFile,
  parseAiSetupText,
  removeHarness,
  serializeAiSetupFile,
  upsertHarness,
} from './aiSetupFile';

const h = (id: string, name: string, updatedAt: string) => harnessFromSetup(name, { disabledTools: ['graph'] }, { id, now: new Date(updatedAt) });

describe('fichier ai-setup.json', () => {
  it('fichier absent ou vide : réglage vide, lisible', () => {
    expect(parseAiSetupText(null)).toEqual({ file: EMPTY_AI_SETUP_FILE, ok: true });
    expect(parseAiSetupText('  ')).toEqual({ file: EMPTY_AI_SETUP_FILE, ok: true });
  });
  it('JSON illisible : ok = false (jamais écrasé sans copie)', () => {
    expect(parseAiSetupText('{pas du json').ok).toBe(false);
  });
  it('relit ce qu’il écrit, ignore l’inconnu, dédoublonne les harnais', () => {
    const file = upsertHarness(upsertHarness({ ...EMPTY_AI_SETUP_FILE, skillsFolder: 'Fiches', defaults: { disabledTools: ['web_search'] } }, h('a', 'A', '2026-12-01T00:00:00Z')), h('a', 'A bis', '2026-12-02T00:00:00Z'));
    expect(file.harnesses.map((x) => x.name)).toEqual(['A bis']);
    expect(parseAiSetupText(serializeAiSetupFile(file)).file).toEqual(file);
    const noisy = normalizeAiSetupFile({ skillsFolder: '..', defaults: { harnessId: 'x', disabledTools: ['graph', 'zzz'] }, harnesses: [{ id: 'a', name: 'A' }, { id: 'a', name: 'doublon' }, { id: 'builtin:x', name: 'Y' }, 7], futur: true });
    expect(noisy).toEqual({ version: 1, skillsFolder: 'Skills', defaults: { disabledTools: ['graph'] }, harnesses: [{ id: 'a', name: 'A' }] });
    expect(removeHarness(file, 'a').harnesses).toEqual([]);
  });
});

describe('fusion sans base', () => {
  const local = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, skillsFolder: 'Local', harnesses: [h('a', 'A local', '2026-12-03T00:00:00Z'), h('b', 'B', '2026-12-01T00:00:00Z')] });
  const remote = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, skillsFolder: 'Cloud', harnesses: [h('a', 'A cloud', '2026-12-02T00:00:00Z'), h('c', 'C', '2026-12-01T00:00:00Z')] });
  it('union des harnais, version la plus récente par harnais, réglages du côté le plus récent', () => {
    const merged = parseAiSetupText(mergeAiSetupWithoutBase(local, remote, 'remote')!).file;
    expect(merged.harnesses.map((x) => x.name)).toEqual(['A local', 'C', 'B']);
    expect(merged.skillsFolder).toBe('Cloud');
    expect(parseAiSetupText(mergeAiSetupWithoutBase(local, remote, 'local')!).file.skillsFolder).toBe('Local');
  });
  it('un côté illisible : null', () => {
    expect(mergeAiSetupWithoutBase('{', remote, 'remote')).toBeNull();
  });
  it('branché sur le moteur de synchro (configMerge) et la garde de config', () => {
    expect(isStructuredConfigFile(AI_SETUP_PATH)).toBe(true);
    const r = mergeConfigJson(null, local, remote, 'remote', AI_SETUP_PATH);
    expect(r.kind).toBe('merged');
    if (r.kind === 'merged') expect((r.value as { harnesses: unknown[] }).harnesses).toHaveLength(3);
  });
  it('avec base : fusion structurée par id de harnais', () => {
    const base = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, harnesses: [h('a', 'A', '2026-12-01T00:00:00Z')] });
    const l = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, harnesses: [h('a', 'A', '2026-12-01T00:00:00Z'), h('b', 'B', '2026-12-02T00:00:00Z')] });
    const r = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, harnesses: [h('a', 'A', '2026-12-01T00:00:00Z'), h('c', 'C', '2026-12-02T00:00:00Z')] });
    const merged = mergeConfigJson(base, l, r, 'remote', AI_SETUP_PATH);
    expect(merged.kind).toBe('merged');
    if (merged.kind === 'merged') expect((merged.value as { harnesses: { id: string }[] }).harnesses.map((x) => x.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('synchronisation du fichier', () => {
  it('le fichier voyage avec le coffre', () => {
    expect(isHashableRelPath(AI_SETUP_PATH)).toBe(true);
    expect(isHashableRelPath(`${AI_SETUP_PATH}.corrupt-1`)).toBe(false);
  });
  it('la garde refuse un fichier mal formé et accepte le bon', () => {
    expect(validateConfigText(AI_SETUP_PATH, serializeAiSetupFile(EMPTY_AI_SETUP_FILE)).ok).toBe(true);
    expect(validateConfigText(AI_SETUP_PATH, '[]').ok).toBe(false);
    expect(validateConfigText(AI_SETUP_PATH, '{"harnesses":3}').ok).toBe(false);
    expect(validateConfigText(AI_SETUP_PATH, '{"harnesses":[{"id":"a"}]}').ok).toBe(false);
  });
});

function memoryIo(initial: Record<string, string> = {}) {
  const files = { ...initial };
  const writes: string[] = [];
  return {
    files,
    writes,
    io: {
      readText: async (p: string) => {
        if (!(p in files)) throw new Error('absent');
        return files[p];
      },
      writeText: async (p: string, c: string) => {
        writes.push(p);
        files[p] = c;
      },
    },
  };
}

describe('magasin', () => {
  it('ne crée rien tant qu’il n’y a rien à enregistrer', async () => {
    const m = memoryIo();
    const store = createAiSetupStore(m.io);
    await store.load('coffre');
    expect(store.getSnapshot().loaded).toBe(true);
    await store.update((f) => f);
    expect(m.writes).toEqual([]);
  });
  it('écrit une fois, relit le disque avant de modifier, n’écrit pas deux fois la même chose', async () => {
    const m = memoryIo();
    const store = createAiSetupStore(m.io);
    await store.load('coffre');
    await store.update((f) => upsertHarness(f, h('a', 'A', '2026-12-01T00:00:00Z')));
    // une synchro a déposé un autre harnais entre-temps
    m.files[AI_SETUP_PATH] = serializeAiSetupFile({ ...EMPTY_AI_SETUP_FILE, harnesses: [h('a', 'A', '2026-12-01T00:00:00Z'), h('z', 'Z', '2026-12-01T00:00:00Z')] });
    await store.update((f) => upsertHarness(f, h('b', 'B', '2026-12-01T00:00:00Z')));
    expect(parseAiSetupText(m.files[AI_SETUP_PATH]).file.harnesses.map((x) => x.id)).toEqual(['a', 'z', 'b']);
    const writes = m.writes.length;
    await store.update((f) => f);
    expect(m.writes.length).toBe(writes);
    expect(store.getSnapshot().file.harnesses).toHaveLength(3);
  });
  it('garde une copie d’un fichier illisible avant d’écrire par-dessus', async () => {
    const m = memoryIo({ [AI_SETUP_PATH]: '{abîmé' });
    const store = createAiSetupStore(m.io);
    await store.load('coffre');
    await store.update((f) => ({ ...f, skillsFolder: 'Fiches' }));
    const copy = Object.keys(m.files).find((p) => p.includes('.corrupt-'));
    expect(copy && m.files[copy]).toBe('{abîmé');
    expect(parseAiSetupText(m.files[AI_SETUP_PATH]).file.skillsFolder).toBe('Fiches');
  });
  it('refuse d’écrire sans coffre ouvert et notifie les abonnés', async () => {
    const store = createAiSetupStore(memoryIo().io);
    await expect(store.update((f) => f)).rejects.toThrow(/Aucun coffre/);
    let calls = 0;
    const off = store.subscribe(() => (calls += 1));
    await store.load('v1');
    off();
    expect(calls).toBeGreaterThan(0);
  });
});
