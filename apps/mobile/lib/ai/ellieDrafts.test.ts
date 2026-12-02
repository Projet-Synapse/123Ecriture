import { beforeEach, describe, expect, it } from 'vitest';

import {
  ELLIE_DRAFTS_MAX,
  ELLIE_DRAFT_TEXT_MAX,
  clearEllieSessionDraft,
  composerFromDraft,
  getEllieDraft,
  getEllieSessionDraft,
  isEllieDraftEmpty,
  listEllieSessionDrafts,
  mergeEllieDraftsFromFile,
  parseEllieDrafts,
  resetEllieSessionDrafts,
  serializeEllieDrafts,
  setEllieSessionDraft,
  upsertEllieDraft,
  type EllieDraft,
} from './ellieDrafts';

const draft = (id: string, text: string, extra: Partial<EllieDraft> = {}): EllieDraft => ({
  conversationId: id,
  text,
  updatedAt: extra.updatedAt ?? '2026-12-02T12:00:00.000Z',
  attachments: extra.attachments,
});

describe('ellieDrafts', () => {
  beforeEach(() => resetEllieSessionDrafts());

  it('parse un JSON invalide ou partiel sans planter', () => {
    expect(parseEllieDrafts(undefined)).toEqual([]);
    expect(parseEllieDrafts('')).toEqual([]);
    expect(parseEllieDrafts('nope')).toEqual([]);
    expect(parseEllieDrafts('{"x":1}')).toEqual([]);
    const [d] = parseEllieDrafts(
      JSON.stringify([{ conversationId: 'a', text: 'bonjour', updatedAt: '1', attachments: [{ relPath: 'Roman/A.md', name: 'A' }] }]),
    );
    expect(d).toMatchObject({ conversationId: 'a', text: 'bonjour', attachments: [{ relPath: 'Roman/A.md', name: 'A' }] });
  });

  it('ignore les pièces jointes invalides et les brouillons vides', () => {
    const parsed = parseEllieDrafts(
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
    expect(isEllieDraftEmpty('  ', [])).toBe(true);
    expect(isEllieDraftEmpty('', undefined)).toBe(true);
    expect(isEllieDraftEmpty('  ', [{ relPath: 'A.md', name: 'A' }])).toBe(false);
    expect(isEllieDraftEmpty('bonjour', [])).toBe(false);
  });

  it('upsert remplace en tête et retire un brouillon vidé', () => {
    const first = upsertEllieDraft([], draft('a', 'un'));
    const second = upsertEllieDraft(first, draft('b', 'deux'));
    expect(second.map((d) => d.conversationId)).toEqual(['b', 'a']);
    const updated = upsertEllieDraft(second, draft('a', 'un bis'));
    expect(updated.map((d) => d.conversationId)).toEqual(['a', 'b']);
    expect(updated[0].text).toBe('un bis');
    expect(upsertEllieDraft(updated, draft('a', '   '))).toEqual([expect.objectContaining({ conversationId: 'b', text: 'deux' })]);
  });

  it('conserve un brouillon qui n’a que des pièces jointes', () => {
    const list = upsertEllieDraft([], draft('a', '  ', { attachments: [{ relPath: 'A.md', name: 'A' }] }));
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe('  ');
    expect(list[0].attachments).toEqual([{ relPath: 'A.md', name: 'A' }]);
    expect(serializeEllieDrafts(list)).toContain('A.md');
  });

  it('borne le nombre de brouillons et la longueur du texte', () => {
    let list: EllieDraft[] = [];
    for (let i = 0; i < ELLIE_DRAFTS_MAX + 5; i += 1) {
      list = upsertEllieDraft(list, draft(`id-${i}`, `t${i}`));
    }
    expect(list).toHaveLength(ELLIE_DRAFTS_MAX);
    expect(list[0].conversationId).toBe(`id-${ELLIE_DRAFTS_MAX + 4}`);
    const long = upsertEllieDraft([], draft('x', 'é'.repeat(ELLIE_DRAFT_TEXT_MAX + 10)));
    expect(long[0].text).toHaveLength(ELLIE_DRAFT_TEXT_MAX);
    expect(parseEllieDrafts(JSON.stringify([draft('y', 'z'.repeat(ELLIE_DRAFT_TEXT_MAX + 3))]))[0].text).toHaveLength(
      ELLIE_DRAFT_TEXT_MAX,
    );
  });

  it('retrouve un brouillon et reconstruit l’état du champ', () => {
    const list = [draft('a', 'salut', { attachments: [{ relPath: 'A.md', name: 'A' }] })];
    expect(getEllieDraft(list, 'a')?.text).toBe('salut');
    expect(getEllieDraft(list, 'absent')).toBeUndefined();
    expect(composerFromDraft(list[0])).toEqual({ text: 'salut', attachments: [{ relPath: 'A.md', name: 'A' }] });
    expect(composerFromDraft(undefined)).toEqual({ text: '', attachments: [] });
  });

  it('mémorise, remplace et efface un brouillon de session', () => {
    setEllieSessionDraft('a', 'bonjour', [], new Date('2026-12-02T13:00:00Z'));
    expect(getEllieSessionDraft('a')).toMatchObject({ conversationId: 'a', text: 'bonjour', updatedAt: '2026-12-02T13:00:00.000Z' });
    setEllieSessionDraft('a', 'suite', [{ relPath: 'N.md', name: 'N' }]);
    expect(getEllieSessionDraft('a')).toMatchObject({ text: 'suite', attachments: [{ relPath: 'N.md', name: 'N' }] });
    setEllieSessionDraft('a', '   ');
    expect(getEllieSessionDraft('a')).toBeUndefined();
    expect(listEllieSessionDrafts()).toEqual([]);
    setEllieSessionDraft('b', 'encore');
    clearEllieSessionDraft('b');
    expect(listEllieSessionDrafts()).toEqual([]);
  });

  it('fusionne le fichier sans écraser un brouillon déjà en session', () => {
    setEllieSessionDraft('a', 'en cours');
    mergeEllieDraftsFromFile([draft('a', 'ancien du fichier'), draft('b', 'autre')]);
    expect(getEllieSessionDraft('a')?.text).toBe('en cours');
    expect(getEllieSessionDraft('b')?.text).toBe('autre');
    expect(listEllieSessionDrafts()).toHaveLength(2);
  });
});
