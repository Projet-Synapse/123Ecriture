import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  cachedNoteLinks,
  clearNoteCache,
  getNoteCacheSize,
  invalidateCachedNote,
  loadCachedNote,
  mapNotesBatched,
} from '../../../desktop/electron/noteCache';

let tempDir: string | null = null;

afterEach(async () => {
  clearNoteCache();
  vi.restoreAllMocks();
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe('noteCache (desktop main process)', () => {
  it('ne relit pas une note inchangée depuis le disque et invalide dès que le fichier change ou est invalidé', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), '123ecriture-note-cache-'));
    const fileA = path.join(tempDir, 'a.mdx');
    await fs.writeFile(fileA, '---\ntags: [idee]\n---\nLien vers [[Beta]].\n', 'utf8');

    const readSpy = vi.spyOn(fs, 'readFile');

    const first = await loadCachedNote(fileA);
    expect(first).not.toBeNull();
    expect(first!.data?.tags).toEqual(['idee']);
    expect(cachedNoteLinks(first!)).toEqual(['Beta']);
    expect(readSpy).toHaveBeenCalledTimes(1);
    expect(getNoteCacheSize()).toBe(1);

    // Second appel : servi depuis le cache (0 lecture disque supplémentaire)
    const second = await loadCachedNote(fileA);
    expect(second).toBe(first);
    expect(readSpy).toHaveBeenCalledTimes(1);

    // Modification sur disque : taille différente -> relecture automatique
    await fs.writeFile(fileA, '---\ntags: [idee, v2]\n---\nLien vers [[Gamma]] et [[Delta]].\n', 'utf8');
    const third = await loadCachedNote(fileA);
    expect(third).not.toBeNull();
    expect(third!.data?.tags).toEqual(['idee', 'v2']);
    expect(cachedNoteLinks(third!)).toEqual(['Gamma', 'Delta']);
    expect(readSpy).toHaveBeenCalledTimes(2);

    // Invalidation explicite (ex. écriture locale dans la même milliseconde)
    invalidateCachedNote(fileA);
    expect(getNoteCacheSize()).toBe(0);
    await loadCachedNote(fileA);
    expect(readSpy).toHaveBeenCalledTimes(3);
  });

  it('mapNotesBatched respecte l’ordre des résultats et borne la concurrence', async () => {
    let active = 0;
    let maxActive = 0;
    const items = Array.from({ length: 20 }, (_, i) => i);
    const out = await mapNotesBatched(
      items,
      async (n) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return n * 2;
      },
      4,
    );
    expect(out).toEqual(items.map((n) => n * 2));
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(maxActive).toBeGreaterThan(1);
  });
});
