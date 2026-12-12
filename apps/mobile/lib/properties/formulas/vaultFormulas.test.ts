import { describe, expect, it } from 'vitest';

import { mergeConfigJson } from '../../sync/configMerge';
import { createPropertiesBridge } from '../propertiesBridgeCore';
import {
  applyAutoVaultFormulas,
  applyAutoVaultFormulasToContent,
  computeNoteFormula,
  normalizePropertyFormula,
  replaceFrontmatterKeySurgical,
  runVaultFormulaJob,
  sameValue,
  vaultFormulasByName,
  writeFrontmatterKey,
} from './vaultFormulas';

const ctx = (title = 'Note') => ({ title, path: title + '.md', body: '', nowMs: 0, createdAtMs: 0, modifiedAtMs: 0 });

describe('normalizePropertyFormula', () => {
  it('rogne, force auto en booléen, vide → aucune', () => {
    expect(normalizePropertyFormula({ formule: '  titre() ', auto: 'oui' })).toEqual({ formule: 'titre()', auto: false });
    expect(normalizePropertyFormula({ formule: 'x', auto: true }, 'T')).toEqual({ formule: 'x', auto: true, updatedAt: 'T' });
    expect(normalizePropertyFormula({ formule: '   ' })).toBeUndefined();
    expect(normalizePropertyFormula(null)).toBeUndefined();
    expect(() => normalizePropertyFormula('titre()')).toThrow();
  });
  it('ignore les définitions sans formule ou mal formées (ancien format)', () => {
    const map = vaultFormulasByName([
      { name: 'A' },
      { name: 'B', formula: { formule: 'titre()' } },
      { name: 'C', formula: 'cassé' },
    ]);
    expect([...map.keys()]).toEqual(['B']);
  });
});

describe('sameValue', () => {
  it('une date YAML et le même jour en texte sont égaux', () => {
    expect(sameValue(new Date('2026-12-10T00:00:00Z'), '2026-12-10')).toBe(true);
    expect(sameValue('2026-12-10', new Date('2026-12-11T00:00:00Z'))).toBe(false);
    expect(sameValue(['a'], ['a'])).toBe(true);
    expect(sameValue(1, '1')).toBe(false);
  });
});

describe('écriture chirurgicale', () => {
  it('ne remplace que la clé, garde commentaires, guillemets, ordre, CRLF et corps', () => {
    const src = '\uFEFF---\r\n# commentaire\r\ntitle: "Mon titre"\r\nStatut: ancien\r\ntags:\r\n  - a\r\n  - b\r\n\r\nautre: 1\r\n---\r\n\r\nCorps  intact\r\n';
    const out = replaceFrontmatterKeySurgical(src, 'Statut', 'nouveau');
    expect(out).toBe(src.replace('Statut: ancien', 'Statut: nouveau'));
  });
  it('remplace une liste multi-lignes (y compris tirets en colonne 0)', () => {
    const src = '---\ntags:\n- a\n- b\nx: 1\n---\nCorps';
    expect(replaceFrontmatterKeySurgical(src, 'tags', ['c'])).toBe('---\ntags:\n  - c\nx: 1\n---\nCorps');
  });
  it('clé avec espaces/emoji et clé entre guillemets', () => {
    const src = "---\n✏️ Modifié: hier\n'a: b': 1\n---\n";
    expect(replaceFrontmatterKeySurgical(src, '✏️ Modifié', "aujourd'hui")).toBe("---\n✏️ Modifié: aujourd'hui\n'a: b': 1\n---\n");
    expect(replaceFrontmatterKeySurgical(src, 'a: b', 2)).toBe("---\n✏️ Modifié: hier\n'a: b': 2\n---\n");
  });
  it('YAML exotique : repli vérifié sur la réécriture du bloc', () => {
    const src = '---\nStatut: {a: 1,\n  b: 2}\n---\nCorps';
    const res = writeFrontmatterKey(src, 'Statut', 'ok');
    expect(res.content.endsWith('Corps')).toBe(true);
    expect(res.content).toContain('Statut: ok');
  });
  it('clé absente → null', () => {
    expect(replaceFrontmatterKeySurgical('---\na: 1\n---\n', 'b', 2)).toBeNull();
  });
});

describe('computeNoteFormula', () => {
  const run = (src: string, formula = 'titre()') => computeNoteFormula(src, 'Titre', formula, () => ctx('Chapitre 1'));
  it('calcule et écrit seulement la clé', () => {
    const r = run('---\nTitre: x\nautre: 1\n---\nTexte');
    expect(r).toMatchObject({ status: 'changed', before: 'x', after: 'Chapitre 1', content: '---\nTitre: Chapitre 1\nautre: 1\n---\nTexte' });
  });
  it('valeur identique → rien à écrire', () => {
    expect(run('---\nTitre: Chapitre 1\n---\n').status).toBe('same');
  });
  it('note sans la propriété → jamais ajoutée', () => {
    expect(run('---\nautre: 1\n---\n').status).toBe('absent');
  });
  it('formule de la note prioritaire', () => {
    expect(run('---\nTitre: x\n_formules:\n  Titre: mots()\n---\n')).toMatchObject({ status: 'override', noteFormula: 'mots()' });
  });
  it('erreur → rien écrit', () => {
    expect(run('---\nTitre: x\n---\n', 'inconnue(').status).toBe('error');
  });
});

