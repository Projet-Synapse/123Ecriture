import { describe, expect, it } from 'vitest';

import { ensureTimestamps, parseFrontmatter, replaceFrontmatterData } from './frontmatter';
import { findDateAlias, formatDateLike, isAppDateValue, normalizePropertyKey } from './systemDates';

// Non-régression du bug v0.5.6 « la propriété Modifié se duplique » : la
// clé de date de l'utilisatrice (venue d'Obsidian) gagne sur la clé
// système `modified`, sans doublon ni perte de donnée.

// 10 déc. 2026, 23:05:07 heure LOCALE (tests indépendants du fuseau).
const NOW = new Date(2026, 11, 10, 23, 5, 7).getTime();

describe('normalizePropertyKey / findDateAlias', () => {
  it('ignore casse, accents (NFC/NFD), emoji et ponctuation', () => {
    expect(normalizePropertyKey('✏️ Modifié')).toBe('modifie');
    expect(normalizePropertyKey('Modifie\u0301')).toBe('modifie');
    expect(normalizePropertyKey('Date_de-modification')).toBe('date de modification');
  });

  it('trouve l’alias de l’utilisatrice, jamais la clé système exacte', () => {
    expect(findDateAlias({ modified: 'x', '✏️ Modifié': 'y' }, 'modified')).toBe('✏️ Modifié');
    expect(findDateAlias({ modified: 'x' }, 'modified')).toBeNull();
    expect(findDateAlias({ Modified: 'x' }, 'modified')).toBe('Modified');
    expect(findDateAlias({ Créé: 'x' }, 'created')).toBe('Créé');
    expect(findDateAlias({ tags: ['a'], statut: 'modifié' }, 'modified')).toBeNull();
  });

  it('isAppDateValue : dates ISO/Date oui, texte libre non', () => {
    expect(isAppDateValue('2026-11-27T10:52:00.000Z')).toBe(true);
    expect(isAppDateValue(new Date())).toBe(true);
    expect(isAppDateValue('ancien')).toBe(false);
  });
});

describe('formatDateLike', () => {
  const d = new Date(NOW);
  it('conserve le format français long de l’utilisatrice', () => {
    expect(formatDateLike('12 août 2026 - 12:19', d)).toBe('10 décembre 2026 - 23:05');
    expect(formatDateLike('12 août 2026', d)).toBe('10 décembre 2026');
    expect(formatDateLike('24 oct. 2026, 16:42', d)).toBe('10 déc. 2026, 23:05');
    expect(formatDateLike('Mercredi 2 septembre 2026 à 9h05', d)).toBe('Jeudi 10 décembre 2026 à 23h05');
  });
  it('conserve les formats ISO et numériques', () => {
    expect(formatDateLike('2026-08-12', d)).toBe('2026-12-10');
    expect(formatDateLike('2026-08-12T12:19', d)).toBe('2026-12-10T23:05');
    expect(formatDateLike('2026-08-12 12:19:00', d)).toBe('2026-12-10 23:05:07');
    expect(formatDateLike('2026-08-12T10:19:00.000Z', d)).toBe(d.toISOString());
    expect(formatDateLike('12/08/2026 12:19', d)).toBe('10/12/2026 23:05');
  });
  it('format inconnu ou vide → null (valeur laissée intacte)', () => {
    expect(formatDateLike('hier soir', d)).toBeNull();
    expect(formatDateLike('', d)).toBeNull();
    expect(formatDateLike(42, d)).toBeNull();
  });
});

describe('ensureTimestamps avec une clé de date de l’utilisatrice', () => {
  it('n’ajoute PAS `modified` et actualise sa clé dans son format', () => {
    const next = ensureTimestamps({ '✏️ Modifié': '12 août 2026 - 12:19', tags: ['GUIDES'] }, 1000, NOW);
    expect(next).not.toHaveProperty('modified');
    expect(next['✏️ Modifié']).toBe('10 décembre 2026 - 23:05');
    expect(next.tags).toEqual(['GUIDES']);
  });

  it('fichier où le doublon existe déjà : `modified` retiré, sa clé gardée', () => {
    const content =
      '---\n✏️ Modifié: 12 août 2026 - 12:19\ntags:\n  - GUIDES\ncreated: 2026-10-24T14:42:00.000Z\nmodified: 2026-11-27T10:52:00.000Z\n---\n\nCorps intact.\n';
    const { data } = parseFrontmatter(content);
    const out = replaceFrontmatterData(content, ensureTimestamps(data, 1000, NOW));
    const reparsed = parseFrontmatter(out);
    expect(Object.keys(reparsed.data)).toEqual(['✏️ Modifié', 'tags', 'created']);
    expect(reparsed.data['✏️ Modifié']).toBe('10 décembre 2026 - 23:05');
    expect(reparsed.body).toBe('Corps intact.\n');
  });

  it('sauvegardes répétées : jamais de nouvelle clé', () => {
    let content = '---\nModifié: 12 août 2026 - 12:19\n---\n\nTexte\n';
    for (let i = 0; i < 3; i++) {
      const { data } = parseFrontmatter(content);
      content = replaceFrontmatterData(content, ensureTimestamps(data, 1000, NOW + i * 60_000));
    }
    expect(Object.keys(parseFrontmatter(content).data)).toEqual(['Modifié', 'created']);
  });

  it('un `modified` à valeur texte libre est conservé (dédoublonnage prudent)', () => {
    const next = ensureTimestamps({ Modifié: '12 août 2026', modified: 'note perso' }, 1000, NOW);
    expect(next.modified).toBe('note perso');
  });

  it('respecte une édition manuelle de sa clé (valeur différente de la sauvegarde précédente)', () => {
    const previous = { Modifié: '12 août 2026 - 12:19' };
    const next = ensureTimestamps({ Modifié: '1 janvier 2020 - 08:00' }, 1000, NOW, { previous });
    expect(next.Modifié).toBe('1 janvier 2020 - 08:00');
  });

  it('format non reconnu : valeur intacte, toujours pas de doublon', () => {
    const next = ensureTimestamps({ updated: 'hier' }, 1000, NOW);
    expect(next.updated).toBe('hier');
    expect(next).not.toHaveProperty('modified');
  });

  it('clé pilotée par une formule (skipKeys) : non touchée', () => {
    const next = ensureTimestamps({ Modifié: '12 août 2026' }, 1000, NOW, { skipKeys: new Set(['Modifié']) });
    expect(next.Modifié).toBe('12 août 2026');
  });

  it('alias de création : `created` n’est pas ajouté', () => {
    const next = ensureTimestamps({ Créé: '24 octobre 2026' }, 1000, NOW);
    expect(next).not.toHaveProperty('created');
    expect(next.Créé).toBe('24 octobre 2026');
  });

  it('sans alias : comportement historique inchangé', () => {
    const next = ensureTimestamps({ titre: 'x' }, 1000, NOW);
    expect(next.created).toBe(new Date(1000).toISOString());
    expect(next.modified).toBe(new Date(NOW).toISOString());
  });
});
