import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_GATEWAY, type AiGatewaySettings } from './aiPolicy';
import { MAX_TOASTS } from '../notify/notifyCore';
import {
  ELLIE_ANALYZE_PROMPT,
  canRequestEllieAnalysis,
  ellieAnalysisToasts,
  parseEllieAnalysis,
  parseEllieSuggestions,
  queueEllieSuggestion,
  subscribeEllieSuggestion,
} from './ellieSuggestions';

const enabled: AiGatewaySettings = { ...DEFAULT_AI_GATEWAY, enabled: true };

describe('parseEllieSuggestions', () => {
  it('découpe une liste à puces ou numérotée', () => {
    expect(parseEllieSuggestions('')).toEqual([]);
    expect(parseEllieSuggestions('- Clarifier le titre\n- Couper le second paragraphe\n* Ajouter une transition')).toEqual([
      'Clarifier le titre',
      'Couper le second paragraphe',
      'Ajouter une transition',
    ]);
    expect(parseEllieSuggestions('1. Premier\n2. Deuxième\n3) Troisième')).toEqual(['Premier', 'Deuxième', 'Troisième']);
  });

  it('assemble les lignes de suite d’une même puce, et replie sur les paragraphes', () => {
    expect(parseEllieSuggestions('- Un point\n  qui continue\n- Autre')).toEqual(['Un point\n  qui continue', 'Autre']);
    expect(parseEllieSuggestions('D’abord ceci.\n\nEnsuite cela.')).toEqual(['D’abord ceci.', 'Ensuite cela.']);
    expect(parseEllieSuggestions('Une seule idée.')).toEqual(['Une seule idée.']);
  });
});

describe('canRequestEllieAnalysis', () => {
  it('refuse si l’IA est éteinte, s’il n’y a pas de note, ou si le fichier est verrouillé', () => {
    expect(canRequestEllieAnalysis(DEFAULT_AI_GATEWAY, [], 'A.md').ok).toBe(false);
    expect(canRequestEllieAnalysis(enabled, [], undefined).ok).toBe(false);
    expect(canRequestEllieAnalysis(enabled, ['Privé'], 'Privé/x.md').ok).toBe(false);
    expect(canRequestEllieAnalysis(enabled, ['Privé'], 'Public.md')).toEqual({ ok: true });
  });
});

describe('queueEllieSuggestion', () => {
  it('délivre tout de suite s’il y a un abonné, sinon attend l’abonnement', () => {
    const seen: string[] = [];
    queueEllieSuggestion('  plus tard  ');
    const off = subscribeEllieSuggestion((text) => seen.push(text));
    expect(seen).toEqual(['plus tard']);
    queueEllieSuggestion('maintenant');
    expect(seen).toEqual(['plus tard', 'maintenant']);
    off();
  });
});

describe('ELLIE_ANALYZE_PROMPT', () => {
  it('demande une ouverture, des idées justifiées, et de ne pas écrire dans le fichier', () => {
    expect(ELLIE_ANALYZE_PROMPT).toMatch(/courte ouverture/);
    expect(ELLIE_ANALYZE_PROMPT).toMatch(/liste à puces Markdown/);
    expect(ELLIE_ANALYZE_PROMPT).toMatch(/justifiée/);
    expect(ELLIE_ANALYZE_PROMPT).toMatch(/N’écris pas dans le fichier/);
    expect(ELLIE_ANALYZE_PROMPT).toMatch(/ton déjà donné par tes instructions/);
    expect(ELLIE_ANALYZE_PROMPT).not.toMatch(/UNIQUEMENT/);
    expect(ELLIE_ANALYZE_PROMPT).not.toMatch(/Pas d’introduction/);
  });
});

describe('parseEllieAnalysis', () => {
  it('sépare une ouverture suivie de puces, y compris multilignes', () => {
    const text = 'Bonjour. Le début de la note est clair, la fin lâche le fil.\n\n- Clarifier le titre : il promet plus que le premier paragraphe.\n- Couper le second paragraphe, trop répétitif.\n  Détail utile.\n- Ajouter une transition avant la conclusion.';
    expect(parseEllieAnalysis(text)).toEqual({
      commentary: 'Bonjour. Le début de la note est clair, la fin lâche le fil.',
      suggestions: [
        'Clarifier le titre : il promet plus que le premier paragraphe.',
        'Couper le second paragraphe, trop répétitif.\n  Détail utile.',
        'Ajouter une transition avant la conclusion.',
      ],
    });
  });

  it('replie un texte suivi sans puce : premier paragraphe = ouverture, les suivants = idées', () => {
    expect(parseEllieAnalysis('Une seule idée.')).toEqual({ commentary: 'Une seule idée.', suggestions: [] });
    expect(parseEllieAnalysis('D’abord ceci.\n\nEnsuite cela.')).toEqual({
      commentary: 'D’abord ceci.',
      suggestions: ['Ensuite cela.'],
    });
    expect(parseEllieAnalysis('')).toEqual({ commentary: null, suggestions: [] });
  });

  it('reste compatible avec une liste sèche, sans ouverture', () => {
    expect(parseEllieAnalysis('- Clarifier le titre\n- Couper le second paragraphe')).toEqual({
      commentary: null,
      suggestions: ['Clarifier le titre', 'Couper le second paragraphe'],
    });
  });
});

describe('ellieAnalysisToasts', () => {
  it('montre jusqu’à 4 idées, puis « … et N autres »', () => {
    const four = ellieAnalysisToasts({ commentary: null, suggestions: ['A', 'B', 'C', 'D'] });
    expect(four.map((t) => t.message)).toEqual(['A', 'B', 'C', 'D']);
    const five = ellieAnalysisToasts({ commentary: null, suggestions: ['A', 'B', 'C', 'D', 'E'] });
    expect(five).toHaveLength(MAX_TOASTS);
    expect(five.map((t) => t.message)).toEqual(['A', 'B', 'C', '… et 2 autres suggestions — ouvrir dans l\'Assistant']);
    expect(five[3].body).toContain('- E');
  });

  it('place l’ouverture en premier toast et réserve les places restantes aux idées', () => {
    const toasts = ellieAnalysisToasts({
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
    const toasts = ellieAnalysisToasts({ commentary: 'Bonjour, c’est déjà très clair.', suggestions: [] });
    expect(toasts).toEqual([{ message: 'Bonjour, c’est déjà très clair.', body: 'Bonjour, c’est déjà très clair.' }]);
  });
});
