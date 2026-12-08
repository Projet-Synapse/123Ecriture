// ✒️ 123ECRITURE — lib/notes/vaultTreeStore.ts — l'arborescence du coffre, gardée en mémoire pour toute l'app
//////////////////////////////////////////////////////////////////////////////
//
// Magasin PARTAGÉ (module, hors React) de l'arborescence de chaque coffre.
// Avant : NotesScreen gardait `tree` dans un useState local. Or App.tsx ne
// monte QU'UN écran à la fois — changer de section (Notes → Graphique →
// Notes) démontait NotesScreen, perdait l'arbre, et le remontage repartait
// d'une liste vide + un parcours complet du disque : le message « Aucune note
// pour l'instant » s'affichait le temps du scan, alors que le coffre est
// local et devrait apparaître instantanément.
//
// Ici l'arbre vit au niveau de l'app : chargé UNE fois, mis à jour par les
// rafraîchissements (focus fenêtre, fin du parcours natif, synchro qui a
// rapatrié des fichiers, actions de l'utilisatrice), affiché tel quel dès
// qu'un écran se monte.
//
// Invariants du fichier :
//   • Lecture seule vis-à-vis du coffre : ce module ne lit ni n'écrit aucun
//     fichier du coffre, ne touche pas à la synchro (qui a son propre
//     parcours) ni à la suppression. Il ne fait que MÉMORISER ce que
//     `vault.listTree()` renvoie.
//   • Quatre états par coffre : 'empty' (rien de connu, chargement en
//     cours), 'snapshot' (arbre de la dernière session affiché, réconciliation
//     en cours), 'ready' (arbre réel chargé), 'error' (dernier chargement
//     échoué). Le message « coffre vide » n'est légitime qu'en 'ready'.
//   • Le snapshot (dernière session : arbre + vue de dépliage) n'est JAMAIS une vérité : il sert
//     uniquement à afficher quelque chose tout de suite ; l'état reste
//     'snapshot' tant que le vrai parcours n'a pas répondu, et aucune
//     décision (restauration des onglets, ouverture par défaut) ne s'appuie
//     dessus — voir ensureReady().
//   • Jamais d'attente de Supabase : rien ici ne dépend de la synchro.
//   • Une réponse identique à l'arbre déjà connu CONSERVE la référence
//     précédente : pas de re-rendu ni d'effet relancé pour rien.
//   • Un chargement en cours + une nouvelle demande (ex. après un
//     renommage) = UN chargement de plus à la suite (le premier a pu lire le
//     disque avant l'action) ; les appelants attendent le résultat à jour.
//
// SOMMAIRE :
//   1. Types
//   2. Comparaison et validation d'arbres
//   3. Snapshots persistés (localStorage desktop/web)
//   4. Le magasin
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Types ////////////////////////////////////////////////////////////

export type VaultTreeStatus = 'empty' | 'snapshot' | 'ready' | 'error';

export type VaultTreeEntry = {
  tree: VaultTreeNode[];
  status: VaultTreeStatus;
  // Replis de dossiers de la DERNIÈRE vue de l'explorateur (état d'écran) :
  // gardés ici pour qu'un remontage affiche tout de suite le même dépliage,
  // sans repasser par « tout déplié » le temps de relire les préférences
  // (#287). null = jamais enregistré pour ce coffre.
  collapsed: ReadonlySet<string> | null;
  // Mode d'ouverture des dossiers avec lequel `collapsed` a été calculé.
  collapsedMode: string | null;
};

// Ce qu'on garde d'une session à l'autre : l'arbre ET la vue de dépliage
// (sinon, au démarrage, l'arbre s'afficherait « tout déplié » puis se
// replierait une fois les préférences relues).
export type TreeSnapshot = {
  tree: VaultTreeNode[];
  collapsed?: string[];
  collapsedMode?: string;
};

// Stockage SYNCHRONE d'un snapshot (clé = identifiant du coffre).
export type TreeSnapshotStorage = {
  load: (vaultKey: string) => TreeSnapshot | null;
  save: (vaultKey: string, snapshot: TreeSnapshot) => void;
};

export type Fetcher = () => Promise<VaultTreeNode[]>;

const EMPTY_ENTRY: VaultTreeEntry = Object.freeze({
  tree: [] as VaultTreeNode[],
  status: 'empty' as VaultTreeStatus,
  collapsed: null,
  collapsedMode: null,
});

//////// 2. Comparaison et validation d'arbres ////////////////////////////////

export function isSameTree(a: VaultTreeNode[], b: VaultTreeNode[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.type !== y.type || x.relPath !== y.relPath || x.name !== y.name) return false;
    if (x.type === 'note' && y.type === 'note') {
      if (x.kind !== y.kind || x.modifiedAt !== y.modifiedAt) return false;
    } else if (x.type === 'folder' && y.type === 'folder') {
      if (!isSameTree(x.children, y.children)) return false;
    }
  }
  return true;
}

