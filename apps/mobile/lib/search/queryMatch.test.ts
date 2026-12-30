import { describe, expect, it } from 'vitest';

import { documentMatches, matchDocument, type SearchDoc } from './queryMatch';
import { parseSearchQuery } from './queryParser';

function doc(partial: Partial<SearchDoc> & Pick<SearchDoc, 'relPath'>): SearchDoc {
  const fileName = partial.fileName ?? (partial.relPath.split('/').pop() ?? partial.relPath);
  return {
    relPath: partial.relPath,
    name: partial.name ?? fileName.replace(/\.[^.]+$/, ''),
    fileName,
    kind: partial.kind ?? 'markdown',
    body: partial.body,
    bodyOffset: partial.bodyOffset,
    properties: partial.properties,
  };
}

function hit(d: SearchDoc, q: string, caseSensitive = false) {
  const ast = parseSearchQuery(q).ast;
  if (!ast) return null;
  return matchDocument(d, ast, { caseSensitive });
}

const fiche = doc({
  relPath: "1. 👁 L'ARCHIPEL/📖 TEMPLATES/5. 👤 PERSONNAGES/🥇 PRINCIPAUX/👩🏻 Kyani Larsson.mdx",
  name: '👩🏻 Kyani Larsson',
  fileName: '👩🏻 Kyani Larsson.mdx',
  body: '---\nstatut: brouillon\n---\n# Pouvoirs\nKyani parle aux dragons.\n\n# Histoire\nElle a vécu à Luméville.\nUn elfe l’accompagne.\n',
  bodyOffset: 22,
  properties: { statut: 'brouillon' },
});
// body in SearchDoc is typically WITHOUT frontmatter; fix the fixture.
const kyani = doc({
  relPath: fiche.relPath,
  name: fiche.name,
  fileName: fiche.fileName,
  body: '# Pouvoirs\nKyani parle aux dragons.\n\n# Histoire\nElle a vécu à Luméville.\nUn elfe l’accompagne.\n',
  bodyOffset: 22,
  properties: { statut: 'brouillon' },
});

describe('matchDocument', () => {
  it('trouve un fichier par le nom, le chemin, les accents et les emoji', () => {
    expect(hit(kyani, 'kyani')?.matchType).toBe('title');
    expect(hit(kyani, 'KYANI')?.matchType).toBe('title');
    expect(hit(kyani, "L'ARCHIPEL")?.matchType).toBe('title');
    expect(hit(kyani, 'path:TEMPLATES')?.matchType).toBe('title');
    expect(hit(kyani, 'file:Larsson.mdx')?.matchType).toBe('title');
    expect(hit(kyani, 'path:Journal')).toBeNull();
  });

  it('ET, phrase exacte, exclusion, OR', () => {
    expect(hit(kyani, 'dragon luméville')?.matchType).toBe('content');
    expect(hit(kyani, '"parle aux dragons"')?.snippet).toContain('parle aux dragons');
    expect(hit(kyani, 'dragon -elfe')).toBeNull();
    expect(hit(kyani, 'dragon -licorne')?.matchType).toBe('content');
    expect(hit(kyani, 'licorne OR dragon')?.matchType).toBe('content');
    expect(hit(kyani, 'licorne OR vampire')).toBeNull();
  });

  it('respecte la casse si demandé (accents toujours ignorés)', () => {
    expect(hit(kyani, 'Kyani', true)?.matchType).toBe('title');
    expect(hit(kyani, 'kyani', true)).toBeNull();
    expect(hit(kyani, 'Luméville')?.matchType).toBe('content');
    expect(hit(kyani, 'Lumeville')?.matchType).toBe('content');
  });

  it('line: exige les mots sur la même ligne, section: sous le même titre', () => {
    expect(hit(kyani, 'line:(parle dragons)')?.matchType).toBe('content');
    expect(hit(kyani, 'line:(parle Luméville)')).toBeNull();
    expect(hit(kyani, 'section:(dragons)')?.matchType).toBe('content');
    expect(hit(kyani, 'section:(dragons Histoire)')).toBeNull();
    expect(hit(kyani, 'section:(vécu elfe)')?.matchType).toBe('content');
  });

  it('propriétés et compte des correspondances', () => {
    expect(hit(kyani, '[statut]')?.matchType).toBe('property');
    expect(hit(kyani, '[statut:BROUILLON]')?.matchType).toBe('property');
    expect(hit(kyani, '[statut:final]')).toBeNull();
    expect(hit(kyani, '[auteur]')).toBeNull();
    const several = doc({
      relPath: 'n.md',
      body: 'dragon ici, et un autre dragon plus loin.',
    });
    expect(hit(several, 'dragon')?.matchCount).toBe(2);
  });

  it('donne un décalage dans le fichier (frontmatter compris)', () => {
    const r = hit(kyani, 'Luméville');
    expect(r?.offset).toBeGreaterThan(22);
    expect(kyani.body!.slice((r!.offset! - 22), (r!.offset! - 22) + 9)).toMatch(/Luméville/i);
  });
});

