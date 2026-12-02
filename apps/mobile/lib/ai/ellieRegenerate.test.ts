import { describe, expect, it } from 'vitest';

import {
  applyRegeneratedReply,
  currentVariantIndex,
  findRegenerableTurn,
  selectEllieVariant,
  userTextForRegenerate,
  variantCount,
} from './ellieRegenerate';
import type { EllieStoredMessage } from './ellieStore';

function msg(role: 'user' | 'assistant', content: string, extra: Partial<EllieStoredMessage> = {}): EllieStoredMessage {
  return { id: extra.id ?? `${role}-${content}`, role, content, at: extra.at ?? 't', attachments: extra.attachments, variants: extra.variants, variantIndex: extra.variantIndex };
}

describe('findRegenerableTurn', () => {
  it('repère le dernier tour utilisateur + réponse', () => {
    const messages = [msg('user', 'bonjour'), msg('assistant', 'salut')];
    const turn = findRegenerableTurn(messages);
    expect(turn?.userIndex).toBe(0);
    expect(turn?.assistantIndex).toBe(1);
    expect(turn?.user.content).toBe('bonjour');
    expect(turn?.assistant.content).toBe('salut');
  });

  it('prend le dernier tour même s’il y a un historique plus long', () => {
    const messages = [msg('user', 'a'), msg('assistant', 'A'), msg('user', 'b'), msg('assistant', 'B')];
    const turn = findRegenerableTurn(messages);
    expect(turn?.user.content).toBe('b');
    expect(turn?.assistant.content).toBe('B');
  });

  it('refuse une conversation vide, un message utilisateur tout seul, ou une suggestion sans question', () => {
    expect(findRegenerableTurn([])).toBeNull();
    expect(findRegenerableTurn([msg('user', 'hello')])).toBeNull();
    expect(findRegenerableTurn([msg('assistant', 'idée')])).toBeNull();
    expect(findRegenerableTurn([msg('assistant', 'idée 1'), msg('assistant', 'idée 2')])).toBeNull();
  });

  it('accepte un message utilisateur qui ne contient que des notes jointes', () => {
    const messages = [
      msg('user', '  ', { attachments: [{ relPath: 'Roman/A.md', name: 'A' }] }),
      msg('assistant', 'résumé'),
    ];
    const turn = findRegenerableTurn(messages);
    expect(turn?.user.attachments).toEqual([{ relPath: 'Roman/A.md', name: 'A' }]);
    expect(userTextForRegenerate(turn!.user)).toBe('Voici des notes jointes.');
  });

  it('refuse un dernier tour utilisateur vide, sans pièce jointe', () => {
    expect(findRegenerableTurn([msg('user', '   '), msg('assistant', 'ok')])).toBeNull();
  });
});

describe('applyRegeneratedReply', () => {
  it('remplace la dernière réponse et conserve l’ancienne en variante', () => {
    const messages = [msg('user', 'continue'), msg('assistant', 'version 1')];
    const next = applyRegeneratedReply(messages, 'version 2', 't2');
    expect(next).toHaveLength(2);
    expect(next[0].content).toBe('continue');
    expect(next[1]).toMatchObject({
      id: 'assistant-version 1',
      role: 'assistant',
      content: 'version 2',
      at: 't2',
      variants: ['version 1', 'version 2'],
      variantIndex: 1,
    });
  });

  it('ajoute une nouvelle variante à la suite des précédentes', () => {
    const messages = [
      msg('user', 'continue'),
      msg('assistant', 'B', { variants: ['A', 'B'], variantIndex: 1 }),
    ];
    const next = applyRegeneratedReply(messages, 'C', 't3');
    expect(next[1].variants).toEqual(['A', 'B', 'C']);
    expect(next[1].variantIndex).toBe(2);
    expect(next[1].content).toBe('C');
  });

  it('remplace une réponse vide par un libellé lisible, et ne touche pas un tour non régénérable', () => {
    const ok = applyRegeneratedReply([msg('user', 'go'), msg('assistant', 'x')], '   ', 't');
    expect(ok[1].content).toBe('(réponse vide)');
    expect(ok[1].variants).toEqual(['x', '(réponse vide)']);
    const kept = [msg('assistant', 'suggestion')];
    expect(applyRegeneratedReply(kept, 'nouvelle', 't')).toEqual(kept);
  });

  it('remplace la réponse visée même si elle n’est plus la dernière', () => {
    const messages = [
      msg('user', 'go', { id: 'u' }),
      msg('assistant', 'v1', { id: 'a' }),
      msg('assistant', 'suggestion', { id: 's' }),
    ];
    const next = applyRegeneratedReply(messages, 'v2', 't2', 'a');
    expect(next[1]).toMatchObject({ id: 'a', content: 'v2', variants: ['v1', 'v2'], variantIndex: 1 });
    expect(next[2].content).toBe('suggestion');
  });

  it('ne modifie pas les messages précédents du fil', () => {
    const first = msg('user', 'a');
    const second = msg('assistant', 'A');
    const third = msg('user', 'b');
    const fourth = msg('assistant', 'B');
    const next = applyRegeneratedReply([first, second, third, fourth], 'B2', 't');
    expect(next[0]).toBe(first);
    expect(next[1]).toBe(second);
    expect(next[2]).toBe(third);
    expect(next[3].content).toBe('B2');
    expect(next[3].variants).toEqual(['B', 'B2']);
  });
});

describe('selectEllieVariant', () => {
  it('affiche la variante demandée et ignore un index hors bornes', () => {
    const message = msg('assistant', 'B', { variants: ['A', 'B', 'C'], variantIndex: 1 });
    expect(selectEllieVariant(message, 0)).toMatchObject({ content: 'A', variantIndex: 0 });
    expect(selectEllieVariant(message, 2)).toMatchObject({ content: 'C', variantIndex: 2 });
    expect(selectEllieVariant(message, 3)).toBe(message);
    expect(selectEllieVariant(message, -1)).toBe(message);
    expect(variantCount(message)).toBe(3);
    expect(currentVariantIndex(message)).toBe(1);
    expect(variantCount(msg('assistant', 'seul'))).toBe(0);
    expect(currentVariantIndex(msg('assistant', 'Z', { variants: ['Y', 'Z'] }))).toBe(1);
  });
});

describe('démarche et variantes', () => {
  const proc = (label: string) => ({ steps: [{ id: 's1', kind: 'web_search' as const, label, status: 'done' as const }] });

  it('chaque variante garde sa propre démarche', () => {
    const first: EllieStoredMessage = { ...msg('assistant', 'v1', { id: 'a' }), process: proc('première') };
    const afterSecond = applyRegeneratedReply([msg('user', 'q'), first], 'v2', 't2', 'a', proc('seconde'));
    const second = afterSecond[1];
    expect(second.process?.steps[0].label).toBe('seconde');
    expect(second.processVariants?.map((p) => p?.steps[0].label)).toEqual(['première', 'seconde']);
    expect(selectEllieVariant(second, 0).process?.steps[0].label).toBe('première');
    expect(selectEllieVariant(second, 1).process?.steps[0].label).toBe('seconde');
    // Une régénération sans démarche n'hérite pas de l'ancienne.
    const third = applyRegeneratedReply(afterSecond, 'v3', 't3', 'a')[1];
    expect(third.process).toBeUndefined();
    expect(selectEllieVariant(third, 0).process?.steps[0].label).toBe('première');
  });
});