// Un snapshot corrompu (ancienne version, JSON tronqué) ne doit jamais
// planter l'explorateur : tout nœud douteux invalide TOUT le snapshot.
export function isValidTree(value: unknown): value is VaultTreeNode[] {
  if (!Array.isArray(value)) return false;
  for (const node of value) {
    if (!node || typeof node !== 'object') return false;
    const n = node as Record<string, unknown>;
    if (typeof n.relPath !== 'string' || typeof n.name !== 'string') return false;
    if (n.type === 'folder') {
      if (!isValidTree(n.children)) return false;
    } else if (n.type === 'note') {
      if (typeof n.kind !== 'string' || typeof n.modifiedAt !== 'number') return false;
    } else {
      return false;
    }
  }
  return true;
}

// Que montrer sous l'arbre quand il est vide ? null = rien (l'arbre a des
// lignes). Le message « coffre vide » n'est JAMAIS affiché tant que le coffre
// n'a pas été lu : un snapshot vide ou une lecture en cours donne « loading ».
export type ExplorerEmptyState = 'loading' | 'error' | 'empty' | null;

export function explorerEmptyState(entry: Pick<VaultTreeEntry, 'tree' | 'status'>): ExplorerEmptyState {
  if (entry.tree.length > 0) return null;
  if (entry.status === 'ready') return 'empty';
  if (entry.status === 'error') return 'error';
  return 'loading';
}

// Un cycle de synchro a-t-il pu changer les fichiers LOCAUX (nouveau, modifié,
// supprimé, conflit, corbeille) ? Alors l'arbre est relu. Un cycle sans effet
// local, ou non exécuté (synchro en pause), ne coûte aucune relecture.
export function syncMayHaveChangedLocalFiles(summary: {
  pulled: number;
  received?: number;
  deleted: number;
  modifications: number;
  trashed: number;
  conflicts: number;
  paused?: unknown;
}): boolean {
  if (summary.paused) return false;
  return (
    summary.pulled + (summary.received ?? 0) + summary.deleted + summary.modifications + summary.trashed + summary.conflicts >
    0
  );
}

//////// 3. Snapshots persistés (localStorage desktop/web) ///////////////////

const SNAPSHOT_PREFIX = '123ecriture.vaultTree.v1:';
const SNAPSHOT_MAX_CHARS = 3_000_000;

type StringStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Desktop (Electron) et web : le renderer a un localStorage, lu de façon
// SYNCHRONE — l'arbre de la dernière session est donc là dès le premier rendu.
// Android natif n'en a pas : l'adaptateur VaultFs garde déjà un cache d'index
// persisté (nativeVaultFsAdapter.ts) et renvoie l'arbre sans parcours SAF.
export function createLocalStorageSnapshots(storage: StringStorage | undefined): TreeSnapshotStorage | undefined {
  if (!storage) return undefined;
  return {
    load: (vaultKey) => {
      try {
        const raw = storage.getItem(SNAPSHOT_PREFIX + vaultKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { v?: number; tree?: unknown; collapsed?: unknown; collapsedMode?: unknown };
        if (parsed.v !== 1 || !isValidTree(parsed.tree) || parsed.tree.length === 0) return null;
        const collapsed =
          Array.isArray(parsed.collapsed) && parsed.collapsed.every((p) => typeof p === 'string')
            ? (parsed.collapsed as string[])
            : undefined;
        return {
          tree: parsed.tree,
          collapsed,
          collapsedMode: collapsed && typeof parsed.collapsedMode === 'string' ? parsed.collapsedMode : undefined,
        };
      } catch {
        return null;
      }
    },
    save: (vaultKey, snapshot) => {
      try {
        const raw = JSON.stringify({ v: 1, savedAt: Date.now(), ...snapshot });
        // Quota : un énorme coffre ne remplit pas le stockage de l'app ; on
        // retire plutôt un snapshot périmé que d'en garder un faux.
        if (raw.length > SNAPSHOT_MAX_CHARS) storage.removeItem(SNAPSHOT_PREFIX + vaultKey);
        else storage.setItem(SNAPSHOT_PREFIX + vaultKey, raw);
      } catch {
        /* quota / stockage indisponible : le snapshot est facultatif */
      }
    },
  };
}

//////// 4. Le magasin ///////////////////////////////////////////////////////

type Job = { again: boolean; fetcher: Fetcher; promise: Promise<VaultTreeNode[]> };

export function createVaultTreeStore(options: { snapshots?: TreeSnapshotStorage; persistDelayMs?: number } = {}) {
  const { snapshots, persistDelayMs = 1000 } = options;
  const entries = new Map<string, VaultTreeEntry>();
  const listeners = new Set<() => void>();
  const jobs = new Map<string, Job>();
  const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function emit(): void {
    for (const fn of [...listeners]) fn();
  }

  // Un arbre confirmé par le disque (ou, à défaut, un snapshot non vide dont
  // on met à jour le dépliage) est écrit ; jamais un arbre vide jamais lu.
  function writeSnapshot(key: string): void {
    const entry = entries.get(key);
    if (!snapshots || !entry) return;
    if (entry.status !== 'ready' && entry.tree.length === 0) return;
    snapshots.save(key, {
      tree: entry.tree,
      collapsed: entry.collapsed ? [...entry.collapsed] : undefined,
      collapsedMode: entry.collapsed && entry.collapsedMode ? entry.collapsedMode : undefined,
    });
  }

  function schedulePersist(key: string): void {
    if (!snapshots) return;
    const run = () => {
      persistTimers.delete(key);
      writeSnapshot(key);
    };
    if (persistDelayMs <= 0) return run();
    const previous = persistTimers.get(key);
    if (previous) clearTimeout(previous);
    persistTimers.set(key, setTimeout(run, persistDelayMs));
  }

  // Lecture paresseuse : le premier accès à un coffre tente son snapshot.
  // Idempotent (le résultat est mémorisé), donc sûr dans un getSnapshot de
  // useSyncExternalStore.
  function getEntry(key: string | null | undefined): VaultTreeEntry {
    if (!key) return EMPTY_ENTRY;
    let entry = entries.get(key);
    if (!entry) {
      const snap = snapshots?.load(key) ?? null;
      entry = snap
        ? {
            ...EMPTY_ENTRY,
            tree: snap.tree,
            status: 'snapshot',
            collapsed: snap.collapsed ? new Set(snap.collapsed) : null,
            collapsedMode: snap.collapsed ? (snap.collapsedMode ?? null) : null,
          }
        : { ...EMPTY_ENTRY };
      entries.set(key, entry);
    }
    return entry;
  }

  function patch(key: string, next: Partial<VaultTreeEntry>): void {
    entries.set(key, { ...getEntry(key), ...next });
    emit();
  }

  function setTree(key: string, tree: VaultTreeNode[]): void {
    const current = getEntry(key);
    const same = isSameTree(current.tree, tree);
    // Même contenu : on garde la référence (pas de re-rendu), on ne change que
    // le statut (snapshot/erreur → ready).
    const nextTree = same ? current.tree : tree;
    if (same && current.status === 'ready') return;
    patch(key, { tree: nextTree, status: 'ready' });
    schedulePersist(key);
  }

  function load(key: string, fetcher: Fetcher): Promise<VaultTreeNode[]> {
    const running = jobs.get(key);
    if (running) {
      running.again = true;
      running.fetcher = fetcher;
      return running.promise;
    }
    const job: Job = { again: false, fetcher, promise: Promise.resolve([]) };
    job.promise = (async () => {
      try {
        let tree: VaultTreeNode[];
        do {
          job.again = false;
          tree = await job.fetcher();
        } while (job.again);
        setTree(key, tree);
        return getEntry(key).tree;
      } catch (error) {
        // Un échec n'efface RIEN : l'arbre déjà affiché (snapshot ou réel)
        // reste ; seul un coffre sans aucune donnée passe en 'error'.
        const current = getEntry(key);
        if (current.status !== 'ready') patch(key, { status: 'error' });
        throw error;
      } finally {
        jobs.delete(key);
      }
    })();
    jobs.set(key, job);
    return job.promise;
  }

  return {
    getEntry,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setTree,
    load,
    // Arbre FIABLE (jamais un snapshot) : déjà chargé et aucune relecture en
    // cours → renvoyé tel quel, sans toucher au disque ; sinon on attend la
    // relecture en cours, ou on en lance une. C'est ce que
    // lisent la restauration des onglets et l'ouverture par défaut.
    ensureReady(key: string, fetcher: Fetcher): Promise<VaultTreeNode[]> {
      // Une relecture déjà en route (réconciliation au démarrage / au
      // changement de coffre) : on l'attend plutôt que d'en lancer une autre.
      const running = jobs.get(key);
      if (running) return running.promise;
      const entry = getEntry(key);
      if (entry.status === 'ready') return Promise.resolve(entry.tree);
      return load(key, fetcher);
    },
    setCollapsed(key: string, collapsed: ReadonlySet<string>, mode: string): void {
      const current = getEntry(key);
      if (current.collapsed === collapsed && current.collapsedMode === mode) return;
      // Pas d'emit : l'état d'écran n'est lu qu'au montage (useState initial),
      // personne ne doit se re-rendre quand il change.
      entries.set(key, { ...current, collapsed, collapsedMode: mode });
      schedulePersist(key);
    },
    // Écrit tout de suite le snapshot en attente (fermeture de l'app, tests).
    flushSnapshots(): void {
      for (const [key, timer] of [...persistTimers]) {
        clearTimeout(timer);
        persistTimers.delete(key);
        writeSnapshot(key);
      }
    },
  };
}

export type VaultTreeStore = ReturnType<typeof createVaultTreeStore>;

// Singleton de l'app.
function safeLocalStorage(): StringStorage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage as StringStorage) : undefined;
  } catch {
    return undefined; // accès refusé (SecurityError) : pas de snapshot, rien de plus
  }
}

export const vaultTreeStore: VaultTreeStore = createVaultTreeStore({
  snapshots: createLocalStorageSnapshots(safeLocalStorage()),
});
