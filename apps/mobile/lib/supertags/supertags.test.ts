import { describe, expect, it } from 'vitest';

import { mergeConfigJson, isStructuredConfigFile } from '../sync/configMerge';
import { validateConfigText } from '../sync/configGuard';
import { isHashableRelPath } from '../sync/syncRules';
import { parseFrontmatter, replaceFrontmatterData } from '../properties/frontmatter';
import { dataAfterFieldInput, keysShownBySupertags, supertagGroups } from './noteFields';
import {
  addField,
  addTagToData,
  ancestorChain,
  applySupertagToData,
  coerceFieldValue,
  createSupertag,
  defaultValueOf,
  EMPTY_SUPERTAGS,
  isInCycle,
  normalizeSupertagsFile,
  parseSupertagsText,
  propertyTypeForField,
  removeSupertag,
  resolveFields,
  serializeSupertags,
  supertagsOfNote,
  SUPERTAGS_PATH,
  updateSupertag,
  wouldCreateCycle,
  type Supertag,
  type SupertagsFile,
} from './supertags';
import { mergeSupertagsWithoutBase } from './supertagsMerge';
import { createSupertagsStore } from './supertagsStore';
import { filterRows, sortRows, supertagRows } from './supertagTable';

const T = '2026-12-11T00:00:00.000Z';

function sample(): SupertagsFile {
  return normalizeSupertagsFile({
    version: 1,
    supertags: [
      {
        id: 'p',
        name: 'personnage',
        fields: [
          { id: 'age', name: 'Âge', type: 'number' },
          { id: 'esp', name: 'Espèce', type: 'choice', options: ['Humain', 'Elfe'], default: 'Humain' },
          { id: 'fac', name: 'Faction', type: 'link' },
        ],
      },
      { id: 'm', name: 'Mage', extends: 'p', fields: [{ id: 'eco', name: 'École', type: 'text' }, { id: 'esp2', name: 'espèce', type: 'choice', options: ['Elfe'] }] },
      { id: 'a', name: 'archimage', extends: 'm', fields: [{ id: 'f', name: 'Titre', type: 'formula', formula: 'majuscules(titre())' }] },
    ],
  });
}

describe('supertags — lecture tolérante', () => {
  it('fichier absent, vide ou illisible : liste vide, jamais d’exception', () => {
    expect(parseSupertagsText(null).file.supertags).toEqual([]);
    expect(parseSupertagsText('').file.supertags).toEqual([]);
    expect(parseSupertagsText('{oups').ok).toBe(false);
  });
  it('entrées invalides ignorées, parent inconnu oublié, type inconnu → texte', () => {
    const f = normalizeSupertagsFile({ supertags: [{ id: 'x', name: '#Lieu', extends: 'disparu', fields: [{ id: 'a', name: 'A', type: 'bizarre' }, { name: 'sans id' }] }, { name: 'sans id' }, 42] });
    expect(f.supertags).toHaveLength(1);
    expect(f.supertags[0].name).toBe('Lieu');
    expect(f.supertags[0].extends).toBeUndefined();
    expect(f.supertags[0].fields).toEqual([{ id: 'a', name: 'A', type: 'text' }]);
  });
  it('aller-retour texte stable', () => {
    const text = serializeSupertags(sample());
    expect(serializeSupertags(parseSupertagsText(text).file)).toBe(text);
  });
});

describe('supertags — héritage', () => {
  it('résout les champs hérités, la redéfinition remplace à sa place', () => {
    const f = sample();
    const names = resolveFields(f.supertags, 'a').map((x) => `${x.name}:${x.fromId}`);
    expect(names).toEqual(['Âge:p', 'espèce:m', 'Faction:p', 'École:m', 'Titre:a']);
    expect(resolveFields(f.supertags, 'p')).toHaveLength(3);
  });
  it('détecte et refuse les cycles', () => {
    const f = sample();
    expect(wouldCreateCycle(f.supertags, 'p', 'a')).toBe(true);
    expect(wouldCreateCycle(f.supertags, 'p', 'p')).toBe(true);
    expect(wouldCreateCycle(f.supertags, 'a', 'p')).toBe(false);
    expect(() => updateSupertag(f, 'p', { extends: 'a' }, T)).toThrow(/boucle/);
  });
  it('un cycle déjà présent (fusion de synchro) ne boucle jamais', () => {
    const f = normalizeSupertagsFile({ supertags: [
      { id: 'x', name: 'x', extends: 'y', fields: [{ id: '1', name: 'A', type: 'text' }] },
      { id: 'y', name: 'y', extends: 'x', fields: [{ id: '2', name: 'B', type: 'text' }] },
      { id: 'z', name: 'z', fields: [] },
    ] });
    expect(ancestorChain(f.supertags, 'x').map((t) => t.id)).toEqual(['x', 'y']);
    expect(resolveFields(f.supertags, 'x').map((t) => t.name).sort()).toEqual(['A', 'B']);
    expect(isInCycle(f.supertags, 'x')).toBe(true);
    expect(isInCycle(f.supertags, 'z')).toBe(false);
  });
  it('supprimer un parent rattache ses enfants au grand-parent, sans toucher aux notes', () => {
    const f = removeSupertag(sample(), 'm', T);
    expect(f.supertags.find((t) => t.id === 'a')?.extends).toBe('p');
  });
  it('création : nom unique sans casse, nom de tag valide', () => {
    expect(() => createSupertag(sample(), 'PERSONNAGE', 'n', T)).toThrow(/déjà/);
    expect(() => createSupertag(sample(), 'deux mots', 'n', T)).toThrow(/invalide/);
    expect(createSupertag(EMPTY_SUPERTAGS, '#lieu', 'n', T).supertags[0].name).toBe('lieu');
    expect(() => addField(sample(), 'p', { name: 'âge', type: 'text' }, 'z', T)).toThrow(/déjà/);
  });
});

