import { describe, expect, it } from 'vitest';

import { createImageCache, noteImageRef } from './graphImages';

describe('noteImageRef', () => {
  it('propriété image / cover / couverture (wiki, chemin, URL)', () => {
    expect(noteImageRef({ image: '[[portrait.png]]' }, '')).toEqual({ kind: 'vault', target: 'portrait.png' });
    expect(noteImageRef({ Cover: 'images/couv.JPG' }, '')).toEqual({ kind: 'vault', target: 'images/couv.JPG' });
    expect(noteImageRef({ couverture: ['https://ex.org/a.png'] }, '')).toEqual({ kind: 'url', url: 'https://ex.org/a.png' });
    expect(noteImageRef({ image: '![[carte.webp|300]]' }, '')).toEqual({ kind: 'vault', target: 'carte.webp' });
  });

  it('sinon première image intégrée du texte, dans l’ordre', () => {
    expect(noteImageRef({}, 'Texte ![[Autre note]] puis ![x](pj/b.png) et ![[a.jpg]]')).toEqual({ kind: 'vault', target: 'pj/b.png' });
    expect(noteImageRef(undefined, '![[a.jpg]] ![x](pj/b.png)')).toEqual({ kind: 'vault', target: 'a.jpg' });
    expect(noteImageRef({}, '![l](<dossier/mon image.png> "titre")')).toEqual({ kind: 'vault', target: 'dossier/mon image.png' });
  });

  it('propriété qui n’est pas une image : on regarde le texte', () => {
    expect(noteImageRef({ image: 'pas une image' }, '![[ok.png]]')).toEqual({ kind: 'vault', target: 'ok.png' });
    expect(noteImageRef({ image: 42 }, '')).toBeNull();
    expect(noteImageRef({}, '[[lien.png]] sans !')).toBeNull();
  });
});

describe('createImageCache', () => {
  it('une lecture par clé, LRU borné, images trop lourdes ignorées, erreurs → null', async () => {
    const calls: string[] = [];
    const cache = createImageCache(
      async (k) => {
        calls.push(k);
        if (k === 'err') throw new Error('x');
        return k === 'big' ? 'x'.repeat(50) : `data:${k}`;
      },
      2,
      20,
    );
    expect(await cache.get('a')).toBe('data:a');
    expect(await cache.get('a')).toBe('data:a');
    expect(calls).toEqual(['a']);
    expect(await cache.get('big')).toBeNull();
    expect(await cache.get('err')).toBeNull();
    expect(cache.size).toBe(2);
    await cache.get('a'); // évincée (LRU) → relue
    expect(calls.filter((c) => c === 'a')).toHaveLength(2);
  });
});
