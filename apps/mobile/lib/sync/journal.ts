// ✒️ 123ECRITURE — lib/sync/journal.ts — journal de synchronisation lisible
//////////////////////////////////////////////////////////////////////////////
//
// L'équivalent du « journal des synchronisations » d'Obsidian Sync : chaque
// cycle, envoi, réception, suppression, conflit, erreur et pause y laisse
// une entrée lisible, racontée pour l'utilisatrice. Stockage :
// `.123ecriture/sync-journal.json` DANS le coffre actif (dossier caché,
// jamais synchronisé — chaque appareil voit donc SON journal, comme
// Obsidian). Lecture par l'écran Paramètres → Journal, qui se rafraîchit
// périodiquement pour un rendu « en direct ».
//
// Invariants du fichier :
//   • Historique borné (SYNC_JOURNAL_MAX entrées, les plus récentes) pour
//     que le fichier ne croisse pas sans fin — tout en restant généreux
//     pour un cycle de masse (une rafale de suppressions produit N entrées
//     d'un coup).
//   • Pur et testé : la réduction (bornage) et les libellés vivent ici —
//     le moteur (syncEngine.ts) se contente d'appeler appendJournal().
//   • Le journal raconte le CHANGEMENT (caractères ajoutés/supprimés via
//     changeStats.ts) et les gestes reconnaissables (« Corbeille : … »),
//     pas des cycles techniques à vide.
//
// SOMMAIRE :
//   1. Les types et le bornage (SyncJournalEntryType, SYNC_JOURNAL_MAX, capJournalEntries, makeJournalEntry)
//   2. Le libellé humain d'une entrée (journalEntryLabel)
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Les types et le bornage (SyncJournalEntryType, SYNC_JOURNAL_MAX, capJournalEntries, makeJournalEntry) ///////////

export type SyncJournalEntryType =
  | 'cycle-start'
  | 'cycle-end'
  | 'push'
  // Le journal raconte le CHANGEMENT — nombre de caractères
  // ajoutés/supprimés et total, calculés par comparaison avec la version
  // distante précédente (voir changeStats.ts).
  | 'modification'
  | 'modification-reçue'
  // Le push d'un chemin `.trash/…` est le CONTINU d'un déplacement en
  // corbeille (la corbeille est synchronisée) — il se raconte « Corbeille :
  // … », pas « Modifié : … », sinon le même geste se lit « supprimé PUIS
  // modifié ».
  | 'corbeille'
  | 'pull'
  | 'delete'
  | 'conflict'
  | 'error'
  | 'pause'
  | 'resume'
  // La SYNCHRO elle-même passe en pause / reprend (≠ 'pause'/'resume' =
  // surveillance du dossier pendant un cycle). `reason` = SyncPauseKind.
  | 'sync-pause'
  | 'sync-resume'
  | 'restore'
  | 'info'
  // Étapes progressives d'un cycle (façon Obsidian Sync : lisible en direct)
  | 'connexion'
  | 'upload-start'
  | 'upload-end'
  | 'download-start'
  | 'download-end';

export type SyncJournalEntry = {
  t: string;
  type: SyncJournalEntryType;
  path?: string;
  detail?: string;
  // Raison machine d'une entrée 'sync-pause' (voir syncPause.ts).
  reason?: string;
};

// Généreuses pour un cycle de masse (une rafale de suppressions produit
// N entrées d'un coup), bornées pour ne jamais dépasser quelques centaines
// de Ko sur disque.
export const SYNC_JOURNAL_MAX = 800;

export type SyncJournal = { entries: SyncJournalEntry[] };

// Garde les SYNC_JOURNAL_MAX entrées les plus récentes (les nouvelles
// arrivent en fin de tableau).
export function capJournalEntries(entries: SyncJournalEntry[]): SyncJournalEntry[] {
  return entries.length > SYNC_JOURNAL_MAX ? entries.slice(entries.length - SYNC_JOURNAL_MAX) : entries;
}