describe('supertags — détection dans une note', () => {
  const f = sample();
  it('par la propriété tags du frontmatter (liste ou texte, avec ou sans #, sans casse)', () => {
    expect(supertagsOfNote(f.supertags, '---\ntags:\n  - Personnage\n---\nTexte').map((t) => t.id)).toEqual(['p']);
    expect(supertagsOfNote(f.supertags, '---\ntags: "#mage autre"\n---\n').map((t) => t.id)).toEqual(['m']);
  });
  it('par un #tag dans le texte', () => {
    expect(supertagsOfNote(f.supertags, 'Voici Merlin #Archimage.').map((t) => t.id)).toEqual(['a']);
    expect(supertagsOfNote(f.supertags, 'Pas de tag ici, ni #lieu').map((t) => t.id)).toEqual([]);
  });
});

describe('supertags — types de champs', () => {
  it('éditeur choisi selon le type', () => {
    expect(propertyTypeForField('number')).toBe('text');
    expect(coerceFieldValue('number', '  ')).toBe('');
    expect(coerceFieldValue('number', '12')).toBe(12);
    expect(propertyTypeForField('choice')).toBe('options');
    expect(propertyTypeForField('checkbox')).toBe('checkbox');
    expect(propertyTypeForField('date')).toBe('date');
    expect(propertyTypeForField('list')).toBe('list');
    expect(propertyTypeForField('link')).toBe('text');
  });
  it('lien entouré de [[ ]], nombre converti, valeurs par défaut typées', () => {
    expect(coerceFieldValue('link', 'Ordre du Lys')).toBe('[[Ordre du Lys]]');
    expect(coerceFieldValue('link', '[[A]]')).toBe('[[A]]');
    expect(coerceFieldValue('number', '3,5')).toBe(3.5);
    expect(defaultValueOf({ id: '1', name: 'n', type: 'number', default: '12' })).toBe(12);
    expect(defaultValueOf({ id: '1', name: 'c', type: 'checkbox', default: 'oui' })).toBe(true);
    expect(defaultValueOf({ id: '1', name: 'l', type: 'list', default: 'a, b' })).toEqual(['a', 'b']);
    expect(defaultValueOf({ id: '1', name: 't', type: 'text' })).toBeUndefined();
  });
});

