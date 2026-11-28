import { beforeEach, describe, expect, it } from 'vitest';

import { newConversation, type EllieConversation } from './ellieStore';
import {
  getEllieSessionConversation,
  resolveInitialConversation,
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
