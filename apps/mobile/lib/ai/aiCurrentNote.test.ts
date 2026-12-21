import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getAiOpenNote, setAiOpenNote, subscribeAiOpenNote } from './aiCurrentNote';

describe('aiCurrentNote', () => {
  beforeEach(() => setAiOpenNote(null));

  it('publie la note ouverte aux abonnés et la relit', () => {
    const listener = vi.fn();
    const off = subscribeAiOpenNote(listener);
    setAiOpenNote({ relPath: 'a/Note.md', name: 'Note' });
    expect(getAiOpenNote()).toEqual({ relPath: 'a/Note.md', name: 'Note' });
    expect(listener).toHaveBeenCalledWith({ relPath: 'a/Note.md', name: 'Note' });
    off();
  });

  it('ne notifie pas si rien ne change, et notifie la fermeture (null)', () => {
    setAiOpenNote({ relPath: 'x.md', name: 'x' });
    const listener = vi.fn();
    const off = subscribeAiOpenNote(listener);
    setAiOpenNote({ relPath: 'x.md', name: 'x' });
    expect(listener).not.toHaveBeenCalled();
    setAiOpenNote(null);
    expect(listener).toHaveBeenCalledWith(null);
    off();
  });

  it('un abonné désinscrit n’est plus appelé', () => {
    const listener = vi.fn();
    subscribeAiOpenNote(listener)();
    setAiOpenNote({ relPath: 'y.md', name: 'y' });
    expect(listener).not.toHaveBeenCalled();
  });
});
