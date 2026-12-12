import { describe, expect, it } from 'vitest';

import { decodeWordSet, hasAllHashes, termHashes } from '../mentions/wordIndex';
import { extractMarkdownLinks, parseNote } from './noteLinks';

describe('parseNote — liens', () => {
  it('[[x]], [[x|alias]], [[x#titre]] et embeds ![[...]]', () => {
    const p = parseNote('Voir [[Alpha]], [[Beta|le B]], [[Gamma#Partie 2]] et ![[Delta]] ![[photo.png]]');
    expect(p.links.map((l) => l.target)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta', 'photo.png']);
    expect(p.links.every((l) => l.type === 'texte')).toBe(true);
    // Pièces jointes : seulement les fichiers (un embed de note reste un lien).
    expect(p.embeds).toEqual(['photo.png']);
  });

  it('liens Markdown internes, pas les adresses externes ni les ancres', () => {
    const p = parseNote('[a](Dossier/Note%20A.md) [b](<Mon fichier.md>) [c](https://x.org/y.md) [d](#titre) [e](mailto:a@b.c) [f](./Autre.md#sec) ![img](image.png)');
    expect(p.links.map((l) => l.target)).toEqual(['Dossier/Note A.md', 'Mon fichier.md', 'Autre.md']);
    expect(p.embeds).toEqual(['image.png']);
  });

  it('liens de propriété typés, tags du frontmatter et du texte, propriétés', () => {
    const p = parseNote('---\nparent: "[[Mère]]"\ntags: [roman, perso]\nstatut: fini\n---\nCorps #idée [[Fille]]');
    expect(p.links).toEqual([
      { target: 'Mère', type: 'parent' },
      { target: 'Fille', type: 'texte' },
    ]);
    expect(p.tags.sort()).toEqual(['idée', 'perso', 'roman']);
    expect(p.props.statut).toEqual(['fini']);
    expect(p.data.statut).toBe('fini');
  });

  it('fichier non Markdown : rien', () => {
    expect(parseNote('[[x]]', false).links).toEqual([]);
  });

  it('extractMarkdownLinks ignore les liens échappés', () => {
    expect(extractMarkdownLinks('\\[x](a.md) [y](b.md)')).toEqual(['b.md']);
  });
});

describe('parseNote — mots (pré-filtre des mentions)', () => {
  it("retient l'ensemble des mots, jamais le texte", () => {
    const p = parseNote('Une Enchanteresse très élégante. {{Orc}} et [[Alpha]]');
    expect(p.words).not.toContain('Enchanteresse');
    const set = decodeWordSet(p.words);
    for (const term of ['enchanteresse', 'ÉLÉGANTE', 'orc', 'alpha']) expect(hasAllHashes(set, termHashes(term))).toBe(true);
    expect(hasAllHashes(set, termHashes('enchanteresses'))).toBe(false);
    expect(parseNote('', true).words).toBe('');
    expect(parseNote('x', false).words).toBe('');
  });
});
