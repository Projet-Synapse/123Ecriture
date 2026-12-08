import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createLocalStorageSnapshots,
  createVaultTreeStore,
  explorerEmptyState,
  isSameTree,
  isValidTree,
  syncMayHaveChangedLocalFiles,
  type TreeSnapshot,
  type TreeSnapshotStorage,
} from './vaultTreeStore';

const note = (relPath: string, modifiedAt = 1): VaultTreeNode => ({
  type: 'note',
  relPath,
  name: relPath.replace(/\.mdx$/, ''),
  modifiedAt,
  kind: 'markdown',
});
const folder = (relPath: string, children: VaultTreeNode[]): VaultTreeNode => ({
  type: 'folder',
  relPath,
  name: relPath,
  children,
});

function memorySnapshots(initial: Record<string, VaultTreeNode[]> = {}) {
  const data = new Map<string, TreeSnapshot>(Object.entries(initial).map(([k, tree]) => [k, { tree }]));
  const storage: TreeSnapshotStorage = {
    load: (key) => data.get(key) ?? null,
    save: (key, snapshot) => void data.set(key, snapshot),
  };
  return { data, storage };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('isSameTree / isValidTree', () => {
  it('compare en profondeur (chemin, nom, date, enfants)', () => {
    const a = [folder('D', [note('D/a.mdx')]), note('b.mdx')];
    expect(isSameTree(a, [folder('D', [note('D/a.mdx')]), note('b.mdx')])).toBe(true);
    expect(isSameTree(a, [folder('D', [note('D/a.mdx', 2)]), note('b.mdx')])).toBe(false);
    expect(isSameTree(a, [folder('D', []), note('b.mdx')])).toBe(false);
    expect(isSameTree(a, [a[0]])).toBe(false);
  });

  it('rejette un arbre douteux', () => {
    expect(isValidTree([note('a.mdx')])).toBe(true);
    expect(isValidTree('x')).toBe(false);
    expect(isValidTree([{ type: 'note', relPath: 'a' }])).toBe(false);
    expect(isValidTree([{ type: 'folder', relPath: 'D', name: 'D' }])).toBe(false);
    expect(isValidTree([{ type: 'autre', relPath: 'a', name: 'a' }])).toBe(false);
  });
});

describe('explorerEmptyState — jamais « Aucune note » pendant un chargement', () => {
  it('chargement en cours (rien de connu) → loading', () => {
    expect(explorerEmptyState({ tree: [], status: 'empty' })).toBe('loading');
    expect(explorerEmptyState({ tree: [], status: 'snapshot' })).toBe('loading');
  });
  it('coffre lu et vide → empty', () => {
    expect(explorerEmptyState({ tree: [], status: 'ready' })).toBe('empty');
  });
  it('échec de lecture → error', () => {
    expect(explorerEmptyState({ tree: [], status: 'error' })).toBe('error');
  });
  it('arbre non vide : aucun message, quel que soit le statut', () => {
    for (const status of ['empty', 'snapshot', 'ready', 'error'] as const) {
      expect(explorerEmptyState({ tree: [note('a.mdx')], status })).toBeNull();
    }
  });
});

describe('vaultTreeStore — état par coffre', () => {
  it('coffre inconnu : vide, référence stable (useSyncExternalStore)', () => {
    const store = createVaultTreeStore();
    expect(store.getEntry('A').status).toBe('empty');
    expect(store.getEntry('A')).toBe(store.getEntry('A'));
    expect(store.getEntry(null).tree).toEqual([]);
  });

  it('affiche tout de suite le snapshot de la dernière session', () => {
    const snap = [note('a.mdx')];
    const store = createVaultTreeStore({ snapshots: memorySnapshots({ A: snap }).storage });
    expect(store.getEntry('A')).toMatchObject({ status: 'snapshot', tree: snap });
    expect(store.getEntry('B').status).toBe('empty');
  });

  it('un chargement publie l\'arbre réel et notifie les abonnés', async () => {
    const store = createVaultTreeStore();
    const listener = vi.fn();
    store.subscribe(listener);
    const tree = [note('a.mdx')];
    await store.load('A', async () => tree);
    expect(store.getEntry('A')).toMatchObject({ status: 'ready', tree });
    expect(listener).toHaveBeenCalled();
  });

  it('même contenu : référence conservée, aucun re-rendu', async () => {
    const store = createVaultTreeStore();
    const first = [note('a.mdx')];
    await store.load('A', async () => first);
    const entry = store.getEntry('A');
    const listener = vi.fn();
    store.subscribe(listener);
    await store.load('A', async () => [note('a.mdx')]);
    expect(store.getEntry('A')).toBe(entry);
    expect(store.getEntry('A').tree).toBe(first);
    expect(listener).not.toHaveBeenCalled();
  });

  it('snapshot réconcilié avec un arbre identique : garde l\'arbre, passe en ready', async () => {
    const snap = [note('a.mdx')];
    const store = createVaultTreeStore({ snapshots: memorySnapshots({ A: snap }).storage });
    await store.load('A', async () => [note('a.mdx')]);
    expect(store.getEntry('A').status).toBe('ready');
    expect(store.getEntry('A').tree).toBe(snap);
  });

  it('snapshot réconcilié avec un arbre différent : fichiers supprimés disparaissent', async () => {
    const store = createVaultTreeStore({ snapshots: memorySnapshots({ A: [note('a.mdx'), note('b.mdx')] }).storage });
    await store.load('A', async () => [note('a.mdx')]);
    expect(store.getEntry('A').tree.map((n) => n.relPath)).toEqual(['a.mdx']);
  });

  it('un coffre réellement vide est ready + vide (message « Aucune note » légitime)', async () => {
    const store = createVaultTreeStore();
    await store.load('A', async () => []);
    expect(explorerEmptyState(store.getEntry('A'))).toBe('empty');
  });

  it('les coffres sont isolés', async () => {
    const store = createVaultTreeStore();
    await store.load('A', async () => [note('a.mdx')]);
    expect(store.getEntry('B').tree).toEqual([]);
  });
});

describe('vaultTreeStore — chargements', () => {
  it('deux demandes simultanées : un seul parcours', async () => {
    const store = createVaultTreeStore();
    const d = deferred<VaultTreeNode[]>();
    const fetcher = vi.fn(() => d.promise);
    const p1 = store.load('A', fetcher);
    const p2 = store.ensureReady('A', fetcher);
    d.resolve([note('a.mdx')]);
    await Promise.all([p1, p2]);
    // La 2e demande arrive PENDANT le 1er parcours : une relecture à la suite
    // (le 1er a pu lire le disque avant l'action de l'appelant), jamais plus.
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(2);
    expect(store.getEntry('A').status).toBe('ready');
  });

  it('une demande pendant un parcours déclenche une relecture et attend le résultat à jour', async () => {
    const store = createVaultTreeStore();
    const first = deferred<VaultTreeNode[]>();
    const results = [first.promise, Promise.resolve([note('a.mdx'), note('nouvelle.mdx')])];
    const fetcher = vi.fn(() => results.shift()!);
    const p1 = store.load('A', fetcher);
    const p2 = store.load('A', fetcher);
    first.resolve([note('a.mdx')]);
    const [t1, t2] = await Promise.all([p1, p2]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(t1.map((n) => n.relPath)).toEqual(['a.mdx', 'nouvelle.mdx']);
    expect(t2).toBe(t1);
  });

  it('ensureReady : coffre déjà chargé → aucun parcours du disque', async () => {
    const store = createVaultTreeStore();
    await store.load('A', async () => [note('a.mdx')]);
    const fetcher = vi.fn(async () => [note('autre.mdx')]);
    const tree = await store.ensureReady('A', fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(tree.map((n) => n.relPath)).toEqual(['a.mdx']);
  });

  it('ensureReady : une relecture déjà en cours est attendue, pas doublée', async () => {
    const store = createVaultTreeStore();
    await store.load('A', async () => [note('a.mdx')]);
    const d = deferred<VaultTreeNode[]>();
    const reconcile = store.load('A', () => d.promise);
    const fetcher = vi.fn(async () => [note('autre.mdx')]);
    const waiting = store.ensureReady('A', fetcher);
    d.resolve([note('a.mdx'), note('b.mdx')]);
    await reconcile;
    expect((await waiting).map((n) => n.relPath)).toEqual(['a.mdx', 'b.mdx']);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('ensureReady : un snapshot n\'est PAS fiable → parcours', async () => {
    const store = createVaultTreeStore({ snapshots: memorySnapshots({ A: [note('vieux.mdx')] }).storage });
    const fetcher = vi.fn(async () => [note('neuf.mdx')]);
    const tree = await store.ensureReady('A', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(tree.map((n) => n.relPath)).toEqual(['neuf.mdx']);
  });

  it('échec sans rien de connu : statut error, l\'erreur remonte', async () => {
    const store = createVaultTreeStore();
    await expect(store.load('A', async () => Promise.reject(new Error('disque')))).rejects.toThrow('disque');
    expect(store.getEntry('A').status).toBe('error');
  });

  it('échec avec un snapshot : il reste affiché (rien n\'est effacé)', async () => {
    const snap = [note('a.mdx')];
    const store = createVaultTreeStore({ snapshots: memorySnapshots({ A: snap }).storage });
    await expect(store.load('A', async () => Promise.reject(new Error('x')))).rejects.toThrow();
    expect(store.getEntry('A').tree).toBe(snap);
    expect(store.getEntry('A').status).toBe('error');
    expect(explorerEmptyState(store.getEntry('A'))).toBeNull();
  });

  it('échec après un chargement réussi : l\'arbre et ready sont conservés', async () => {
    const store = createVaultTreeStore();
    await store.load('A', async () => [note('a.mdx')]);
    await expect(store.load('A', async () => Promise.reject(new Error('x')))).rejects.toThrow();
    expect(store.getEntry('A').status).toBe('ready');
    expect(store.getEntry('A').tree).toHaveLength(1);
  });

  it('un nouveau chargement est possible après un échec', async () => {
    const store = createVaultTreeStore();
    await expect(store.load('A', async () => Promise.reject(new Error('x')))).rejects.toThrow();
    await store.load('A', async () => [note('a.mdx')]);
    expect(store.getEntry('A').status).toBe('ready');
  });
});

describe('vaultTreeStore — snapshots persistés', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('écrit le snapshot après le chargement réel (différé), pas avant', async () => {
    const mem = memorySnapshots();
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 1000 });
    await store.load('A', async () => [note('a.mdx')]);
    expect(mem.data.has('A')).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(mem.data.get('A')?.tree).toHaveLength(1);
  });

  it('plusieurs mises à jour rapprochées : une seule écriture', async () => {
    const mem = memorySnapshots();
    const save = vi.spyOn(mem.storage, 'save');
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 1000 });
    await store.load('A', async () => [note('a.mdx')]);
    await store.load('A', async () => [note('a.mdx'), note('b.mdx')]);
    await store.load('A', async () => [note('a.mdx'), note('b.mdx'), note('c.mdx')]);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(mem.data.get('A')?.tree).toHaveLength(3);
  });

  it('un snapshot affiché mais jamais confirmé n\'est pas réécrit', () => {
    const mem = memorySnapshots({ A: [note('a.mdx')] });
    const save = vi.spyOn(mem.storage, 'save');
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 10 });
    store.getEntry('A');
    vi.advanceTimersByTime(100);
    expect(save).not.toHaveBeenCalled();
  });

  it('flushSnapshots écrit tout de suite', async () => {
    const mem = memorySnapshots();
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 60_000 });
    await store.load('A', async () => [note('a.mdx')]);
    store.flushSnapshots();
    expect(mem.data.has('A')).toBe(true);
  });
});