describe('documentMatches (verdict oui / non)', () => {
  const docs: SearchDoc[] = [
    kyani,
    doc({ relPath: 'Journal/2026-11-28.md', body: 'Journée calme. #journal\n# Bilan\nRien à signaler.', properties: { humeur: 'calme', tags: ['a', 'b'] } }),
    doc({ relPath: "Idées/L'été 👋.md", body: 'ÉTÉ — dragon et Elfe sous le même titre\n# Suite\nencore', properties: {} }),
    doc({ relPath: 'Vide.md', body: '' }),
    doc({ relPath: 'Sans corps.md' }),
  ];
  const queries = [
    'kyani', 'KYANI', 'dragon', 'dragon elfe', 'dragon -elfe', 'licorne OR dragon', 'licorne OR vampire',
    '"parle aux dragons"', 'path:Journal', 'path:journal OR file:Vide', 'file:Larsson.mdx', 'tag:journal',
    'tag:#journal', 'tag:', '[statut]', '[statut:brouillon]', '[humeur:calme]', '[tags:b]', '[auteur]',
    'line:(parle dragons)', 'line:(dragon elfe)', 'section:(vécu elfe)', 'section:(dragon suite)',
    'line:', 'section:(', 'été', 'ete', 'ÉTÉ', '👋', "l'été", 'e', 'a', ' ', '-', '(dragon', '"', '[', 'OR',
    '(dragon OR elfe) -kyani', 'dragon (elfe OR luméville)', '-dragon',
  ];

  it('donne le même verdict que matchDocument sur des requêtes variées (accents, emoji, partielles)', () => {
    for (const q of queries) {
      const ast = parseSearchQuery(q).ast;
      if (!ast) continue;
      for (const d of docs) {
        for (const caseSensitive of [false, true]) {
          expect(documentMatches(d, ast, { caseSensitive }), `${q} / ${d.relPath} / Aa=${caseSensitive}`).toBe(
            matchDocument(d, ast, { caseSensitive }) !== null,
          );
        }
      }
    }
  });
});

describe('mode strict (groupes du graphe) — la recherche de fichiers est inchangée', () => {
  const d = doc({ relPath: 'A.md', body: 'Texte #perso', properties: { tags: ['heros'], prénom: 'Léa' } });
  const verdict = (q: string, strict: boolean) => documentMatches(d, parseSearchQuery(q).ast!, { strict });

  it('tag: voit le frontmatter seulement en mode strict', () => {
    expect(verdict('tag:heros', true)).toBe(true);
    expect(verdict('tag:heros', false)).toBe(false);
  });

  it('tag: est exact en strict, partiel sinon ; [clé] exacte en strict', () => {
    expect(verdict('tag:per', true)).toBe(false);
    expect(verdict('tag:per', false)).toBe(true);
    expect(verdict('[nom]', true)).toBe(false);
    expect(verdict('[nom]', false)).toBe(true);
  });

  it('matchDocument et documentMatches restent d’accord en strict', () => {
    for (const q of ['tag:heros', 'tag:per', '[prenom:lea]', '[nom]', 'tag:perso -[tags]', 'line:(texte perso)']) {
      const ast = parseSearchQuery(q).ast!;
      expect(documentMatches(d, ast, { strict: true }), q).toBe(matchDocument(d, ast, { strict: true }) !== null);
    }
  });
});

describe('path: en mode strict (groupes du graphe) : segments de dossier', () => {
  const m = (relPath: string, q: string, strict = true) => documentMatches(doc({ relPath }), parseSearchQuery(q).ast!, { strict });

  it('ne compare pas le nom du fichier', () => {
    expect(m('Architecture des biomes.md', 'path:Biomes')).toBe(false);
    expect(m('Essences par biome.md', 'path:Biomes')).toBe(false);
    expect(m('Biomes/ALPIN.md', 'path:Biomes')).toBe(true);
  });

  it('accepte un dossier imbriqué, un chemin à plusieurs segments et un début de nom de dossier', () => {
    expect(m('Monde/Biomes/Sud/X.md', 'path:biomes')).toBe(true);
    expect(m('Monde/Biomes/Sud/X.md', 'path:Biomes/Sud')).toBe(true);
    expect(m('Monde/Sud/Biomes/X.md', 'path:Biomes/Sud')).toBe(false);
    expect(m("L'ENCHANTERESSE/Personnages/Kyani.md", 'path:Pers')).toBe(true);
    expect(m('Journal/2026.md', 'path:Journaux')).toBe(false);
  });

  it('la recherche de fichiers garde la correspondance partielle sur tout le chemin', () => {
    expect(m('Architecture des biomes.md', 'path:biome', false)).toBe(true);
  });
});
