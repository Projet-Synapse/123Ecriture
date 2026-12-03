import { describe, expect, it } from 'vitest';

import { buildLinkIndex, degreeOf, extractWikiLinks, mostConnected, neighborhood, notesInFolder, orphanNotes } from './linkIndex';

const notes = [
  { relPath: 'Roman/Aelis.md', name: 'Aelis' },
  { relPath: 'Roman/Tour.md', name: 'Tour' },
  { relPath: 'Roman/Chapitre 1.md', name: 'Chapitre 1' },
  { relPath: 'Lieux/Port.md', name: 'Port' },
  { relPath: 'Idées/Seule.md', name: 'Seule' },
];

function index() {
  return buildLinkIndex(
    notes,
    new Map([
      ['Roman/Chapitre 1.md', ['Aelis', 'Tour', 'Port|le port', 'Inconnue', 'Chapitre 1', 'Aelis#Titre']],
      ['Roman/Aelis.md', ['Tour', 'Chapitre 1.md']],
      ['Lieux/Port.md', ['Tour']],
    ]),
  );
}

describe('extractWikiLinks', () => {
  it('lit la cible sans alias ni ancre', () => {
    expect(extractWikiLinks('a [[Note]] b [[Autre|texte]] c [[Doc#Titre]] [[ ]]')).toEqual(['Note', 'Autre', 'Doc']);
  });
});

describe('buildLinkIndex', () => {
  it('garde le SENS des liens, sans doublon ni lien vers soi', () => {
    const idx = index();
    expect(idx.out.get('Roman/Chapitre 1.md')).toEqual(['Lieux/Port.md', 'Roman/Aelis.md', 'Roman/Tour.md']);
    expect(idx.in.get('Roman/Chapitre 1.md')).toEqual(['Roman/Aelis.md']);
    expect(idx.in.get('Roman/Tour.md')).toEqual(['Lieux/Port.md', 'Roman/Aelis.md', 'Roman/Chapitre 1.md']);
    expect(idx.unresolved).toBe(1);
  });

  it('le degré compte les voisins distincts (A→B et B→A = 1)', () => {
    const idx = index();
    expect(degreeOf(idx, 'Roman/Aelis.md')).toBe(2);
    expect(degreeOf(idx, 'Roman/Chapitre 1.md')).toBe(3);
  });

  it('à homonymes, la note du même dossier gagne (comme dans l’éditeur)', () => {
    const idx = buildLinkIndex(
      [
        { relPath: 'Lieux/Tour.md', name: 'Tour' },
        { relPath: 'Roman/Tour.md', name: 'Tour' },
        { relPath: 'Roman/Aelis.md', name: 'Aelis' },
        { relPath: 'Lieux/Port.md', name: 'Port' },
      ],
      new Map([
        ['Roman/Aelis.md', ['Tour']],
        ['Lieux/Port.md', ['Tour']],
      ]),
    );
    expect(idx.out.get('Roman/Aelis.md')).toEqual(['Roman/Tour.md']);
    expect(idx.out.get('Lieux/Port.md')).toEqual(['Lieux/Tour.md']);
  });

  it('ignore une cible hors des notes données (note cachée)', () => {
    const idx = buildLinkIndex(notes.filter((n) => n.name !== 'Tour'), new Map([['Roman/Aelis.md', ['Tour']]]));
    expect(idx.out.get('Roman/Aelis.md')).toEqual([]);
    expect([...idx.notes.keys()]).not.toContain('Roman/Tour.md');
  });
});

describe('requêtes', () => {
  it('voisins à profondeur 1 puis 2, avec la note intermédiaire', () => {
    const idx = index();
    const one = neighborhood(idx, 'Lieux/Port.md', 1, 10);
    expect(one.hits.map((h) => h.relPath).sort()).toEqual(['Roman/Chapitre 1.md', 'Roman/Tour.md']);
    const two = neighborhood(idx, 'Lieux/Port.md', 2, 10);
    expect(two.hits.find((h) => h.relPath === 'Roman/Aelis.md')).toMatchObject({ depth: 2 });
    expect(two.hits.find((h) => h.relPath === 'Roman/Aelis.md')?.via).toBeTruthy();
    expect(two.total).toBe(3);
  });

  it('borne le nombre de voisins rendus mais garde le total', () => {
    const r = neighborhood(index(), 'Roman/Tour.md', 1, 2);
    expect(r.hits).toHaveLength(2);
    expect(r.total).toBe(3);
  });

  it('classe les notes les plus connectées, par dossier avec sous-dossiers', () => {
    const idx = index();
    const top = mostConnected(idx, '', 3);
    expect(top[0]).toMatchObject({ relPath: 'Roman/Tour.md', degree: 3, in: 3, out: 0 });
    expect(mostConnected(idx, 'Roman', 10).every((r) => r.relPath.startsWith('Roman/'))).toBe(true);
    expect(mostConnected(idx, 'roman/', 10)).toHaveLength(3);
  });

  it('liste les orphelines', () => {
    const idx = index();
    expect(orphanNotes(idx, '')).toEqual(['Idées/Seule.md']);
    expect(orphanNotes(idx, 'Roman')).toEqual([]);
    expect(notesInFolder(idx, 'Roman')).toBe(3);
    expect(notesInFolder(idx, 'Absent')).toBe(0);
  });
});