describe('vaultTreeStore — dépliage (#287)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('le dépliage du snapshot est disponible dès le premier rendu (pas de « tout déplié »)', () => {
    const mem = memorySnapshots();
    mem.data.set('A', { tree: [folder('D', [note('D/a.mdx')])], collapsed: ['D'], collapsedMode: 'last' });
    const store = createVaultTreeStore({ snapshots: mem.storage });
    expect([...(store.getEntry('A').collapsed ?? [])]).toEqual(['D']);
    expect(store.getEntry('A').collapsedMode).toBe('last');
  });

  it('le dépliage est écrit avec l\'arbre dans le snapshot', async () => {
    const mem = memorySnapshots();
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 100 });
    await store.load('A', async () => [folder('D', [note('D/a.mdx')])]);
    store.setCollapsed('A', new Set(['D']), 'last');
    vi.advanceTimersByTime(100);
    expect(mem.data.get('A')).toMatchObject({ collapsed: ['D'], collapsedMode: 'last' });
  });

  it('un dépliage mémorisé sans arbre connu n\'écrit aucun snapshot vide', () => {
    const mem = memorySnapshots();
    const store = createVaultTreeStore({ snapshots: mem.storage, persistDelayMs: 100 });
    store.setCollapsed('A', new Set(['D']), 'last');
    vi.advanceTimersByTime(100);
    expect(mem.data.has('A')).toBe(false);
  });

  it('mémorise la dernière vue de dépliage par coffre, sans notifier', () => {
    const store = createVaultTreeStore();
    const listener = vi.fn();
    store.subscribe(listener);
    const collapsed = new Set(['D']);
    store.setCollapsed('A', collapsed, 'last');
    expect(store.getEntry('A').collapsed).toBe(collapsed);
    expect(store.getEntry('A').collapsedMode).toBe('last');
    expect(store.getEntry('B').collapsed).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it('le dépliage survit à un rechargement de l\'arbre', async () => {
    const store = createVaultTreeStore();
    store.setCollapsed('A', new Set(['D']), 'last');
    await store.load('A', async () => [folder('D', [note('D/a.mdx')])]);
    expect([...(store.getEntry('A').collapsed ?? [])]).toEqual(['D']);
  });
});

