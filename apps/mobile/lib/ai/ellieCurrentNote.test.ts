import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getEllieOpenNote, setEllieOpenNote, subscribeEllieOpenNote } from './ellieCurrentNote';

describe('ellieCurrentNote', () => {
  beforeEach(() => setEllieOpenNote(null));

  it('publie la note ouverte aux abonnés et la relit', () => {
    const listener = vi.fn();
    const off = subscribeEllieOpenNote(listener);
    setEllieOpenNote({ relPath: 'a/Note.md', name: 'Note' });
    expect(getEllieOpenNote()).toEqual({ relPath: 'a/Note.md', name: 'Note' });
    expect(listener).toHaveBeenCalledWith({ relPath: 'a/Note.md', name: 'Note' });
    off();
  });

  it('ne notifie pas si rien ne change, et notifie la fermeture (null)', () => {
    setEllieOpenNote({ relPath: 'x.md', name: 'x' });
    const listener = vi.fn();
    const off = subscribeEllieOpenNote(listener);
    setEllieOpenNote({ relPath: 'x.md', name: 'x' });
    expect(listener).not.toHaveBeenCalled();
    setEllieOpenNote(null);
    expect(listener).toHaveBeenCalledWith(null);
    off();
  });

  it('un abonné désinscrit n’est plus appelé', () => {
    const listener = vi.fn();
    subscribeEllieOpenNote(listener)();
    setEllieOpenNote({ relPath: 'y.md', name: 'y' });
    expect(listener).not.toHaveBeenCalled();
  });
});
