import { describe, expect, it } from 'vitest';

import {
  AI_LESSONS_CHARS_MAX,
  AI_LESSONS_MAX,
  addAiReport,
  buildLessonsReminder,
  buildRegenerationBlock,
  buildReviewPrompt,
  fallbackLesson,
  parseAiReports,
  parseReviewOutput,
  removeAiReport,
  serializeAiReports,
  sourcesFromProcess,
  type AiReport,
} from './aiReports';

const base = (over: Partial<AiReport> = {}): AiReport => ({
  id: 'rep_1',
  at: '2026-12-24T10:00:00.000Z',
  vaultId: 'v1',
  conversationId: 'c1',
  messageId: 'm1',
  variantIndex: 0,
  userRequest: 'Qui est Aria ?',
  faultyAnswer: 'Aria est une pirate.',
  kinds: ['hallucination'],
  sources: ['Persos/Aria.md'],
  lesson: 'Vérifie les personnages dans le coffre.',
  status: 'done',
  ...over,
});

describe('aiReports — stockage', () => {
  it('sérialise puis relit sans perte', () => {
    const list = [base(), base({ id: 'rep_2', kinds: ['forme_negligee', 'consigne_ignoree'], detail: 'titres cassés' })];
    expect(parseAiReports(serializeAiReports(list))).toEqual(list);
  });

  it('tolère un contenu absent, corrompu ou inconnu', () => {
    expect(parseAiReports(null)).toEqual([]);
    expect(parseAiReports('{pas du json')).toEqual([]);
    expect(parseAiReports(JSON.stringify([{ id: 'x', kinds: ['inconnu'] }, 42, base()]))).toEqual([base()]);
  });

  it('ajoute (remplace même id) et supprime', () => {
    const list = addAiReport([base()], base({ lesson: 'nouvelle' }));
    expect(list).toHaveLength(1);
    expect(list[0].lesson).toBe('nouvelle');
    expect(removeAiReport(list, 'rep_1')).toEqual([]);
  });
});

describe('aiReports — examen', () => {
  it('lit le JSON du rapport même entouré de texte ou de balises', () => {
    const out = parseReviewOutput('Voici :\n```json\n{"constat":"Aria inventée","cause":"pas lu","correction":"lire Persos/Aria.md","lesson":"Relire la fiche avant de décrire."}\n```');
    expect(out?.review.constat).toBe('Aria inventée');
    expect(out?.lesson).toBe('Relire la fiche avant de décrire.');
  });

  it('renvoie null si le rapport est illisible ou vide', () => {
    expect(parseReviewOutput('Je ne sais pas.')).toBeNull();
    expect(parseReviewOutput('{"constat":""}')).toBeNull();
    expect(parseReviewOutput('{"constat": ')).toBeNull();
  });

  it('la consigne d’examen contient signalement, réponse et sources', () => {
    const p = buildReviewPrompt({ kinds: ['hallucination', 'source_mal_citee'], detail: 'Aria n’est pas pirate', userRequest: 'Qui est Aria ?', faultyAnswer: 'Aria est une pirate.', sources: ['Persos/Aria.md'] });
    expect(p).toContain('Hallucination, Source mal citée');
    expect(p).toContain('Aria n’est pas pirate');
    expect(p).toContain('Aria est une pirate.');
    expect(p).toContain('Persos/Aria.md');
  });

  it('extrait les sources de la démarche sans les étapes refusées', () => {
    const sources = sourcesFromProcess({
      steps: [
        { id: 's1', kind: 'vault_read', label: '', status: 'done', path: 'A.md' },
        { id: 's2', kind: 'vault_search', label: '', status: 'done', entries: [{ path: 'B.md' }, { path: 'A.md' }] },
        { id: 's3', kind: 'vault_read', label: '', status: 'denied', path: 'Secret.md' },
      ],
    });
    expect(sources).toEqual(['A.md', 'B.md']);
  });
});

describe('aiReports — régénération et rappel', () => {
  it('le bloc de régénération reprend le rapport', () => {
    const b = buildRegenerationBlock(base({ review: { constat: 'C', cause: 'K', correction: 'X' } }));
    expect(b).toContain('Constat : C');
    expect(b).toContain('Hallucination');
  });

  it('le bloc de régénération se rabat sur le signalement brut si l’examen a échoué', () => {
    const b = buildRegenerationBlock(base({ status: 'review_failed', detail: 'faux' }));
    expect(b).toContain('n’a pas abouti');
    expect(b).toContain('Précision de l’utilisatrice : faux');
    expect(fallbackLesson(['forme_negligee'], 'titres')).toContain('Forme négligée — titres');
  });

  it('le rappel est borné en nombre et en taille, coffre actif d’abord', () => {
    const many = Array.from({ length: 12 }, (_, i) => base({ id: `r${i}`, at: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, vaultId: i === 0 ? 'v1' : 'v2', lesson: `Leçon ${i}` }));
    const r = buildLessonsReminder(many, 'v1');
    const lines = r.split('\n').slice(1);
    expect(lines.length).toBeLessThanOrEqual(AI_LESSONS_MAX);
    expect(lines[0]).toContain('Leçon 0');
    expect(lines[1]).toContain('Leçon 11');
    const long = Array.from({ length: 6 }, (_, i) => base({ id: `l${i}`, lesson: 'x'.repeat(280) + i }));
    const rl = buildLessonsReminder(long, 'v1');
    expect(rl.length).toBeLessThan(AI_LESSONS_CHARS_MAX + 200);
    expect(buildLessonsReminder([], 'v1')).toBe('');
  });
});
