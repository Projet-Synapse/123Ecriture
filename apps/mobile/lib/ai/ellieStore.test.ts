import { describe, expect, it } from 'vitest';

import {
  mergeWithStored,
  newConversation,
  parseEllieConversations,
  serializeEllieConversations,
  titleFromUserText,
  upsertConversation,
  lastMessageIsPendingUser,
  withInterruptedReply,
  finalizeInterruptedConversations,
  isEllieInterruptedMessage,
  ellieHistoryNeedsWrite,
  ELLIE_CONVERSATIONS_MAX,
  ELLIE_INTERRUPTED_TEXT,
} from './ellieStore';

describe('ellieStore', () => {
  it('parse un JSON invalide ou partiel sans planter', () => {
    expect(parseEllieConversations(undefined)).toEqual([]);
    expect(parseEllieConversations('nope')).toEqual([]);
    expect(parseEllieConversations('{"x":1}')).toEqual([]);
    const [c] = parseEllieConversations(JSON.stringify([{ id: 'a', title: 'T', createdAt: '1', updatedAt: '2', messages: [{ id: 'm', role: 'user', content: 'hi', at: '1' }] }]));
    expect(c).toMatchObject({ id: 'a', title: 'T', messages: [{ content: 'hi' }] });
  });

  it('crée, titre et replace une conversation en tête', () => {
    const a = newConversation(new Date('2026-01-01T00:00:00Z'));
    const b = { ...a, title: titleFromUserText('  Un très long titre qui doit être coupé clairement ici  '), updatedAt: 'later' };
    expect(b.title.endsWith('…')).toBe(true);
    const list = upsertConversation([], b);
    const again = upsertConversation(list, { ...b, messages: [{ id: 'm', role: 'assistant', content: 'ok', at: 'x' }] });
    expect(again).toHaveLength(1);
    expect(again[0].messages[0].content).toBe('ok');
    expect(serializeEllieConversations(again)).toContain('ok');
  });

  it('borne le nombre de conversations conservées', () => {
    let list: ReturnType<typeof newConversation>[] = [];
    for (let i = 0; i < ELLIE_CONVERSATIONS_MAX + 5; i += 1) {
      list = upsertConversation(list, { ...newConversation(), id: `id-${i}` });
    }
    expect(list).toHaveLength(ELLIE_CONVERSATIONS_MAX);
    expect(list[0].id).toBe(`id-${ELLIE_CONVERSATIONS_MAX + 4}`);
  });

  it('conserve les références de notes jointes et ignore les entrées invalides', () => {
    const [c] = parseEllieConversations(
      JSON.stringify([
        {
          id: 'a',
          title: 'T',
          createdAt: '1',
          updatedAt: '2',
          messages: [
            {
              id: 'm',
              role: 'user',
              content: 'résume',
              at: '1',
              attachments: [
                { relPath: 'Roman/A.md', name: 'A' },
                { relPath: 1, name: 'bad' },
                { name: 'sans chemin' },
              ],
            },
          ],
        },
      ]),
    );
    expect(c.messages[0].attachments).toEqual([{ relPath: 'Roman/A.md', name: 'A' }]);
    expect(serializeEllieConversations([c])).toContain('Roman/A.md');
    const [empty] = parseEllieConversations(
      JSON.stringify([{ id: 'b', messages: [{ role: 'user', content: 'x', attachments: [] }] }]),
    );
    expect(empty.messages[0].attachments).toBeUndefined();
  });

  it('conserve le statut interrompu au parse / sérialize', () => {
    const [c] = parseEllieConversations(
      JSON.stringify([
        {
          id: 'a',
          title: 'T',
          createdAt: '1',
          updatedAt: '2',
          messages: [
            { id: 'u', role: 'user', content: 'salut', at: '1' },
            { id: 'a1', role: 'assistant', content: 'début', at: '2', status: 'interrupted' },
          ],
        },
      ]),
    );
    expect(isEllieInterruptedMessage(c.messages[1])).toBe(true);
    expect(serializeEllieConversations([c])).toContain('interrupted');
  });

  it('conserve les variantes d’une réponse régénérée et ignore les entrées invalides', () => {
    const [c] = parseEllieConversations(
      JSON.stringify([
        {
          id: 'a',
          title: 'T',
          createdAt: '1',
          updatedAt: '2',
          messages: [
            { id: 'u', role: 'user', content: 'go', at: '1', variants: ['ne devrait pas rester'] },
            { id: 'r', role: 'assistant', content: 'obsolète', at: '2', variants: ['A', 'B', 'C'], variantIndex: 1 },
            { id: 's', role: 'assistant', content: 'seul', at: '3', variants: ['une seule'], variantIndex: 0 },
            { id: 't', role: 'assistant', content: 'hors bornes', at: '4', variants: ['X', 'Y'], variantIndex: 9 },
          ],
        },
      ]),
    );
    expect(c.messages[0].variants).toBeUndefined();
    expect(c.messages[1]).toMatchObject({ content: 'B', variants: ['A', 'B', 'C'], variantIndex: 1 });
    expect(c.messages[2]).toMatchObject({ content: 'seul' });
    expect(c.messages[2].variants).toBeUndefined();
    expect(c.messages[3]).toMatchObject({ content: 'Y', variants: ['X', 'Y'], variantIndex: 1 });
    expect(serializeEllieConversations([c])).toContain('"B"');
    expect(serializeEllieConversations([c])).toContain('variantIndex');
  });

  it('détecte un message utilisatrice sans réponse et ajoute « réponse interrompue »', () => {
    const pending = {
      ...newConversation(new Date('2026-01-01T00:00:00Z')),
      messages: [{ id: 'u', role: 'user' as const, content: 'salut', at: '1' }],
    };
    expect(lastMessageIsPendingUser(pending)).toBe(true);
    const ended = withInterruptedReply(pending, undefined, new Date('2026-01-01T01:00:00Z'));
    expect(ended.messages[1]).toMatchObject({
      role: 'assistant',
      content: ELLIE_INTERRUPTED_TEXT,
      status: 'interrupted',
    });
    const withDraft = withInterruptedReply(pending, '  début de réponse  ', new Date('2026-01-01T01:00:00Z'));
    expect(withDraft.messages[1].content).toBe('début de réponse');
    expect(lastMessageIsPendingUser(ended)).toBe(false);
    expect(withInterruptedReply(ended)).toBe(ended);
  });

  it('finalize les conversations orphelines sauf celle encore en cours', () => {
    const a = {
      ...newConversation(new Date('2026-01-01T00:00:00Z')),
      id: 'a',
      messages: [{ id: 'u', role: 'user' as const, content: 'salut', at: '1' }],
    };
    const b = {
      ...newConversation(new Date('2026-01-01T00:00:00Z')),
      id: 'b',
      messages: [
        { id: 'u', role: 'user' as const, content: 'salut', at: '1' },
        { id: 'r', role: 'assistant' as const, content: 'ok', at: '2' },
      ],
    };
    const running = finalizeInterruptedConversations([a, b], 'a', new Date('2026-01-01T02:00:00Z'));
    expect(running.changed).toBe(false);
    expect(running.list[0].messages).toHaveLength(1);
    const done = finalizeInterruptedConversations([a, b], null, new Date('2026-01-01T02:00:00Z'));
    expect(done.changed).toBe(true);
    expect(done.list[0].messages[1].status).toBe('interrupted');
    expect(done.list[1].messages).toHaveLength(2);
  });

  it('mergeWithStored : n’efface pas une conversation arrivée d’un autre appareil', () => {
    const mine = { ...newConversation(new Date('2026-12-02T10:00:00Z')), id: 'mine', updatedAt: '2026-12-02T10:00:00.000Z' };
    const other = { ...newConversation(new Date('2026-12-02T11:00:00Z')), id: 'other', updatedAt: '2026-12-02T11:00:00.000Z' };
    const merged = mergeWithStored(serializeEllieConversations([other]), [mine]);
    expect(merged.map((c) => c.id)).toEqual(['other', 'mine']);
  });

  it('mergeWithStored : ma version plus récente l’emporte, disque absent ou abîmé toléré, suppression explicite', () => {
    const old = { ...newConversation(), id: 'a', updatedAt: '2026-12-02T10:00:00.000Z' };
    const fresh = { ...old, updatedAt: '2026-12-02T12:00:00.000Z', title: 'récent' };
    expect(mergeWithStored(serializeEllieConversations([old]), [fresh])[0].title).toBe('récent');
    expect(mergeWithStored(null, [fresh]).map((c) => c.id)).toEqual(['a']);
    expect(mergeWithStored('pas du json', [fresh]).map((c) => c.id)).toEqual(['a']);
    expect(mergeWithStored(serializeEllieConversations([old]), [], ['a'])).toEqual([]);
  });

  it('ellieHistoryNeedsWrite : une conversation en mémoire absente du fichier doit être réécrite', () => {
    const empty = newConversation(new Date('2026-12-02T10:00:00Z'));
    const saved = {
      ...empty,
      id: 'mine',
      updatedAt: '2026-12-02T12:00:00.000Z',
      messages: [{ id: 'u', role: 'user' as const, content: 'salut', at: '1' }],
    };
    expect(ellieHistoryNeedsWrite([], [empty])).toBe(false);
    expect(ellieHistoryNeedsWrite([saved], [saved])).toBe(false);
    expect(ellieHistoryNeedsWrite([], [saved])).toBe(true);
    expect(ellieHistoryNeedsWrite([{ ...saved, updatedAt: '2026-12-02T11:00:00.000Z' }], [saved])).toBe(true);
  });
});