describe('supertags — écritures dans la note', () => {
  const f = sample();
  const content = '---\ntags: [mage]\nModifié: 10 décembre 2026\n---\nCorps';
  const data = parseFrontmatter(content).data;
  const matched = supertagsOfNote(f.supertags, content);

  it('aucune écriture tant que rien n’est rempli', () => {
    const groups = supertagGroups(f.supertags, matched, data);
    const age = groups[0].lines.find((l) => l.field.name === 'Âge')!;
    expect(age.key).toBeNull();
    expect(dataAfterFieldInput(data, age, '')).toBeNull();
    expect(dataAfterFieldInput(data, age, [])).toBeNull();
    expect(dataAfterFieldInput(data, age, undefined)).toBeNull();
    expect(keysShownBySupertags(groups).size).toBe(0);
  });
  it('une saisie écrit la seule clé du champ, avant _formules', () => {
    const withF = { ...data, _formules: { X: 'mots()' } };
    const groups = supertagGroups(f.supertags, matched, withF);
    const age = groups[0].lines.find((l) => l.field.name === 'Âge')!;
    const next = dataAfterFieldInput(withF, age, 42)!;
    expect(Object.keys(next)).toEqual(['tags', 'Modifié', 'Âge', '_formules']);
    expect(next['Âge']).toBe(42);
    const again = supertagGroups(f.supertags, matched, next)[0].lines.find((l) => l.field.name === 'Âge')!;
    expect(dataAfterFieldInput(next, again, 42)).toBeNull();
  });
  it('la valeur écrite à la main dans Obsidian (autre casse) est reconnue', () => {
    const g = supertagGroups(f.supertags, matched, { ...data, 'école': 'Feu' });
    expect(g[0].lines.find((l) => l.field.name === 'École')?.value).toBe('Feu');
  });
  it('ajout explicite : tag + défauts + formules, sans écraser l’existant, Modifié intact', () => {
    const ctx = { title: 'merlin', path: 'merlin.md', body: '', nowMs: 0, createdAtMs: 0, modifiedAtMs: 0 };
    const next = applySupertagToData({ 'Modifié': 'hier', 'Espèce': 'Elfe', tags: 'héros' }, f.supertags, 'a', ctx);
    expect(next.tags).toEqual(['héros', 'archimage']);
    expect(next['Espèce']).toBe('Elfe');
    expect(next['Modifié']).toBe('hier');
    expect(next.Titre).toBe('MERLIN');
    expect(next._formules).toEqual({ Titre: 'majuscules(titre())' });
    expect(Object.keys(next).filter((k) => /modifi/i.test(k))).toEqual(['Modifié']);
    // Le texte produit reste du YAML simple.
    const text = replaceFrontmatterData('Corps', next);
    expect(parseFrontmatter(text).data.Titre).toBe('MERLIN');
  });
  it('addTagToData ne duplique pas un tag déjà présent', () => {
    expect(addTagToData({ tags: ['Mage'] }, 'mage')).toEqual({ tags: ['Mage'] });
    expect(addTagToData({}, '#lieu')).toEqual({ tags: ['lieu'] });
  });
});

describe('supertags — synchronisation', () => {
  const base = serializeSupertags(sample());
  const edit = (fn: (s: Supertag[]) => Supertag[]) => serializeSupertags({ version: 1, supertags: fn(sample().supertags) });

  it('fichier synchronisé, fusion structurée, garde de validité', () => {
    expect(isHashableRelPath(SUPERTAGS_PATH)).toBe(true);
    expect(isStructuredConfigFile(SUPERTAGS_PATH)).toBe(true);
    expect(validateConfigText(SUPERTAGS_PATH, base).ok).toBe(true);
    expect(validateConfigText(SUPERTAGS_PATH, '[]').ok).toBe(false);
    expect(validateConfigText(SUPERTAGS_PATH, '{"supertags":[{"name":"x"}]}').ok).toBe(false);
  });
  it('avec base : fusion par supertag (deux appareils, deux supertags différents)', () => {
    const local = edit((s) => s.map((t) => (t.id === 'p' ? { ...t, color: '#3b82f6' } : t)));
    const remote = edit((s) => s.map((t) => (t.id === 'm' ? { ...t, icon: '🧙' } : t)));
    const r = mergeConfigJson(base, local, remote, 'remote', SUPERTAGS_PATH);
    expect(r.kind).toBe('merged');
    const merged = parseSupertagsText(r.kind === 'merged' ? r.text : '').file.supertags;
    expect(merged.find((t) => t.id === 'p')?.color).toBe('#3b82f6');
    expect(merged.find((t) => t.id === 'm')?.icon).toBe('🧙');
  });
  it('avec base : un champ ajouté de chaque côté au même supertag → les deux gardés', () => {
    const local = edit((s) => s.map((t) => (t.id === 'p' ? { ...t, fields: [...t.fields, { id: 'l1', name: 'L', type: 'text' as const }] } : t)));
    const remote = edit((s) => s.map((t) => (t.id === 'p' ? { ...t, fields: [...t.fields, { id: 'r1', name: 'R', type: 'text' as const }] } : t)));
    const r = mergeConfigJson(base, local, remote, 'remote', SUPERTAGS_PATH);
    const p = parseSupertagsText(r.kind === 'merged' ? r.text : '').file.supertags.find((t) => t.id === 'p')!;
    expect(p.fields.map((x) => x.id)).toEqual(['age', 'esp', 'fac', 'l1', 'r1']);
  });
  it('sans base : union par supertag, le plus récent gagne sur un même supertag', () => {
    const local = serializeSupertags({ version: 1, supertags: [{ id: 'p', name: 'personnage', fields: [], color: 'red', updatedAt: '2026-12-11T10:00:00Z' }, { id: 'l', name: 'lieu', fields: [] }] });
    const remote = serializeSupertags({ version: 1, supertags: [{ id: 'p', name: 'personnage', fields: [], color: 'blue', updatedAt: '2026-12-11T09:00:00Z' }, { id: 'o', name: 'objet', fields: [] }] });
    const r = mergeConfigJson(null, local, remote, 'remote', SUPERTAGS_PATH);
    expect(r.kind).toBe('merged');
    const tags = parseSupertagsText(r.kind === 'merged' ? r.text : '').file.supertags;
    expect(tags.map((t) => t.id)).toEqual(['p', 'o', 'l']);
    expect(tags[0].color).toBe('red');
    expect(mergeSupertagsWithoutBase('{oups', remote, 'local')).toBeNull();
  });
});

