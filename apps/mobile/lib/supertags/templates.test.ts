import { describe, expect, test } from 'vitest';

import { applyFieldDataChange, applySupertagWithTemplate, dataBlockOf, replaceDataBlock } from './dataBlock';
import { normalizeSupertagsFile } from './supertags';
import { applyTemplateToBody, patchTemplate, templatesForTag } from './templates';

const F = '```';
const tpl = { id: 'tpl-1', version: 2, body: '## Apparence\n\n## Histoire\n' };

describe('gabarits', () => {
  test('normalisés depuis supertags.json, hérités', () => {
    const file = normalizeSupertagsFile({ supertags: [
      { id: 'p', name: 'personnage', fields: [], templates: [{ id: 'tpl-1', name: 'Complet', body: '## A', version: 2 }, { id: 'x' }, { nope: 1 }] },
      { id: 'm', name: 'mage', extends: 'p', fields: [], templates: [{ id: 'tpl-2', name: 'Mage', body: '## Sorts' }] },
    ] });
    expect(file.supertags[0].templates?.map((t) => t.id)).toEqual(['tpl-1', 'x']);
    expect(templatesForTag(file.supertags, 'm').map((t) => t.template.id)).toEqual(['tpl-2', 'tpl-1', 'x']);
  });
  test('version augmentée quand le squelette change', () => {
    const list = [{ id: 'a', name: 'A', body: 'x', version: 1 }];
    expect(patchTemplate(list, 'a', { name: 'B' })[0].version).toBe(1);
    expect(patchTemplate(list, 'a', { body: 'y' })[0].version).toBe(2);
  });
  test('corps vide : squelette complet ; sinon sections manquantes ajoutées, rien effacé', () => {
    expect(applyTemplateToBody('', tpl.body)).toBe('## Apparence\n\n## Histoire\n');
    const out = applyTemplateToBody('Intro.\n\n## Histoire\nNée en 1200.\n', tpl.body);
    expect(out).toContain('Intro.');
    expect(out).toContain('Née en 1200.');
    expect(out.match(/## Histoire/g)?.length).toBe(1);
    expect(out.trimEnd().endsWith('## Apparence')).toBe(true);
  });
  test('ajout avec gabarit : lien dans la fiche, valeurs, squelette', () => {
    const out = applySupertagWithTemplate('---\ncreated: x\n---\n\nTexte', {}, { tags: ['personnage'], Âge: 1 }, tpl);
    const b = dataBlockOf(out);
    expect(b.templates).toEqual([{ id: 'tpl-1', version: 2 }]);
    expect(b.tags).toEqual(['personnage']);
    expect(b.data).toEqual({ Âge: 1 });
    expect(out).toContain('Texte');
    expect(out).toContain('## Apparence');
  });
  test('note vide : ligne vide entre fiche et squelette', () => {
    expect(applySupertagWithTemplate('', {}, { tags: ['p'] }, tpl)).toContain(F + '\n\n## Apparence');
  });
  test('le lien au gabarit survit aux saisies', () => {
    const note = applySupertagWithTemplate('', {}, { tags: ['p'] }, tpl);
    const after = applyFieldDataChange(note, {}, { Âge: 5 });
    expect(dataBlockOf(after).templates).toEqual([{ id: 'tpl-1', version: 2 }]);
    expect(dataBlockOf(replaceDataBlock(after, { Âge: 6 }, ['p'])).templates).toHaveLength(1);
  });
  test('ajouter un supertag ne perd pas les valeurs déjà dans la fiche (régression)', () => {
    const note = F + '123-fiche\nsupertags: [a]\nÂge: 900\n' + F + '\n\nTexte';
    const fieldData = { Âge: 900 };
    const out = applySupertagWithTemplate(note, fieldData, { ...fieldData, tags: ['b'], Région: 'Nord' }, null);
    expect(dataBlockOf(out).data).toEqual({ Âge: 900, Région: 'Nord' });
    expect(dataBlockOf(out).tags).toEqual(['a', 'b']);
  });
});
