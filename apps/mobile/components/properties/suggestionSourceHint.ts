import type { ValueSuggestion } from '../../lib/properties/propertyValueSuggestions';

// ✒️ 123ECRITURE — components/properties/suggestionSourceHint.ts
// Libellé d'origine d'une suggestion, partagé par SuggestionList.tsx (Android)
// et SuggestionList.web.tsx. Dans un fichier à part : sur le web,
// SuggestionList.web.tsx qui l'importait depuis './SuggestionList' se
// résolvait lui-même (SOURCE_HINT undefined → plantage dès qu'une
// suggestion sans compteur, comme une note en [[…]], s'affichait).
export const SOURCE_HINT: Record<ValueSuggestion['source'], string> = {
  used: '',
  option: 'option',
  note: 'note',
};
