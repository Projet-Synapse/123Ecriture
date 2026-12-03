import { describe, expect, it } from 'vitest';

import {
  ELLIE_REASONING_STORED_MAX,
  ELLIE_STEPS_MAX,
  parseStoredProcess,
  processSummary,
  stepForCall,
  summarizeToolResult,
  toStoredProcess,
} from './ellieProcess';

describe('libellés d’étapes', () => {
  it('décrit chaque outil', () => {
    expect(stepForCall('s1', 'search', { query: 'homme volant' })).toMatchObject({
      kind: 'vault_search',
      label: '🔎 Recherche : « homme volant »',
      status: 'running',
    });
    expect(stepForCall('s2', 'read_file', { path: 'Projets/Roman/Chapitre 1.md' }).label).toBe('📄 Lecture : Projets/Roman/Chapitre 1.md');
    expect(stepForCall('s3', 'list_files', {}).label).toBe('📂 Liste du dossier : racine du coffre');
    expect(stepForCall('s4', 'web_search', { query: 'dragon' }).label).toBe('🌐 Recherche web : « dragon »');
    expect(stepForCall('s5', 'autre', {}).kind).toBe('other');
  });
});

describe('résumés de résultats (jamais le contenu lu)', () => {
  it('compte les résultats d’une recherche et nomme les notes', () => {
    const text = 'Persos/Aelis.md\n  … un homme volant …\nLieux/Tour.md\n  (nom du fichier)';
    expect(summarizeToolResult('search', text, false)).toEqual({ status: 'done', detail: '2 résultats : Aelis.md, Tour.md' });
    expect(summarizeToolResult('search', 'Aucun résultat.', false).detail).toBe('Aucun résultat');
  });

  it('résume une lecture sans en recopier le texte', () => {
    const r = summarizeToolResult('read_file', 'Contenu secret de la note', false);
    expect(r.detail).toMatch(/caractères lus/);
    expect(r.detail).not.toContain('secret');
    expect(summarizeToolResult('read_file', 'abc\n… (tronqué)', false).detail).toMatch(/tronqué/);
  });

  it('marque un refus (verrou) distinctement d’une erreur', () => {
    expect(summarizeToolResult('read_file', 'Refusé : « Privé/x.md » est verrouillé pour l’IA.', true)).toEqual({
      status: 'denied',
      detail: '« Privé/x.md » est verrouillé pour l’IA.',
    });
    expect(summarizeToolResult('web_search', 'Échec de la recherche web : délai', true).status).toBe('error');
  });

  it('résume les sites d’une recherche web', () => {
    const text = 'Résultats web (DuckDuckGo) :\n1. A\n   https://www.lemonde.fr/x\n   extrait\n2. B\n   https://fr.wikipedia.org/y';
    expect(summarizeToolResult('web_search', text, false).detail).toBe('2 résultats : lemonde.fr, fr.wikipedia.org');
    expect(summarizeToolResult('list_files', 'a.md\nb.md', false).detail).toBe('2 fichiers');
  });
});

describe('enregistrement', () => {
  it('marque « interrompu » une étape restée en cours, borne les étapes et le raisonnement', () => {
    const stored = toStoredProcess({
      steps: [
        { id: 's1', kind: 'vault_search', label: 'a', status: 'done', detail: 'ok' },
        { id: 's2', kind: 'vault_read', label: 'b', status: 'running' },
      ],
      reasoning: 'x'.repeat(ELLIE_REASONING_STORED_MAX + 500),
    });
    expect(stored?.steps[1]).toMatchObject({ status: 'error', detail: 'interrompu' });
    expect(stored?.reasoning?.length).toBeLessThan(ELLIE_REASONING_STORED_MAX + 40);
    const many = toStoredProcess({ steps: Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, kind: 'other' as const, label: 'x', status: 'done' as const })) });
    expect(many?.steps).toHaveLength(ELLIE_STEPS_MAX);
    expect(toStoredProcess({ steps: [], reasoning: '  ' })).toBeUndefined();
  });

  it('relit un fichier tolérant : champs inconnus ou invalides écartés', () => {
    const parsed = parseStoredProcess({
      steps: [
        { id: 's1', kind: 'web_search', label: '🌐 Recherche web : « x »', status: 'done', detail: '1 résultat' },
        { kind: 'nimportequoi', label: 'y', status: 'running' },
        { label: '' },
        'bizarre',
      ],
      reasoning: 'réfléchi',
    });
    expect(parsed?.steps).toHaveLength(2);
    expect(parsed?.steps[1]).toMatchObject({ kind: 'other', status: 'done' });
    expect(parsed?.reasoning).toBe('réfléchi');
    expect(parseStoredProcess(null)).toBeUndefined();
    expect(parseStoredProcess({ steps: [] })).toBeUndefined();
    expect(processSummary({ steps: [{ id: 'a', kind: 'other', label: 'x', status: 'done' }], reasoning: 'r' })).toBe('1 étape + réflexion');
  });
});
