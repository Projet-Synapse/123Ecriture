import { describe, expect, it, vi } from 'vitest';

import { FeatureBoundary } from './FeatureBoundary';

describe('FeatureBoundary', () => {
  it('passe en échec sur une erreur et se réarme quand resetKey change', () => {
    expect(FeatureBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    expect(FeatureBoundary.getDerivedStateFromProps({ name: 'x', resetKey: 'B.md' }, { failed: true, resetKey: 'A.md' })).toEqual({ failed: false, resetKey: 'B.md' });
    expect(FeatureBoundary.getDerivedStateFromProps({ name: 'x', resetKey: 'A.md' }, { failed: true, resetKey: 'A.md' })).toBeNull();
  });

  it('affiche le repli (ou rien) une fois en échec, et journalise', () => {
    const b = new FeatureBoundary({ name: 'test', children: 'contenu', fallback: 'repli' });
    expect(b.render()).toBe('contenu');
    b.state = { failed: true, resetKey: undefined };
    expect(b.render()).toBe('repli');
    const quiet = new FeatureBoundary({ name: 'test', children: 'contenu' });
    quiet.state = { failed: true, resetKey: undefined };
    expect(quiet.render()).toBeNull();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    b.componentDidCatch(new Error('boum'));
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});
