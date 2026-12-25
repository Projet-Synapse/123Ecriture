import { describe, expect, it } from 'vitest';

import {
  adoptCustomTitle,
  mergeWithStored,
  normalizeConversationTitle,
  renameConversation,
  titleAfterMessage,
  newConversation,
  parseAiConversations,
  serializeAiConversations,
  titleFromUserText,
  upsertConversation,
  lastMessageIsPendingUser,
  withInterruptedReply,
  finalizeInterruptedConversations,
  isAiInterruptedMessage,
  aiHistoryNeedsWrite,
  AI_CONVERSATIONS_MAX,
  AI_INTERRUPTED_TEXT,
  type AiConversation,
} from './aiStore';

describe('aiStore', () => {
  it('parse un JSON invalide ou partiel sans planter', () => {
    expect(parseAiConversations(undefined)).toEqual([]);
    expect(parseAiConversations('nope')).toEqual([]);
    expect(parseAiConversations('{"x":1}')).toEqual([]);
    const [c] = parseAiConversations(JSON.stringify([{ id: 'a', title: 'T', createdAt: '1', updatedAt: '2', messages: [{ id: 'm', role: 'user', content: 'hi', at: '1' }] }]));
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
    expect(serializeAiConversations(again)).toContain('ok');
  });

  it('borne le nombre de conversations conservées', () => {
    let list: ReturnType<typeof newConversation>[] = [];
    for (let i = 0; i < AI_CONVERSATIONS_MAX + 5; i += 1) {
      list = upsertConversation(list, { ...newConversation(), id: `id-${i}` });
    }
    expect(list).toHaveLength(AI_CONVERSATIONS_MAX);
    expect(list[0].id).toBe(`id-${AI_CONVERSATIONS_MAX + 4}`);
  });

  it('conserve les références de notes jointes et ignore les entrées invalides', () => {
    const [c] = parseAiConversations(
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
    expect(serializeAiConversations([c])).toContain('Roman/A.md');
    const [empty] = parseAiConversations(
      JSON.stringify([{ id: 'b', messages: [{ role: 'user', content: 'x', attachments: [] }] }]),
    );
    expect(empty.messages[0].attachments).toBeUndefined();
  });

  it('conserve le statut interrompu au parse / sérialize', () => {
    const [c] = parseAiConversations(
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
    expect(isAiInterruptedMessage(c.messages[1])).toBe(true);
    expect(serializeAiConversations([c])).toContain('interrupted');
  });

  it('conserve les variantes d’une réponse régénérée et ignore les entrées invalides', () => {
    const [c] = parseAiConversations(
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
    expect(serializeAiConversations([c])).toContain('"B"');
    expect(serializeAiConversations([c])).toContain('variantIndex');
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
      content: AI_INTERRUPTED_TEXT,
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
    const merged = mergeWithStored(serializeAiConversations([other]), [mine]);
    expect(merged.map((c) => c.id)).toEqual(['other', 'mine']);
  });

  it('mergeWithStored : ma version plus récente l’emporte, disque absent ou abîmé toléré, suppression explicite', () => {
    const old = { ...newConversation(), id: 'a', updatedAt: '2026-12-02T10:00:00.000Z' };
    const fresh = { ...old, updatedAt: '2026-12-02T12:00:00.000Z', title: 'récent' };
    expect(mergeWithStored(serializeAiConversations([old]), [fresh])[0].title).toBe('récent');
    expect(mergeWithStored(null, [fresh]).map((c) => c.id)).toEqual(['a']);
    expect(mergeWithStored('pas du json', [fresh]).map((c) => c.id)).toEqual(['a']);
    expect(mergeWithStored(serializeAiConversations([old]), [], ['a'])).toEqual([]);
  });

  it('aiHistoryNeedsWrite : une conversation en mémoire absente du fichier doit être réécrite', () => {
    const empty = newConversation(new Date('2026-12-02T10:00:00Z'));
    const saved = {
      ...empty,
      id: 'mine',
      updatedAt: '2026-12-02T12:00:00.000Z',
      messages: [{ id: 'u', role: 'user' as const, content: 'salut', at: '1' }],
    };
    expect(aiHistoryNeedsWrite([], [empty])).toBe(false);
    expect(aiHistoryNeedsWrite([saved], [saved])).toBe(false);
    expect(aiHistoryNeedsWrite([], [saved])).toBe(true);
    expect(aiHistoryNeedsWrite([{ ...saved, updatedAt: '2026-12-02T11:00:00.000Z' }], [saved])).toBe(true);
  });
});

describe('démarche de l’Assistant enregistrée avec la réponse', () => {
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
    const [c] = parseAiConversations(text);
    expect(c.messages[1].process).toEqual(process);
    const [round] = parseAiConversations(serializeAiConversations([c]));
    expect(round.messages[1].process).toEqual(process);
    const [merged] = mergeWithStored(text, [c]);
    expect(merged.messages[1].process).toEqual(process);
  });

  it('ne lit pas de démarche sur un message de l’utilisatrice, ni un fichier ancien sans démarche', () => {
    const [c] = parseAiConversations(
      conv([
        { id: 'u', role: 'user', content: 'q', at: '1', process },
        { id: 'm', role: 'assistant', content: 'r', at: '2' },
      ]),
    );
    expect(c.messages[0].process).toBeUndefined();
    expect(c.messages[1].process).toBeUndefined();
  });

  it('garde la démarche quand on arrête Assistant en cours de route (étape en cours → interrompue)', () => {
    const base = { ...newConversation(), messages: [{ id: 'u', role: 'user' as const, content: 'q', at: '1' }] };
    const ended = withInterruptedReply(base, 'début', new Date(), {
      steps: [{ id: 's1', kind: 'vault_read', label: '📄 Lecture de « A.md »', status: 'running' }],
      reasoning: 'hmm',
    });
    expect(ended.messages[1].process?.steps[0]).toMatchObject({ status: 'error', detail: 'interrompu' });
    expect(ended.messages[1].process?.reasoning).toBe('hmm');
  });
});

describe('renommage des conversations', () => {
  const base = (): AiConversation => ({
    id: 'c1',
    title: 'Premier message',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    messages: [{ id: 'm1', role: 'user', content: 'Premier message', at: '2026-12-01T10:00:00.000Z' }],
  });

  it('normalizeConversationTitle : espaces autour retirés, nom vide refusé, longueur bornée', () => {
    expect(normalizeConversationTitle('  Mon roman  ')).toBe('Mon roman');
    expect(normalizeConversationTitle('   ')).toBeNull();
    expect(normalizeConversationTitle('')).toBeNull();
    expect(normalizeConversationTitle('\t\n')).toBeNull();
    expect(normalizeConversationTitle('x'.repeat(200))).toHaveLength(120);
  });

  it('renameConversation : titre choisi, marqué personnalisé, updatedAt avancé, ordre conservé', () => {
    const other = { ...base(), id: 'c2', title: 'Autre' };
    const { conversations, renamed } = renameConversation([other, base()], 'c1', '  Plan du chapitre  ', new Date('2026-12-25T09:00:00.000Z'));
    expect(renamed?.title).toBe('Plan du chapitre');
    expect(renamed?.titleCustom).toBe(true);
    expect(renamed?.titleUpdatedAt).toBe('2026-12-25T09:00:00.000Z');
    expect(renamed?.updatedAt).toBe('2026-12-25T09:00:00.000Z');
    expect(conversations.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(conversations[0]).toBe(other);
  });

  it('renameConversation : nom vide ou conversation inconnue, rien ne change', () => {
    const list = [base()];
    expect(renameConversation(list, 'c1', '   ').renamed).toBeNull();
    expect(renameConversation(list, 'c1', '   ').conversations).toEqual(list);
    expect(renameConversation(list, 'absent', 'Nom').renamed).toBeNull();
  });

  it('le titre personnalisé survit à l’écriture / relecture de ai-conversations.json', () => {
    const { conversations } = renameConversation([base()], 'c1', 'Titre à moi');
    const [again] = parseAiConversations(serializeAiConversations(conversations));
    expect(again.title).toBe('Titre à moi');
    expect(again.titleCustom).toBe(true);
    expect(again.titleUpdatedAt).toBe(conversations[0].titleUpdatedAt);
    // Ancienne conversation sans marque : pas de champ ajouté.
    const [plain] = parseAiConversations(serializeAiConversations([base()]));
    expect(plain.titleCustom).toBeUndefined();
  });

  it('titleAfterMessage : le premier message ne remplace pas un titre choisi à la main', () => {
    const empty = { ...base(), title: 'Nouvelle conversation', messages: [] };
    const { renamed } = renameConversation([empty], 'c1', 'Idées');
    expect(titleAfterMessage(renamed!, titleFromUserText('Bonjour'))).toBe('Idées');
    expect(titleAfterMessage(renamed!, 'Suggestions')).toBe('Idées');
    expect(titleAfterMessage(empty, titleFromUserText('Bonjour'))).toBe('Bonjour');
  });

  it('adoptCustomTitle : une copie partie avant le renommage ne remet pas l’ancien titre', () => {
    const { renamed } = renameConversation([base()], 'c1', 'Titre à moi', new Date('2026-12-25T09:00:00.000Z'));
    const stale = { ...base(), updatedAt: '2026-12-25T09:05:00.000Z' };
    expect(adoptCustomTitle(stale, renamed).title).toBe('Titre à moi');
    expect(adoptCustomTitle(stale, renamed).titleCustom).toBe(true);
    expect(adoptCustomTitle(stale, renamed).updatedAt).toBe('2026-12-25T09:05:00.000Z');
    // Un renommage plus récent dans la copie entrante l'emporte.
    const newer = { ...stale, title: 'Encore un autre', titleCustom: true, titleUpdatedAt: '2026-12-25T10:00:00.000Z' };
    expect(adoptCustomTitle(newer, renamed).title).toBe('Encore un autre');
    // Sans titre personnalisé connu : inchangé.
    expect(adoptCustomTitle(stale, base())).toBe(stale);
  });

  it('mergeWithStored : la fin d’une génération ne réécrit pas le titre renommé pendant ce temps', () => {
    const { conversations: disk } = renameConversation([base()], 'c1', 'Titre à moi', new Date('2026-12-25T09:00:00.000Z'));
    const finished = {
      ...base(),
      updatedAt: '2026-12-25T09:05:00.000Z',
      messages: [...base().messages, { id: 'm2', role: 'assistant' as const, content: 'Réponse', at: '2026-12-25T09:05:00.000Z' }],
    };
    const [merged] = mergeWithStored(serializeAiConversations(disk), [finished]);
    expect(merged.messages).toHaveLength(2);
    expect(merged.title).toBe('Titre à moi');
    expect(merged.titleCustom).toBe(true);
  });
});
