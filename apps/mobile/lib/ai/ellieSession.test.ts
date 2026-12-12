import { beforeEach, describe, expect, it } from 'vitest';

import { newConversation, type EllieConversation } from './ellieStore';
import {
  getEllieSessionConversation,
  isNewConversationShortcut,
  resolveInitialConversation,
  resolveNewConversation,
  setEllieSessionConversation,
} from './ellieSession';

const withMessages = (id: string, n: number): EllieConversation => ({
  ...newConversation(),
  id,
  messages: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, role: i % 2 ? 'assistant' : 'user', content: `m${i}`, at: '' })),
});

describe('ellieSession', () => {
  beforeEach(() => setEllieSessionConversation(null));

  it('mémorise et efface la conversation de session', () => {
    const c = withMessages('a', 1);
    setEllieSessionConversation(c);
    expect(getEllieSessionConversation()).toBe(c);
    setEllieSessionConversation(null);
    expect(getEllieSessionConversation()).toBeNull();
  });

  it('sans session : la plus récente du fichier, ou rien', () => {
    expect(resolveInitialConversation([], null)).toBeNull();
    const [a, b] = [withMessages('a', 2), withMessages('b', 2)];
    expect(resolveInitialConversation([a, b], null)).toBe(a);
  });

  it('avec session : garde la conversation vide « Nouvelle » plutôt que la plus récente', () => {
    const fresh = withMessages('fresh', 0);
    expect(resolveInitialConversation([withMessages('a', 2)], fresh)).toBe(fresh);
  });

  it('avec session : prend la version du fichier si elle est au moins aussi complète', () => {
    const inFile = withMessages('a', 4);
    expect(resolveInitialConversation([inFile], withMessages('a', 2))).toBe(inFile);
  });

  it('avec session plus avancée que le fichier (écriture échouée) : garde la session', () => {
    const session = withMessages('a', 6);
    expect(resolveInitialConversation([withMessages('a', 2)], session)).toBe(session);
  });
});

describe('resolveNewConversation', () => {
  const blank = { text: '', attachments: [] };
  it('réutilise la conversation active si elle est vide et sans brouillon', () => {
    const active = newConversation();
    const r = resolveNewConversation(active, blank);
    expect(r.reused).toBe(true);
    expect(r.conversation).toBe(active);
  });
  it('crée une nouvelle conversation si l’active a des messages', () => {
    const active = withMessages('a', 2);
    const r = resolveNewConversation(active, blank);
    expect(r.reused).toBe(false);
    expect(r.conversation.id).not.toBe('a');
    expect(r.conversation.messages).toEqual([]);
    expect(r.conversation.title).toBe('Nouvelle conversation');
  });
  it('crée une nouvelle conversation si l’active vide a un brouillon (texte ou note jointe)', () => {
    const active = newConversation();
    expect(resolveNewConversation(active, { text: 'début', attachments: [] }).reused).toBe(false);
    expect(resolveNewConversation(active, { text: '   ', attachments: [{}] }).reused).toBe(false);
    expect(resolveNewConversation(active, { text: '  ', attachments: [] }).reused).toBe(true);
  });
});

describe('isNewConversationShortcut', () => {
  it('reconnaît Ctrl+N et Cmd+N, ignore les autres combinaisons', () => {
    expect(isNewConversationShortcut({ key: 'n', ctrlKey: true })).toBe(true);
    expect(isNewConversationShortcut({ key: 'N', metaKey: true })).toBe(true);
    expect(isNewConversationShortcut({ key: 'n' })).toBe(false);
    expect(isNewConversationShortcut({ key: 'n', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isNewConversationShortcut({ key: 'n', ctrlKey: true, altKey: true })).toBe(false);
    expect(isNewConversationShortcut({ key: 'm', ctrlKey: true })).toBe(false);
  });
});
