import { describe, expect, it } from 'vitest';

import { validateConfigText } from './configGuard';
import { isStructuredConfigFile, mergeConfigJson } from './configMerge';
import { isHashableRelPath, shouldWatchTrigger } from './syncRules';

// occurrences.json : fichier caché du coffre, SYNCHRONISÉ, fusionné par entrée.
const P = '.123ecriture/occurrences.json';
const j = (v: unknown) => JSON.stringify(v, null, 2);
const o = (id: string, extra: Record<string, unknown> = {}) => ({ id, word: id, description: '', createdAt: 'c', ...extra });
const merged = (r: ReturnType<typeof mergeConfigJson>) => {
  if (r.kind !== 'merged') throw new Error(r.kind);
  return JSON.parse(r.text) as ReturnType<typeof o>[];
};

describe('occurrences.json — synchronisation', () => {
  it('voyage avec le coffre, fusion structurée, jamais dans l’explorateur', () => {
    expect(isHashableRelPath(P)).toBe(true);
    expect(shouldWatchTrigger(P)).toBe(true);
    expect(isStructuredConfigFile(P)).toBe(true);
    expect(isHashableRelPath('.123ecriture/occurrences.conflict-2026.json')).toBe(false);
  });
  it('fusion par entrée : ajouts des deux côtés et champs différents', () => {
    const base = j([o('a')]);
    const local = j([o('a', { description: 'déf locale' }), o('l')]);
    const remote = j([o('a', { keywords: ['A', 'Alpha'] }), o('r')]);
    const out = merged(mergeConfigJson(base, local, remote, 'remote', P));
    expect(out.map((x) => x.id).sort()).toEqual(['a', 'l', 'r']);
    const a = out.find((x) => x.id === 'a') as Record<string, unknown>;
    expect(a.description).toBe('déf locale');
    expect(a.keywords).toEqual(['A', 'Alpha']);
  });
  it('même champ modifié des deux côtés : le plus récent gagne', () => {
    const base = j([o('a', { description: 'v0' })]);
    const local = j([o('a', { description: 'local' })]);
    const remote = j([o('a', { description: 'cloud' })]);
    expect(merged(mergeConfigJson(base, local, remote, 'local', P))[0].description).toBe('local');
    expect(merged(mergeConfigJson(base, local, remote, 'remote', P))[0].description).toBe('cloud');
  });
  it('suppression d’un côté respectée (pas de résurrection)', () => {
    const base = j([o('a'), o('b')]);
    const out = merged(mergeConfigJson(base, j([o('a')]), base, 'remote', P));
    expect(out.map((x) => x.id)).toEqual(['a']);
  });
  it('sans base fiable : un côté gagne en entier (l’autre est sauvegardé par l’appelant)', () => {
    const r = mergeConfigJson(null, j([o('a')]), j([o('b')]), 'local', P);
    expect(r.kind).toBe('side-wins');
  });
  it('garde-fou de forme', () => {
    expect(validateConfigText(P, j([o('a')])).ok).toBe(true);
    expect(validateConfigText(P, j({})).ok).toBe(false);
    expect(validateConfigText(P, j([{ word: 'x' }])).ok).toBe(false);
  });
});
