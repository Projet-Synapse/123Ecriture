import { describe, expect, it } from 'vitest';

import { createLinkSuggestIgnore, IGNORE_STORAGE_KEY, MAX_IGNORED } from './linkSuggestIgnore';

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe('linkSuggestIgnore', () => {
  it('par note ET par occurrence, persistant', () => {
    const s = memoryStorage();
    const a = createLinkSuggestIgnore(s);
    a.ignore('A.md', 'o1');
    expect(a.isIgnored('A.md', 'o1')).toBe(true);
    expect(a.isIgnored('A.md', 'o2')).toBe(false);
    expect(a.isIgnored('B.md', 'o1')).toBe(false);
    expect(createLinkSuggestIgnore(s).isIgnored('A.md', 'o1')).toBe(true);
  });
  it('sans note connue : jamais ignoré, rien stocké', () => {
    const s = memoryStorage();
    const a = createLinkSuggestIgnore(s);
    a.ignore(null, 'o1');
    expect(a.isIgnored(null, 'o1')).toBe(false);
    expect(s.data.size).toBe(0);
  });
  it('stockage corrompu ou absent : repli sans erreur', () => {
    const s = memoryStorage();
    s.setItem(IGNORE_STORAGE_KEY, '{oups');
    expect(createLinkSuggestIgnore(s).isIgnored('A.md', 'o1')).toBe(false);
    const m = createLinkSuggestIgnore(null);
    m.ignore('A.md', 'o1');
    expect(m.isIgnored('A.md', 'o1')).toBe(true);
  });
  it('borné à MAX_IGNORED', () => {
    const s = memoryStorage();
    const a = createLinkSuggestIgnore(s);
    for (let i = 0; i <= MAX_IGNORED; i++) a.ignore('N' + i, 'o');
    expect((JSON.parse(s.getItem(IGNORE_STORAGE_KEY)!) as string[]).length).toBe(MAX_IGNORED);
    expect(a.isIgnored('N0', 'o')).toBe(false);
  });
});
