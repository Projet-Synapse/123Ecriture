import { describe, expect, it } from 'vitest';

import { compileOccurrenceMatcher, excludedLineFlags, findOccurrenceAt, findOccurrencesInLine } from './occurrenceMatcher';
import type { OccurrenceRecord } from './occurrenceModel';

const rec = (id: string, word: string, keywords?: string[]): OccurrenceRecord => ({ id, word, description: '', createdAt: '', keywords });
const words = (line: string, records: OccurrenceRecord[]) =>
  findOccurrencesInLine(compileOccurrenceMatcher(records), line).map((m) => line.slice(m.from, m.to));

describe('occurrences — correspondance', () => {
  const dame = rec('1', 'Enchanteresse', ['Enchanteresse', 'la Dame du Lac']);

  it('ignore les majuscules', () => {
    expect(words('Voici ENCHANTERESSE et enchanteresse.', [dame])).toEqual(['ENCHANTERESSE', 'enchanteresse']);
    expect(words('Élise parle', [rec('2', 'élise')])).toEqual(['Élise']);
  });
  it('exige les accents exacts', () => {
    expect(words('Enchantéresse', [dame])).toEqual([]);
    expect(words('Elise parle', [rec('2', 'Élise')])).toEqual([]);
  });
  it('exige le pluriel exact', () => {
    expect(words('Les Enchanteresses chantent', [dame])).toEqual([]);
    expect(words('Les Enchanteresses chantent', [rec('3', 'X', ['Enchanteresses'])])).toEqual(['Enchanteresses']);
  });
  it('respecte les frontières de mots (apostrophe sépare, trait d’union lie)', () => {
    expect(words("l'Enchanteresse et l’Enchanteresse", [dame])).toEqual(['Enchanteresse', 'Enchanteresse']);
    expect(words('Pierre-Jean et Jean-Pierre, puis Jean.', [rec('4', 'Jean')])).toEqual(['Jean']);
    expect(words('Désenchanteresse', [dame])).toEqual([]);
    expect(words('Enchanteresse2', [dame])).toEqual([]);
    expect(words('(Enchanteresse)', [dame])).toEqual(['Enchanteresse']);
  });
  it('gère les expressions de plusieurs mots et les mots-clés à trait d’union', () => {
    expect(words('Je vis la Dame du Lac hier', [dame])).toEqual(['la Dame du Lac']);
    expect(words('Pierre-Jean arrive', [rec('5', 'PJ', ['Pierre-Jean'])])).toEqual(['Pierre-Jean']);
  });
  it('chevauchement : le plus long gagne', () => {
    const records = [rec('a', 'Dame'), rec('b', 'Dame du Lac'), rec('c', 'Lac')];
    expect(words('la Dame du Lac', records)).toEqual(['Dame du Lac']);
    // Début plus à gauche mais plus court : le plus long l'emporte quand même.
    const r2 = [rec('a', 'Roi Arthur'), rec('b', 'Arthur Pendragon de Bretagne')];
    expect(words('le Roi Arthur Pendragon de Bretagne', r2)).toEqual(['Arthur Pendragon de Bretagne']);
    // Le plus long échoue sur la frontière → le plus court au même début.
    expect(words('la Dame du Lacustre', records)).toEqual(['Dame']);
  });
  it('accepte un texte en NFD', () => {
    expect(words('E\u0301lise', [rec('2', 'Élise')])).toEqual(['E\u0301lise']);
  });
  it('caractères spéciaux échappés', () => {
    expect(words('C++ et C#', [rec('6', 'C++')])).toEqual(['C++']);
  });
  it('dictionnaire vide ou ancienne entrée sans mots-clés', () => {
    expect(compileOccurrenceMatcher([]).isEmpty).toBe(true);
    expect(words('Merlin rit', [rec('7', 'Merlin')])).toEqual(['Merlin']);
    expect(words('Merlin rit', [rec('7', 'Merlin', [])])).toEqual([]);
  });
});

describe('occurrences — zones exclues', () => {
  const m = [rec('1', 'Merlin')];
  it('code en ligne, URL, destinations de liens, HTML, embeds', () => {
    expect(words('`Merlin` Merlin', m)).toEqual(['Merlin']);
    expect(words('https://exemple.fr/Merlin et www.Merlin.fr', m)).toEqual([]);
    expect(words('[voir](notes/Merlin.md)', m)).toEqual([]);
    expect(words('[Merlin](x.md)', m)).toEqual(['Merlin']);
    expect(words('<span title="Merlin">', m)).toEqual([]);
    expect(words('![[Merlin.png]]', m)).toEqual([]);
  });
  it('liens internes : texte affiché seulement', () => {
    expect(words('[[Merlin]]', m)).toEqual(['Merlin']);
    expect(words('[[Merlin|le mage]]', m)).toEqual([]);
    expect(words('[[Personnages/Mage|Merlin]]', m)).toEqual(['Merlin']);
  });
  it('frontmatter et blocs de code', () => {
    const lines = ['---', 'nom: Merlin', '---', 'Merlin', '```', 'Merlin', '```', 'Merlin', '~~~~', '```', 'Merlin', '~~~~'];
    const flags = excludedLineFlags((i) => lines[i], lines.length);
    expect(flags).toEqual([true, true, true, false, true, true, true, false, true, true, true, true]);
    const matcher = compileOccurrenceMatcher(m);
    const at = (line: number) => findOccurrenceAt(matcher, (i) => lines[i], lines.length, line, 2);
    expect(at(1)).toBeNull();
    expect(at(3)?.entryId).toBe('1');
    expect(at(5)).toBeNull();
    expect(at(7)?.entryId).toBe('1');
  });
  it('curseur dans le mot ou juste après', () => {
    const matcher = compileOccurrenceMatcher(m);
    const line = 'Le grand Merlin rit';
    const at = (col: number) => findOccurrenceAt(matcher, () => line, 1, 0, col);
    expect(at(9)?.from).toBe(9);
    expect(at(15)?.to).toBe(15);
    expect(at(16)).toBeNull();
    expect(at(3)).toBeNull();
  });
  it('reste rapide sur une longue ligne et un grand dictionnaire', () => {
    const records = Array.from({ length: 400 }, (_, i) => rec(String(i), `Personnage${i}`, [`Personnage${i}`, `le héros numéro ${i}`]));
    const matcher = compileOccurrenceMatcher(records);
    const line = 'Il était une fois Personnage42 et le héros numéro 7. '.repeat(200);
    const start = Date.now();
    const found = findOccurrencesInLine(matcher, line);
    expect(found.length).toBe(400);
    expect(Date.now() - start).toBeLessThan(1500);
  });
});
