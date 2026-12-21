import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { MAX_TOASTS } from '../notify/notifyCore';
import {
  AI_ANALYZE_PROMPT,
  canRequestAiAnalysis,
  aiAnalysisToasts,
  parseAiAnalysis,
  parseAiSuggestions,
  queueAiSuggestion,
  subscribeAiSuggestion,
} from './aiSuggestions';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

describe('parseAiSuggestions', () => {
  it('découpe une liste à puces ou numérotée', () => {
    expect(parseAiSuggestions('')).toEqual([]);
    expect(parseAiSuggestions('- Clarifier le titre\n- Couper le second paragraphe\n* Ajouter une transition')).toEqual([
      'Clarifier le titre',
      'Couper le second paragraphe',
      'Ajouter une transition',
    ]);
    expect(parseAiSuggestions('1. Premier\n2. Deuxième\n3) Troisième')).toEqual(['Premier', 'Deuxième', 'Troisième']);
  });

  it('assemble les lignes de suite d’une même puce, et replie sur les paragraphes', () => {
    expect(parseAiSuggestions('- Un point\n  qui continue\n- Autre')).toEqual(['Un point\n  qui continue', 'Autre']);
    expect(parseAiSuggestions('D’abord ceci.\n\nEnsuite cela.')).toEqual(['D’abord ceci.', 'Ensuite cela.']);
    expect(parseAiSuggestions('Une seule idée.')).toEqual(['Une seule idée.']);
  });
});

describe('canRequestAiAnalysis', () => {
  it('refuse si l’IA est éteinte, s’il n’y a pas de note, ou si le fichier est verrouillé', () => {
    expect(canRequestAiAnalysis({ ...DEFAULT_AI_GATEWAY, enabled: false }, [], 'A.md').ok).toBe(false);
    expect(canRequestAiAnalysis(enabled, [], undefined).ok).toBe(false);
    expect(canRequestAiAnalysis(enabled, ['Privé'], 'Privé/x.md').ok).toBe(false);
    expect(canRequestAiAnalysis(enabled, ['Privé'], 'Public.md')).toEqual({ ok: true });
  });
});

describe('queueAiSuggestion', () => {
  it('délivre tout de suite s’il y a un abonné, sinon attend l’abonnement', () => {
    const seen: string[] = [];
    queueAiSuggestion('  plus tard  ');
    const off = subscribeAiSuggestion((text) => seen.push(text));
    expect(seen).toEqual(['plus tard']);
    queueAiSuggestion('maintenant');
    expect(seen).toEqual(['plus tard', 'maintenant']);
    off();
  });
});

describe('AI_ANALYZE_PROMPT', () => {
  it('demande une ouverture, des idées justifiées, et de ne pas écrire dans le fichier', () => {
    expect(AI_ANALYZE_PROMPT).toMatch(/courte ouverture/);
    expect(AI_ANALYZE_PROMPT).toMatch(/liste à puces Markdown/);
    expect(AI_ANALYZE_PROMPT).toMatch(/justifiée/);
    expect(AI_ANALYZE_PROMPT).toMatch(/N’écris pas dans le fichier/);
    expect(AI_ANALYZE_PROMPT).toMatch(/ton déjà donné par tes instructions/);
    expect(AI_ANALYZE_PROMPT).not.toMatch(/UNIQUEMENT/);
    expect(AI_ANALYZE_PROMPT).not.toMatch(/Pas d’introduction/);
  });
});

describe('parseAiAnalysis', () => {
  it('sépare une ouverture suivie de puces, y compris multilignes', () => {
    const text = 'Bonjour. Le début de la note est clair, la fin lâche le fil.\n\n- Clarifier le titre : il promet plus que le premier paragraphe.\n- Couper le second paragraphe, trop répétitif.\n  Détail utile.\n- Ajouter une transition avant la conclusion.';
    expect(parseAiAnalysis(text)).toEqual({
      commentary: 'Bonjour. Le début de la note est clair, la fin lâche le fil.',
      suggestions: [
        'Clarifier le titre : il promet plus que le premier paragraphe.',
        'Couper le second paragraphe, trop répétitif.\n  Détail utile.',
        'Ajouter une transition avant la conclusion.',
      ],
    });
  });

  it('replie un texte suivi sans puce : premier paragraphe = ouverture, les suivants = idées', () => {
    expect(parseAiAnalysis('Une seule idée.')).toEqual({ commentary: 'Une seule idée.', suggestions: [] });
    expect(parseAiAnalysis('D’abord ceci.\n\nEnsuite cela.')).toEqual({
      commentary: 'D’abord ceci.',
      suggestions: ['Ensuite cela.'],
    });
    expect(parseAiAnalysis('')).toEqual({ commentary: null, suggestions: [] });
  });

  it('reste compatible avec une liste sèche, sans ouverture', () => {
    expect(parseAiAnalysis('- Clarifier le titre\n- Couper le second paragraphe')).toEqual({
      commentary: null,
      suggestions: ['Clarifier le titre', 'Couper le second paragraphe'],
    });
  });
});

describe('aiAnalysisToasts', () => {
  it('montre jusqu’à 4 idées, puis « … et N autres »', () => {
    const four = aiAnalysisToasts({ commentary: null, suggestions: ['A', 'B', 'C', 'D'] });
    expect(four.map((t) => t.message)).toEqual(['A', 'B', 'C', 'D']);
    const five = aiAnalysisToasts({ commentary: null, suggestions: ['A', 'B', 'C', 'D', 'E'] });
    expect(five).toHaveLength(MAX_TOASTS);
    expect(five.map((t) => t.message)).toEqual(['A', 'B', 'C', '… et 2 autres suggestions — ouvrir dans l\'Assistant']);
    expect(five[3].body).toContain('- E');
  });

  it('place l’ouverture en premier toast et réserve les places restantes aux idées', () => {
    const toasts = aiAnalysisToasts({
      commentary: 'Bonjour. J’ai remarqué que la fin lâche le fil.',
      suggestions: ['Clarifier le titre', 'Couper le second paragraphe', 'Ajouter une transition', 'Renommer la section'],
    });
    expect(toasts).toHaveLength(MAX_TOASTS);
    expect(toasts[0].message).toBe('Bonjour. J’ai remarqué que la fin lâche le fil.');
    expect(toasts[0].body).toContain('Clarifier le titre');
    expect(toasts.map((t) => t.message).slice(1)).toEqual([
      'Clarifier le titre',
      'Couper le second paragraphe',
      '… et 2 autres suggestions — ouvrir dans l\'Assistant',
    ]);
  });

  it('avec seulement une ouverture, n’affiche qu’un toast', () => {
    const toasts = aiAnalysisToasts({ commentary: 'Bonjour, c’est déjà très clair.', suggestions: [] });
    expect(toasts).toEqual([{ message: 'Bonjour, c’est déjà très clair.', body: 'Bonjour, c’est déjà très clair.' }]);
  });
});