export function makeJournalEntry(
  type: SyncJournalEntryType,
  options: { path?: string; detail?: string } = {},
  now: () => Date = () => new Date(),
): SyncJournalEntry {
  const entry: SyncJournalEntry = { t: now().toISOString(), type };
  if (options.path) entry.path = options.path;
  if (options.detail) entry.detail = options.detail;
  return entry;
}

//////// 2. Le libellé humain d'une entrée (journalEntryLabel) ///////////

// Libellé humain d'une entrée — utilisé tel quel par l'UI du journal.
// Les étapes réseau parlent comme Obsidian Sync : « Connexion au serveur »,
// « Upload en cours », « Upload terminé » — progressif et sans jargon : le
// journal raconte ce qui se passe, il n'égrene pas des cycles techniques
// à vide.
export function journalEntryLabel(entry: SyncJournalEntry): string {
  switch (entry.type) {
    case 'cycle-start':
    case 'connexion':
      return 'Connexion au serveur…';
    case 'upload-start':
      return `Upload en cours… (${entry.detail ?? ''})`;
    case 'upload-end':
      return `Upload terminé (${entry.detail ?? ''})`;
    case 'download-start':
      return `Téléchargement en cours… (${entry.detail ?? ''})`;
    case 'download-end':
      return `Téléchargement terminé (${entry.detail ?? ''})`;
    case 'cycle-end':
      return `Synchronisé — ${entry.detail ?? ''}`.trim();
    case 'push':
      return `Envoyé : ${entry.path ?? ''}`;
    case 'modification':
      return `Modifié : ${entry.path ?? ''}${entry.detail ? ` — ${entry.detail}` : ''}`;
    case 'corbeille':
      return `Corbeille : ${entry.path ?? ''}${entry.detail ? ` — ${entry.detail}` : ''}`;
    case 'pull':
      return `Reçu : ${entry.path ?? ''}`;
    case 'modification-reçue':
      return `Modifiée (reçue d'un autre appareil) : ${entry.path ?? ''}${entry.detail ? ` — ${entry.detail}` : ''}`;
    case 'delete':
      return `Supprimé : ${entry.path ?? ''}${entry.detail ? ` (${entry.detail})` : ''}`;
    case 'conflict':
      return `Conflit : ${entry.path ?? ''}${entry.detail ? ` — ${entry.detail}` : ''}`;
    case 'error':
      return `Erreur : ${entry.detail ?? entry.path ?? ''}`;
    case 'pause':
      return 'Surveillance en pause (cycle en cours)';
    case 'resume':
      return 'Surveillance reprise';
    case 'sync-pause':
      return `Synchro EN PAUSE — ${entry.detail ?? ''}`.trim();
    case 'sync-resume':
      return `Synchro reprise${entry.detail ? ` — ${entry.detail}` : ''}`;
    case 'restore':
      return `Restauré : ${entry.path ?? ''}`;
    case 'info':
      return entry.detail ?? '';
  }
}

//////// 3. Journal allégé : cycles à vide et alertes répétées ///////////

