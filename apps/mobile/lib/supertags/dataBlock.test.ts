import { describe, expect, test } from 'vitest';

import { extractNoteFacets } from '../graph/graphFacets';
import { applyFieldDataChange, dataBlockOf, mergeFieldData, migrateFieldsToBlock, replaceDataBlock } from './dataBlock';
import { supertagsOfNote } from './supertags';

const F = '```';

describe('bloc fiche', () => {
  test('lecture en tête du corps, après le frontmatter', () => {
    const note = '---\ncreated: 2026-01-01\n---\n\n' + F + '123-fiche\nsupertags: [personnage]\nÂge: 900\n' + F + '\n\nTexte';
    const b = dataBlockOf(note);
    expect(b.data).toEqual({ Âge: 900 });
    expect(b.tags).toEqual(['personnage']);
    expect(b.rest).toBe('Texte');
  });
  test('un bloc plus bas dans le texte est ignoré', () => {
    expect(dataBlockOf('Intro\n\n' + F + '123-fiche\na: 1\n' + F + '\n').raw).toBe('');
  });
  test('YAML cassé : pas d’exception, données vides', () => {
    expect(dataBlockOf(F + '123-fiche\na: [\n' + F + '\nX').data).toEqual({});
  });
  test('écriture : crée, remplace, supprime sans toucher au reste', () => {
    const note = '---\ncreated: x\n---\n\nTexte\n';
    const a = replaceDataBlock(note, { Âge: 900 }, ['personnage']);
    expect(a).toBe('---\ncreated: x\n---\n\n' + F + '123-fiche\nsupertags: [personnage]\nÂge: 900\n' + F + '\n\nTexte\n');
    const b = replaceDataBlock(a, { Âge: 901 }, ['personnage']);
    expect(dataBlockOf(b).data).toEqual({ Âge: 901 });
    expect(replaceDataBlock(b, {}, [])).toBe(note);
  });
  test('bloc prioritaire sur le frontmatter (sans casse)', () => {
    expect(mergeFieldData({ age: 1, autre: 2 }, { Age: 3 })).toEqual({ autre: 2, Age: 3 });
  });
  test('saisie : la valeur va dans le bloc et quitte le frontmatter', () => {
    const note = '---\ncreated: x\ntags: [personnage]\nÂge: 1\n---\n\nTexte';
    const before = { created: 'x', tags: ['personnage'], Âge: 1 };
    const out = applyFieldDataChange(note, before, { ...before, Âge: 2, _formules: { a: 1 } });
    expect(out).toContain('tags:');
    expect(out).not.toMatch(/^Âge: 1/m);
    expect(dataBlockOf(out).data).toEqual({ Âge: 2 });
    expect(out.indexOf('_formules')).toBeLessThan(out.indexOf(F));
  });
  test('ajout d’un supertag : dans le bloc, pas dans tags', () => {
    const out = applyFieldDataChange('Texte', {}, { tags: ['lieu'], Région: 'Nord' });
    expect(dataBlockOf(out).tags).toEqual(['lieu']);
    expect(out.startsWith('---')).toBe(false);
  });
  test('migration : champs déplacés, clés techniques intactes', () => {
    const note = '---\ncreated: x\ntags: [personnage]\nÂge: 900\naliases: [A]\n---\n\nTexte';
    const res = migrateFieldsToBlock(note, new Set(['âge', 'aliases', 'tags']));
    expect(res?.moved).toEqual(['Âge']);
    expect(res?.content).toContain('aliases:');
    expect(dataBlockOf(res!.content).data).toEqual({ Âge: 900 });
    expect(migrateFieldsToBlock(res!.content, new Set(['âge']))).toBeNull();
  });
  test('index et supertags lisent le bloc', () => {
    const note = F + '123-fiche\nsupertags: [mage]\nÉcole: Feu\n' + F + '\nTexte #autre';
    const f = extractNoteFacets(note);
    expect(f.tags.sort()).toEqual(['autre', 'mage']);
    expect(f.data).toEqual({ École: 'Feu' });
    const st = [{ id: 'a', name: 'mage', fields: [] }];
    expect(supertagsOfNote(st as never, note).map((t) => t.id)).toEqual(['a']);
  });
});