describe('supertags — stockage', () => {
  const memIo = (initial: Record<string, string> = {}) => {
    const files = { ...initial };
    let writes = 0;
    return {
      files,
      writes: () => writes,
      io: {
        readText: async (p: string) => {
          if (!(p in files)) throw new Error('absent');
          return files[p];
        },
        writeText: async (p: string, c: string) => {
          writes += 1;
          files[p] = c;
        },
      },
    };
  };
  it('charger un coffre sans fichier n’écrit rien', async () => {
    const m = memIo();
    const store = createSupertagsStore(m.io);
    await store.load('v1');
    expect(store.getSnapshot().loaded).toBe(true);
    expect(m.writes()).toBe(0);
  });
  it('modification : relit le disque, écrit une fois, rien si identique', async () => {
    const m = memIo({ [SUPERTAGS_PATH]: serializeSupertags(sample()) });
    const store = createSupertagsStore(m.io);
    await store.load('v1');
    // Une synchro modifie le fichier entre-temps : la modification part de là.
    m.files[SUPERTAGS_PATH] = serializeSupertags(createSupertag(sample(), 'lieu', 'l', T));
    await store.update((f) => updateSupertag(f, 'p', { color: '#000' }, T));
    const after = parseSupertagsText(m.files[SUPERTAGS_PATH]).file.supertags;
    expect(after.map((t) => t.id)).toContain('l');
    expect(m.writes()).toBe(1);
    await store.update((f) => f);
    expect(m.writes()).toBe(1);
  });
  it('erreur de modèle : rien n’est écrit', async () => {
    const m = memIo({ [SUPERTAGS_PATH]: serializeSupertags(sample()) });
    const store = createSupertagsStore(m.io);
    await store.load('v1');
    await expect(store.update((f) => updateSupertag(f, 'p', { extends: 'a' }, T))).rejects.toThrow(/boucle/);
    expect(m.writes()).toBe(0);
  });
  it('JSON cassé : copie .corrupt avant la première écriture', async () => {
    const m = memIo({ [SUPERTAGS_PATH]: '{cassé' });
    const store = createSupertagsStore(m.io);
    await store.load('v1');
    expect(m.writes()).toBe(0);
    await store.update((f) => createSupertag(f, 'lieu', 'l', T));
    expect(Object.keys(m.files).some((k) => k.startsWith(`${SUPERTAGS_PATH}.corrupt-`))).toBe(true);
  });
});

describe('supertags — tableau', () => {
  const f = sample();
  const entries: [string, { tags: string[]; data: Record<string, unknown> }][] = [
    ['Persos/Merlin.md', { tags: ['archimage'], data: { 'Âge': 900, tags: ['archimage'] } }],
    ['Persos/Arthur.md', { tags: ['personnage'], data: { 'Âge': 30, 'Espèce': 'Humain' } }],
    ['Lieux/Avalon.md', { tags: ['lieu'], data: {} }],
    ['Persos/Viviane.md', { tags: ['mage'], data: { 'École': 'Eau' } }],
  ];
  it('notes du supertag et de ses descendants, une colonne par champ', () => {
    const { fields, rows } = supertagRows(f.supertags, 'p', entries);
    expect(fields.map((x) => x.name)).toEqual(['Âge', 'Espèce', 'Faction']);
    expect(rows.map((r) => r.title)).toEqual(['Arthur', 'Merlin', 'Viviane']);
    expect(rows.find((r) => r.title === 'Merlin')?.via).toBe('archimage');
  });
  it('tri numérique, vides à la fin, filtre sans accents', () => {
    const { rows } = supertagRows(f.supertags, 'p', entries);
    expect(sortRows(rows, 'age', 'desc').map((r) => r.title)).toEqual(['Merlin', 'Arthur', 'Viviane']);
    expect(sortRows(rows, 'age', 'asc').map((r) => r.title)).toEqual(['Arthur', 'Merlin', 'Viviane']);
    expect(filterRows(rows, 'humain').map((r) => r.title)).toEqual(['Arthur']);
    expect(filterRows(rows, 'ARCHIMAGE').map((r) => r.title)).toEqual(['Merlin']);
  });
});