// Messages d'état « info » que le moteur peut réécrire à chaque cycle tant
// qu'une situation persiste (garde-fou de suppression massive, plan des
// dossiers, accents, édition différée…). Ils ne sont réécrits que lorsqu'ils
// apparaissent ou que leur contenu change. Chaque famille a une clé : la
// dernière entrée écrite de cette famille sert de référence.
const REPEATABLE_INFO_FAMILIES: { key: string; pattern: RegExp }[] = [
  { key: 'garde-fou', pattern: /^Garde-fou : / },
  { key: 'dossiers', pattern: /^Dossiers : / },
  { key: 'accents', pattern: /^Accents \(graphies Unicode/ },
  { key: 'edition', pattern: /fichier\(s\) en cours d'édition — synchronisation différée/ },
  { key: 'retenues', pattern: /suppression\(s\) retenue\(s\)/ },
  { key: 'lecture-seule', pattern: /^Coffre partagé en lecture seule/ },
  { key: 'dossiers-illisibles', pattern: /^Dossiers locaux illisibles/ },
  { key: 'differe', pattern: /^(pull|conflit) différé/ },
];

export function repeatableJournalFamily(entry: SyncJournalEntry): string | null {
  if (entry.type !== 'info' || !entry.detail) return null;
  const family = REPEATABLE_INFO_FAMILIES.find((f) => f.pattern.test(entry.detail as string));
  if (!family) return null;
  // Les reports différés portent sur UN fichier : un fichier différent est
  // une autre information.
  return family.key === 'differe' ? family.key + ':' + (entry.path ?? '') : family.key;
}

function sameJournalContent(a: SyncJournalEntry, b: SyncJournalEntry): boolean {
  return (a.path ?? '') === (b.path ?? '') && (a.detail ?? '') === (b.detail ?? '');
}

// Types qui racontent une action réelle du cycle.
const ACTIVITY_TYPES = new Set<SyncJournalEntryType>([
  'push',
  'modification',
  'modification-reçue',
  'corbeille',
  'pull',
  'delete',
  'conflict',
  'error',
  'restore',
  'upload-start',
  'upload-end',
  'download-start',
  'download-end',
]);

export type CycleJournalPlan = {
  // true : retirer ce que ce cycle a écrit dès son début (la « Connexion au
  // serveur ») avant d'ajouter append.
  dropCycleStart: boolean;
  // Entrées du cycle à ajouter au journal persisté (hors « connexion »,
  // déjà écrite au début du cycle).
  append: SyncJournalEntry[];
};

// Décide ce qu'un cycle terminé laisse dans le journal.
//   • history : journal persisté AVANT le début du cycle (référence des
//     messages répétés — jamais modifié).
//   • cycleEntries : entrées accumulées par le cycle (connexion éventuelle
//     en tête, « cycle-end » en fin).
//   • activity : le cycle a fait quelque chose (compteurs, actions de
//     dossiers non journalisées…).
// Un cycle sans activité ni message nouveau ne laisse RIEN. Un message
// répété identique au dernier écrit de sa famille est omis ; s'il change,
// ou s'il revient après un autre message de sa famille (ex. « alerte
// levée »), il est écrit. Les erreurs et actions réelles ne sont jamais
// omises.
export function planCycleJournalEntries(
  history: SyncJournalEntry[],
  cycleEntries: SyncJournalEntry[],
  activity: boolean,
): CycleJournalPlan {
  const first = cycleEntries[0]?.type;
  const body = first === 'connexion' || first === 'cycle-start' ? cycleEntries.slice(1) : cycleEntries;
  const lastByFamily = new Map<string, SyncJournalEntry>();
  for (const entry of history) {
    const family = repeatableJournalFamily(entry);
    if (family) lastByFamily.set(family, entry);
  }
  const kept: SyncJournalEntry[] = [];
  let cycleEnd: SyncJournalEntry | null = null;
  let hasActivity = activity;
  for (const entry of body) {
    if (entry.type === 'cycle-end') {
      cycleEnd = entry;
      continue;
    }
    if (ACTIVITY_TYPES.has(entry.type)) hasActivity = true;
    const family = repeatableJournalFamily(entry);
    if (family) {
      const previous = lastByFamily.get(family);
      if (previous && sameJournalContent(previous, entry)) continue;
      lastByFamily.set(family, entry);
      kept.push(entry);
      continue;
    }
    // Autre information (migration, état reconstruit…) : événement ponctuel.
    if (entry.type === 'info') hasActivity = true;
    kept.push(entry);
  }
  if (hasActivity) {
    return { dropCycleStart: false, append: cycleEnd ? [...kept, cycleEnd] : kept };
  }
  // Sans activité : pas de « Synchronisé — 0 … », seulement les messages
  // répétés qui viennent d'apparaître ou de changer.
  return { dropCycleStart: true, append: kept };
}
