import { describe, expect, it } from 'vitest';

import { applyWikilinkFieldPick, openWikilinkAt, wikilinkFieldSuggestions } from './wikilinkFieldSuggestions';

const notes = ['Salle de peinture secrète', 'Salon', 'Rapport mars', 'Cuisine'];

describe('suggestions [[liens]] dans un champ texte', () => {
  it('détecte un [[ ouvert avant le curseur, même au milieu du texte', () => {
    expect(openWikilinkAt('Voir [[Sal et suite', 10)).toEqual({ start: 5, cursor: 10, query: 'Sal' });
    expect(openWikilinkAt('[[Salon]]', 9)).toBeNull();
    expect(openWikilinkAt('Salon', 5)).toBeNull();
    expect(openWikilinkAt('[[a\nb', 5)).toBeNull();
  });

  it('propose les noms de notes comme l’éditeur, seulement après [[', () => {
    expect(wikilinkFieldSuggestions('[[sal', 5, notes).map((s) => s.label)).toEqual(['Salle de peinture secrète', 'Salon']);
    expect(wikilinkFieldSuggestions('[[', 2, notes).map((s) => s.label)).toEqual(['Cuisine', 'Rapport mars', 'Salle de peinture secrète', 'Salon']);
    expect(wikilinkFieldSuggestions('sal', 3, notes)).toEqual([]);
  });

  it('insère le nom choisi et referme le lien', () => {
    expect(applyWikilinkFieldPick('[[sal', 5, 'Salon')).toEqual({ text: '[[Salon]]', cursor: 9 });
    expect(applyWikilinkFieldPick('[[Rap|brouillon', 15, 'Rapport mars')).toEqual({ text: '[[Rapport mars|brouillon]]', cursor: 26 });
  });

  it('ne double pas une fermeture déjà présente après le curseur', () => {
    expect(applyWikilinkFieldPick('Voir [[Sal]] ici', 10, 'Salon')).toEqual({ text: 'Voir [[Salon]] ici', cursor: 14 });
  });
});
