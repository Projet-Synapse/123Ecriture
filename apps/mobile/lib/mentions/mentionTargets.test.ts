import { describe, expect, it } from 'vitest';

import { linkInNotes, outcomeMessage } from './applyLinks';
import { compileMentionMatcher, occurrenceReplacement } from './mentionScan';
import { noteAliases, noteLinkTarget, noteQuery, occurrenceQuery } from './mentionTargets';

describe('mentionTargets', () => {
  it('requête de note : titre + alias, sans doublon ni caractère interdit', () => {
    const q = noteQuery('lieux/Château noir.md', { aliases: ['La forteresse', 'château noir', 'a|b', ' Citadelle '], tags: ['x'] });
    expect(q?.keywords).toEqual(['Château noir', 'La forteresse', 'Citadelle']);
    expect(q?.excludePath).toBe('lieux/Château noir.md');
    expect(noteQuery('Idée [1].md')).toBeNull();
    expect(noteQuery('A.md')).toBeNull();
    expect(noteAliases({ Alias: 'un, deux ,, un' }, 'T')).toEqual(['un', 'deux']);
  });

  it('cible [[…]] : le nom, ou le chemin en cas d\'homonyme', () => {
    const all = ['a/Lieu.md', 'b/Lieu.md', 'Autre.md'];
    expect(noteLinkTarget('Autre.md', all)).toBe('Autre');
    expect(noteLinkTarget('a/Lieu.md', all)).toBe('a/Lieu');
  });

  it("requête d'occurrence : mots-clés effectifs + nom lié", () => {
    const q = occurrenceQuery({ id: '1', word: 'Elfe', description: '', createdAt: '', keywords: ['Elfe', 'Elfes'] });
    expect(q).toMatchObject({ name: 'Elfe', keywords: ['Elfe', 'Elfes'], linkedName: 'Elfe' });
    expect(occurrenceQuery({ id: '2', word: 'Orc', description: '', createdAt: '' }).keywords).toEqual(['Orc']);
  });
});

describe('applyLinks', () => {
  const matcher = compileMentionMatcher({ id: '1', name: 'Elfe', keywords: ['Elfe'] });
  const run = (files: Record<string, string>, fail: string[] = []) => {
    const writes: string[] = [];
    const rewriteNote = async (relPath: string, transform: (s: string) => { content: string; count: number } | null) => {
      if (fail.includes(relPath)) throw new Error('refus');
      const r = transform(files[relPath]);
      if (!r || r.content === files[relPath]) return 0;
      files[relPath] = r.content;
      writes.push(relPath);
      return r.count;
    };
    return { writes, rewriteNote };
  };

  it("n'écrit que les notes qui changent ; une note en échec n'arrête pas les autres", async () => {
    const files = { 'a.md': 'Un Elfe.', 'b.md': 'rien', 'c.md': 'Elfe et elfe', 'd.md': 'Elfe' };
    const env = run(files, ['c.md']);
    const out = await linkInNotes({ relPaths: Object.keys(files), matcher, replacementFor: (m) => occurrenceReplacement('Elfe', m.text), rewriteNote: env.rewriteNote });
    expect(out).toEqual({ notes: 2, mentions: 2, failed: ['c.md'] });
    expect(env.writes).toEqual(['a.md', 'd.md']);
    expect(files['a.md']).toBe('Un {{Elfe}}.');
    expect(files['c.md']).toBe('Elfe et elfe');
    expect(outcomeMessage(out)).toBe('2 mentions liées dans 2 notes. 1 note a échoué.');
  });

  it('une seule mention', async () => {
    const files = { 'a.md': 'Elfe puis Elfe' };
    const env = run(files);
    const out = await linkInNotes({ relPaths: ['a.md'], matcher, replacementFor: (m) => occurrenceReplacement('Elfe', m.text), rewriteNote: env.rewriteNote, only: { ordinal: 0, start: 0, text: 'Elfe' } });
    expect(files['a.md']).toBe('{{Elfe}} puis Elfe');
    expect(out.mentions).toBe(1);
  });
});
