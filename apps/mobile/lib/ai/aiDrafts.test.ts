import { beforeEach, describe, expect, it } from 'vitest';

import {
  AI_DRAFTS_MAX,
  AI_DRAFT_TEXT_MAX,
  clearAiSessionDraft,
  composerFromDraft,
  getAiDraft,
  getAiSessionDraft,
  isAiDraftEmpty,
  listAiSessionDrafts,
  mergeAiDraftsFromFile,
  parseAiDrafts,
  resetAiSessionDrafts,
  serializeAiDrafts,
  setAiSessionDraft,
  upsertAiDraft,
  type AiDraft,
} from './aiDrafts';

const draft = (id: string, text: string, extra: Partial<AiDraft> = {}): AiDraft => ({
  conversationId: id,
  text,
  updatedAt: extra.updatedAt ?? '2026-12-02T12:00:00.000Z',
  attachments: extra.attachments,
});

describe('aiDrafts', () => {
  beforeEach(() => resetAiSessionDrafts());

  it('parse un JSON invalide ou partiel sans planter', () => {
    expect(parseAiDrafts(undefined)).toEqual([]);
    expect(parseAiDrafts('')).toEqual([]);
    expect(parseAiDrafts('nope')).toEqual([]);
    expect(parseAiDrafts('{"x":1}')).toEqual([]);
    const [d] = parseAiDrafts(
      JSON.stringify([{ conversationId: 'a', text: 'bonjour', updatedAt: '1', attachments: [{ relPath: 'Roman/A.md', name: 'A' }] }]),
    );
    expect(d).toMatchObject({ conversationId: 'a', text: 'bonjour', attachments: [{ relPath: 'Roman/A.md', name: 'A' }] });
  });

  it('ignore les pièces jointes invalides et les brouillons vides', () => {
    const parsed = parseAiDrafts(
      JSON.stringify([
        {
          conversationId: 'a',
          text: 'ok',
          attachments: [{ relPath: 'A.md', name: 'A' }, { relPath: 1, name: 'bad' }, { name: 'sans chemin' }, { relPath: '  ', name: 'vide' }],
        },
        { conversationId: 'empty', text: '   ', attachments: [] },
        { conversationId: '', text: 'orphelin' },
        { text: 'sans id' },
      ]),
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].attachments).toEqual([{ relPath: 'A.md', name: 'A' }]);
  });

  it('un brouillon n’est vide que sans texte utile ni pièce jointe', () => {
    expect(isAiDraftEmpty('  ', [])).toBe(true);
    expect(isAiDraftEmpty('', undefined)).toBe(true);
    expect(isAiDraftEmpty('  ', [{ relPath: 'A.md', name: 'A' }])).toBe(false);
    expect(isAiDraftEmpty('bonjour', [])).toBe(false);
  });

  it('upsert remplace en tête et retire un brouillon vidé', () => {
    const first = upsertAiDraft([], draft('a', 'un'));
    const second = upsertAiDraft(first, draft('b', 'deux'));
    expect(second.map((d) => d.conversationId)).toEqual(['b', 'a']);
    const updated = upsertAiDraft(second, draft('a', 'un bis'));
    expect(updated.map((d) => d.conversationId)).toEqual(['a', 'b']);
    expect(updated[0].text).toBe('un bis');
    expect(upsertAiDraft(updated, draft('a', '   '))).toEqual([expect.objectContaining({ conversationId: 'b', text: 'deux' })]);
  });

  it('conserve un brouillon qui n’a que des pièces jointes', () => {
    const list = upsertAiDraft([], draft('a', '  ', { attachments: [{ relPath: 'A.md', name: 'A' }] }));
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe('  ');
    expect(list[0].attachments).toEqual([{ relPath: 'A.md', name: 'A' }]);
    expect(serializeAiDrafts(list)).toContain('A.md');
  });

  it('borne le nombre de brouillons et la longueur du texte', () => {
    let list: AiDraft[] = [];
    for (let i = 0; i < AI_DRAFTS_MAX + 5; i += 1) {
      list = upsertAiDraft(list, draft(`id-${i}`, `t${i}`));
    }
    expect(list).toHaveLength(AI_DRAFTS_MAX);
    expect(list[0].conversationId).toBe(`id-${AI_DRAFTS_MAX + 4}`);
    const long = upsertAiDraft([], draft('x', 'é'.repeat(AI_DRAFT_TEXT_MAX + 10)));
    expect(long[0].text).toHaveLength(AI_DRAFT_TEXT_MAX);
    expect(parseAiDrafts(JSON.stringify([draft('y', 'z'.repeat(AI_DRAFT_TEXT_MAX + 3))]))[0].text).toHaveLength(
      AI_DRAFT_TEXT_MAX,
    );
  });

  it('retrouve un brouillon et reconstruit l’état du champ', () => {
    const list = [draft('a', 'salut', { attachments: [{ relPath: 'A.md', name: 'A' }] })];
    expect(getAiDraft(list, 'a')?.text).toBe('salut');
    expect(getAiDraft(list, 'absent')).toBeUndefined();
    expect(composerFromDraft(list[0])).toEqual({ text: 'salut', attachments: [{ relPath: 'A.md', name: 'A' }] });
    expect(composerFromDraft(undefined)).toEqual({ text: '', attachments: [] });
  });

  it('mémorise, remplace et efface un brouillon de session', () => {
    setAiSessionDraft('a', 'bonjour', [], new Date('2026-12-02T13:00:00Z'));
    expect(getAiSessionDraft('a')).toMatchObject({ conversationId: 'a', text: 'bonjour', updatedAt: '2026-12-02T13:00:00.000Z' });
    setAiSessionDraft('a', 'suite', [{ relPath: 'N.md', name: 'N' }]);
    expect(getAiSessionDraft('a')).toMatchObject({ text: 'suite', attachments: [{ relPath: 'N.md', name: 'N' }] });
    setAiSessionDraft('a', '   ');
    expect(getAiSessionDraft('a')).toBeUndefined();
    expect(listAiSessionDrafts()).toEqual([]);
    setAiSessionDraft('b', 'encore');
    clearAiSessionDraft('b');
    expect(listAiSessionDrafts()).toEqual([]);
  });

  it('fusionne le fichier sans écraser un brouillon déjà en session', () => {
    setAiSessionDraft('a', 'en cours');
    mergeAiDraftsFromFile([draft('a', 'ancien du fichier'), draft('b', 'autre')]);
    expect(getAiSessionDraft('a')?.text).toBe('en cours');
    expect(getAiSessionDraft('b')?.text).toBe('autre');
    expect(listAiSessionDrafts()).toHaveLength(2);
  });
});