describe('mise à jour automatique', () => {
  const formulas = vaultFormulasByName([
    { name: 'Titre', formula: { formule: 'titre()', auto: true } },
    { name: 'Manuel', formula: { formule: 'titre()', auto: false } },
  ]);
  it('ne touche que les clés auto présentes et non surchargées', () => {
    const r = applyAutoVaultFormulas({ Titre: 'x', Manuel: 'y' }, formulas, ctx('N'));
    expect(r.data).toEqual({ Titre: 'N', Manuel: 'y' });
    expect(r.driven).toEqual(['Titre']);
    const over = applyAutoVaultFormulas({ Titre: 'x', _formules: { Titre: 'mots()' } }, formulas, ctx('N'));
    expect(over.changed).toBe(false);
  });
  it('version texte : contenu identique si rien ne change', () => {
    const src = '---\nTitre: N\n---\nCorps';
    expect(applyAutoVaultFormulasToContent(src, formulas, () => ctx('N'))).toEqual({ content: src, changed: false });
    expect(applyAutoVaultFormulasToContent('---\nTitre: z # c\nb: 1\n---\nCorps', formulas, () => ctx('Nom')).content).toBe('---\nTitre: Nom\nb: 1\n---\nCorps');
  });
});

describe('runVaultFormulaJob', () => {
  const files: Record<string, string> = {
    'a.md': '---\nTitre: vieux\n---\nA',
    'b.md': '---\nTitre: b\n---\nB',
    'c.md': '---\nautre: 1\n---\nC',
    'd.md': '---\nTitre: x\n_formules:\n  Titre: mots()\n---\nD',
  };
  const base = () => ({
    relPaths: Object.keys(files),
    name: 'Titre',
    formula: 'titre()',
    readNote: async (p: string) => files[p],
    ctxFor: (p: string) => ctx(p.replace('.md', '')),
    sliceMs: 0,
  });
  it('aperçu : compte sans rien écrire', async () => {
    const writes: string[] = [];
    const s = await runVaultFormulaJob({ ...base() });
    expect(writes).toEqual([]);
    expect(s).toMatchObject({ scanned: 4, withProperty: 3, changed: 1, unchanged: 1, overridden: ['d.md'], written: 0 });
    expect(s.samples).toEqual([{ relPath: 'a.md', before: 'vieux', after: 'a' }]);
  });
  it('application : n’écrit que les notes qui changent, continue après un échec', async () => {
    const writes: Record<string, string> = {};
    const s = await runVaultFormulaJob({
      ...base(),
      relPaths: ['a.md', 'x.md', 'b.md'],
      readNote: async (p: string) => {
        if (p === 'x.md') return '---\nTitre: z\n---\n';
        return files[p];
      },
      writeNote: async (p: string, c: string) => {
        if (p === 'x.md') throw new Error('refus');
        writes[p] = c;
      },
    });
    expect(writes).toEqual({ 'a.md': '---\nTitre: a\n---\nA' });
    expect(s.failed).toEqual(['x.md']);
    expect(s.written).toBe(1);
  });
  it('annulation', async () => {
    const controller = new AbortController();
    controller.abort();
    const s = await runVaultFormulaJob({ ...base(), signal: controller.signal });
    expect(s.aborted).toBe(true);
    expect(s.scanned).toBe(0);
  });
});

describe('properties.json : formule enregistrée et fusionnée', () => {
  it('pont : pose, garde au renommage, retire', async () => {
    const store: Record<string, string> = {};
    const bridge = createPropertiesBridge({
      readText: async (p) => {
        if (!(p in store)) throw new Error('absent');
        return store[p];
      },
      writeText: async (p, c) => {
        store[p] = c;
      },
      listNotes: async () => [],
      newId: () => 'id1',
      now: () => 'T',
    });
    await bridge.create('Statut', 'text');
    let r = await bridge.update('id1', { formula: { formule: ' titre() ', auto: true } });
    expect(r.properties[0].formula).toEqual({ formule: 'titre()', auto: true, updatedAt: 'T' });
    r = await bridge.update('id1', { name: 'État' });
    expect(r.properties[0].formula?.formule).toBe('titre()');
    r = await bridge.update('id1', { formula: null });
    expect('formula' in r.properties[0]).toBe(false);
  });
  it('fusion à trois voix avec un appareil resté à l’ancien format', () => {
    const base = JSON.stringify([{ id: '1', name: 'Statut', type: 'text', createdAt: '' }]);
    const local = JSON.stringify([{ id: '1', name: 'Statut', type: 'text', createdAt: '', formula: { formule: 'titre()', auto: true } }]);
    const remote = JSON.stringify([{ id: '1', name: 'Statut', type: 'options', createdAt: '', options: ['a'] }]);
    const merged = mergeConfigJson(base, local, remote, 'remote', '.123ecriture/properties.json');
    expect(merged.kind).toBe('merged');
    if (merged.kind === 'merged') {
      expect(merged.value).toEqual([{ id: '1', name: 'Statut', type: 'options', createdAt: '', options: ['a'], formula: { formule: 'titre()', auto: true } }]);
    }
  });
});
