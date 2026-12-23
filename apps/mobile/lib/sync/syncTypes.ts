// ✒️ 123ECRITURE — lib/sync/syncTypes.ts — les types partagés du moteur de synchronisation
import type { RemoteVaultDevice } from './devices';
//
// Les types que PLUSIEURS modules du dossier partagent (moteur, cloud,
// appareils, interface). Un type vit ici dès que deux fichiers en ont
// besoin — jamais dupliqué.
//
// SOMMAIRE :
//   1. Le résumé d'un cycle
//   2. Le résumé d'un coffre distant
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Le résumé d'un cycle ///////////////////////////////////////////

export type SyncSummary = {
  pushed: number;
  pulled: number;
  // Fichiers supprimés comptés ce cycle : suppressions LOCALES propagées au
  // cloud (pierres tombales) + suppressions DISTANTES appliquées ici.
  deleted: number;
  // Pushes dont le chemin vit sous `.trash/` — le continu d'un déplacement
  // en corbeille. Comptés À PART (ni « envoyé(s) » ni « modifié(s) ») pour
  // que le résumé ne compte pas deux fois le même geste.
  trashed: number;
  // v0.4.89 : les fichiers modifiés à l'extérieur
  // et reçus — annoncés « modification », jamais « reçu ».
  modifications: number;
  // Fichiers NOUVEAUX reçus d'un autre appareil (absents ici avant le
  // cycle, hors métadonnées .123ecriture/ et corbeille) — bulle « N
  // nouveaux fichiers synchronisés ». Optionnel : 0 si absent.
  received?: number;
  conflicts: number;
  errors: string[];
  // Fichiers différés (« en cours d'édition ») : instant (ms) où le
  // dernier redevient silencieux — l'appelant relance alors un cycle,
  // sinon une modif de tâches/préférences attend un déclencheur externe.
  retryAfterMs?: number;
  // Suppressions venues d'un autre appareil EN ATTENTE DE VALIDATION ici
  // (fichiers conservés) — badge de l'indicateur de synchro.
  pendingRemoteDeletions?: number;
  // Cycle NON exécuté parce que la synchro est EN PAUSE (désactivée, pause
  // après mise à jour, Wi-Fi uniquement, disjoncteur, verrou à distance…).
  // Avant : un résumé vide sans erreur → l'indicateur affichait « À jour »
  // alors que rien n'était synchronisé. Voir syncPause.ts.
  paused?: { reason: SyncPauseReason; detail: string };
  // Modifications locales non envoyées parce que le coffre partagé est en mode Lecteur.
  readOnlyBlockedPushes?: number;
};

export type SyncPauseReason =
  | 'not-linked'
  | 'disabled'
  | 'vault-disabled'
  | 'after-update'
  | 'wifi-only'
  | 'no-local-vault'
  | 'circuit-breaker'
  | 'device-locked';

// État de synchro par coffre : ensemble des fichiers présents à la fin du
// dernier cycle réussi (rel_path -> hash de contenu), persisté DANS le

//////// 2. Le résumé d'un coffre distant //////////////////////////////////

// Coffres distants du compte connecté — lecture seule, pour lister ce qui
// existe déjà côté cloud (Paramètres → « Coffres distants ») : s'y connecter
// depuis un nouvel appareil, ou y raccrocher un coffre local dont le dossier
// a été recréé, sans créer de doublon. RLS côté serveur : on ne reçoit que
// ses propres lignes, pas de filtre owner_id à dupliquer ici. `local_vault_id`
// reste l'identité du dossier CRÉATEUR (informatif) — la référence distante
// utilisée par la sync vit dans le registre local de chaque machine.
// `devices` : appareils ayant synchronisé ce coffre (table vault_devices),
// du plus récemment vu au plus ancien — la carte « Coffres distants »
// affiche « qui » est connecté et quand.
// `createdByDevice` : appareil CRÉATEUR du coffre — d'où il « provient »,
// distinct de qui l'a synchronisé depuis.
// `fileCount` : nombre de fichiers dans le coffre distant — distinguer
// « vide, en attente de contenu » d'un coffre rempli.
export type VaultRole = 'owner' | 'editor' | 'viewer';

export type VaultMember = {
  userId: string;
  email: string;
  role: 'editor' | 'viewer';
  createdAt: string;
};

export type RemoteVaultSummary = {
  id: string;
  name: string;
  localVaultId: string | null;
  createdAt: string;
  devices: RemoteVaultDevice[];
  createdByDevice: string | null;
  fileCount: number;
  ownerId: string;
  isOwner: boolean;
  role: VaultRole;
};