describe('démarche d’Ellie enregistrée avec la réponse', () => {
  const process = {
    steps: [{ id: 's1', kind: 'vault_search' as const, label: '🔎 Recherche dans le coffre : « dragon »', detail: '1 résultat : A.md', status: 'done' as const }],
    reasoning: 'Je cherche.',
  };
  const conv = (messages: unknown[]) => JSON.stringify([{ id: 'a', title: 'T', createdAt: '1', updatedAt: '2', messages }]);

  it('survit à une sauvegarde / relecture (et à la fusion avec le disque)', () => {
    const text = conv([
      { id: 'u', role: 'user', content: 'q', at: '1' },
      { id: 'm', role: 'assistant', content: 'r', at: '2', process },
    ]);
    const [c] = parseEllieConversations(text);
    expect(c.messages[1].process).toEqual(process);
    const [round] = parseEllieConversations(serializeEllieConversations([c]));
    expect(round.messages[1].process).toEqual(process);
    const [merged] = mergeWithStored(text, [c]);
    expect(merged.messages[1].process).toEqual(process);
  });

  it('ne lit pas de démarche sur un message de l’utilisatrice, ni un fichier ancien sans démarche', () => {
    const [c] = parseEllieConversations(
      conv([
        { id: 'u', role: 'user', content: 'q', at: '1', process },
        { id: 'm', role: 'assistant', content: 'r', at: '2' },
      ]),
    );
    expect(c.messages[0].process).toBeUndefined();
    expect(c.messages[1].process).toBeUndefined();
  });

  it('garde la démarche quand on arrête Ellie en cours de route (étape en cours → interrompue)', () => {
    const base = { ...newConversation(), messages: [{ id: 'u', role: 'user' as const, content: 'q', at: '1' }] };
    const ended = withInterruptedReply(base, 'début', new Date(), {
      steps: [{ id: 's1', kind: 'vault_read', label: '📄 Lecture de « A.md »', status: 'running' }],
      reasoning: 'hmm',
    });
    expect(ended.messages[1].process?.steps[0]).toMatchObject({ status: 'error', detail: 'interrompu' });
    expect(ended.messages[1].process?.reasoning).toBe('hmm');
  });
});