describe('createLocalStorageSnapshots', () => {
  function fakeStorage() {
    const data = new Map<string, string>();
    return {
      data,
      api: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      },
    };
  }

  it('aller-retour', () => {
    const { api } = fakeStorage();
    const snaps = createLocalStorageSnapshots(api)!;
    const tree = [folder('D', [note('D/a.mdx')])];
    snaps.save('C:/coffre', { tree });
    expect(snaps.load('C:/coffre')).toEqual({ tree, collapsed: undefined, collapsedMode: undefined });
    expect(snaps.load('autre')).toBeNull();
  });

  it('aller-retour avec la vue de dépliage', () => {
    const { api } = fakeStorage();
    const snaps = createLocalStorageSnapshots(api)!;
    const tree = [folder('D', [note('D/a.mdx')])];
    snaps.save('A', { tree, collapsed: ['D'], collapsedMode: 'last' });
    expect(snaps.load('A')).toEqual({ tree, collapsed: ['D'], collapsedMode: 'last' });
  });

  it('ignore un snapshot corrompu, d\'une autre version ou vide', () => {
    const { api, data } = fakeStorage();
    const snaps = createLocalStorageSnapshots(api)!;
    data.set('123ecriture.vaultTree.v1:A', '{pas du json');
    data.set('123ecriture.vaultTree.v1:B', JSON.stringify({ v: 2, tree: [] }));
    data.set('123ecriture.vaultTree.v1:C', JSON.stringify({ v: 1, tree: [{ type: 'note' }] }));
    data.set('123ecriture.vaultTree.v1:D', JSON.stringify({ v: 1, tree: [] }));
    for (const key of ['A', 'B', 'C', 'D']) expect(snaps.load(key)).toBeNull();
  });

  it('un stockage plein ne casse rien', () => {
    const snaps = createLocalStorageSnapshots({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    })!;
    expect(() => snaps.save('A', { tree: [note('a.mdx')] })).not.toThrow();
  });

  it('sans stockage (Android natif) : pas de snapshot, pas d\'erreur', () => {
    expect(createLocalStorageSnapshots(undefined)).toBeUndefined();
  });
});

describe('syncMayHaveChangedLocalFiles', () => {
  const none = { pulled: 0, deleted: 0, modifications: 0, trashed: 0, conflicts: 0 };
  it('cycle sans effet local : aucune relecture', () => {
    expect(syncMayHaveChangedLocalFiles(none)).toBe(false);
  });
  it('fichiers reçus, modifiés, supprimés ou en conflit : relecture', () => {
    expect(syncMayHaveChangedLocalFiles({ ...none, pulled: 1 })).toBe(true);
    expect(syncMayHaveChangedLocalFiles({ ...none, received: 2 })).toBe(true);
    expect(syncMayHaveChangedLocalFiles({ ...none, deleted: 1 })).toBe(true);
    expect(syncMayHaveChangedLocalFiles({ ...none, modifications: 1 })).toBe(true);
    expect(syncMayHaveChangedLocalFiles({ ...none, trashed: 1 })).toBe(true);
    expect(syncMayHaveChangedLocalFiles({ ...none, conflicts: 1 })).toBe(true);
  });
  it('synchro en pause : rien n\'a bougé', () => {
    expect(syncMayHaveChangedLocalFiles({ ...none, pulled: 3, paused: { reason: 'x' } })).toBe(false);
  });
});
