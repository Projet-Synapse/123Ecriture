import { installedAppVersion } from '../updaterAndroid';
import { reloadAiSetup } from '../ai/aiSetupState';
import { reloadSupertags } from '../supertags';
import { reloadMaps } from '../maps';
import { checkAppUpdate, hydrateSyncSettings, loadSyncSettings, subscribeSyncSettings, type SyncSettings } from './syncSettings';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';

import { useAuth } from './AuthContext';
import { partitionWatchEvents } from './ownWrites';
import { appendJournalEntries, runSync as runSyncEngine, SYNC_JOURNAL_READ_PATH } from './syncEngine';
import { hydrateAccountVaultOwners, isOtherAccountVault, recordAccount } from './accountVaultOwners';
import { loadPendingReview, type PendingReview } from './pendingReview';
import { derivePause, deriveWarning, lastLoggedPause, pauseTransitionEntries, type SyncPause } from './syncPause';
import type { SyncJournalEntry } from './journal';
import { formatSyncProgress, getSyncProgress, subscribeSyncProgress } from './syncProgress';
import type { SyncSummary } from './syncTypes';
import { notify } from '../notify/notify';
import { receivedFilesMessage } from '../notify/notifyCore';
import { supabase } from './supabaseClient';
import { useSafeMode } from '../startup/SafeModeContext';
import { markStartup } from '../startup/startupTrace';
import { useVaults } from './VaultsContext';
import { usePreferences } from '../../preferences/PreferencesContext';
import { errorMessage } from '../errorMessage';

// Statut de synchro PARTAGÉ entre l'indicateur global (AppShell.tsx, en-tête
// visible sur toutes les plateformes) et l'écran Paramètres → Compte et
// synchronisation (AccountSyncSection.tsx). Avant ce contexte, ce statut
// était un state local à AccountSyncSection : invisible ailleurs et
// réinitialisé à chaque montage de l'écran. Centraliser ici permet aussi de
// porter la synchro AUTOMATIQUE en option (voir effet plus bas), qui doit
// pouvoir se déclencher même quand Paramètres n'est pas affiché.
//
// Ne touche à AUCUNE logique de diff/conflit (lib/sync/diff.ts, intouché) —
// ce fichier ne fait qu'orchestrer QUAND `runSync` (syncEngine.ts) est
// appelé et où son résultat est affiché, exactement comme le faisait déjà
// AccountSyncSection avant ce changement.

export type SyncStatus = 'idle' | 'syncing' | 'success' | 'error';

type SyncStatusContextValue = {
  status: SyncStatus;
  // epoch ms du dernier succès (avec ou sans conflit) — `null` tant qu'aucun
  // cycle n'a réussi depuis le lancement de l'app.
  lastSyncedAt: number | null;
  // Résumé humain du dernier résultat, succès OU erreur — ce que
  // l'indicateur global et Paramètres affichent tous les deux tel quel.
  lastResultSummary: string | null;
  // « Téléchargement 12/250 fichiers » pendant le cycle (null sinon).
  progressLabel: string | null;
  // Nombre de conflits du dernier cycle réussi — distingue "synchronisé
  // proprement" de "synchronisé, mais des conflits ont été résolus" pour
  // l'indicateur global (voir AppShell.tsx).
  lastConflicts: number;
  // Détail structuré du dernier résultat, réutilisé tel quel par
  // AccountSyncSection.tsx pour son affichage par coffre (même format que
  // l'ancien state local `syncResults[vaultId]`) sans reformater
  // `lastResultSummary`.
  lastSummary: SyncSummary | null;
  lastError: string | null;
  // Vrai seulement si une session est active ET que le coffre ACTUELLEMENT
  // ACTIF est lié au cloud — condition déjà utilisée par
  // AccountSyncSection.tsx (auth.user + v.remoteVaultId) pour décider quand
  // proposer "Synchroniser maintenant" ; réutilisée ici pour que
  // l'indicateur global (AppShell.tsx) n'affiche RIEN tant que rien n'est
  // configuré, plutôt qu'un "Non synchronisé" permanent qui n'aurait pas de
  // sens.
  cloudSyncConfigured: boolean;
  // Synchronise le coffre ACTIF (celui de `cloudSyncConfigured`). Ne fait
  // rien si aucun coffre actif n'est lié au cloud, ou si une synchro est
  // déjà en cours (protège aussi bien un double-clic que le chevauchement
  // manuel/auto).
  runSync: (trigger?: string) => Promise<void>;
  // Exécute `fn` HORS de tout cycle : attend la fin du cycle en cours
  // s'il y en a un, puis interdit tout nouveau cycle automatique
  // (surveillance du dossier, broadcast temps réel, focus) jusqu'à ce que
  // `fn` soit terminée. Pour les opérations multi-étapes dont les étapes
  // intermédiaires ne doivent JAMAIS être synchronisées en l'état
  // (restauration de corbeille : entre le déplacement local et la
  // suppression de la tombestone distante, un cycle concurrent pouvait
  // repousser la tombestone et ANNULER la restauration — vécu 14/10/2026).
  // L'appelant enchaîne ensuite un runSync() explicite pour tout pousser
  // d'un coup, dans un état final cohérent.
  runSyncExclusive: <T>(fn: () => Promise<T>) => Promise<T>;
  // Synchro EN PAUSE (et pourquoi) — connue le plus souvent AVANT tout
  // cycle (réglages, réseau, session, file de revue). null = elle tourne.
  // Voir syncPause.ts. Chaque passage en pause / reprise est daté dans le
  // journal de synchronisation.
  pause: SyncPause | null;
  // Avertissement AVANT une pause (erreurs qui approchent du disjoncteur).
  pauseWarning: string | null;
};

// Délai de stabilité avant d'écrire une pause / reprise au journal : une
// coupure réseau d'une seconde ne remplit pas le journal.
const PAUSE_JOURNAL_SETTLE_MS = 2_000;

function readOnline(): boolean | undefined {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return typeof nav?.onLine === 'boolean' ? nav.onLine : undefined;
}

function readCellular(): boolean {
  const nav = (globalThis as { navigator?: { connection?: { type?: string } } }).navigator;
  return nav?.connection?.type === 'cellular';
}

const SyncStatusReactContext = createContext<SyncStatusContextValue | null>(null);

// Délai avant le PREMIER cycle auto au lancement de l'app. v0.4.57 (demande
// utilisateur, observation d'Obsidian) : le démarrage est 100 % LOCAL — le
// coffre affiché vient du chemin de l'appareil, sans rien attendre du cloud.
// La vérification des changements n'arrive qu'UNE MINUTE après : plus de
// sollicitation externe au lancement, plus de lenteur ou d'erreur de sync
// perçue à l'ouverture.
const AUTO_SYNC_STARTUP_DELAY_MS = 60_000;
// Conforme au libellé « périodique (2 min) » : aucun cycle périodique lourd
// pendant la première minute ni toutes les 30 s.
const AUTO_SYNC_PERIODIC_INTERVAL_MS = 120_000;

// v0.4.57 — WATCHDOG ANTI-BLOCAGE : un cycle suspendu (connexion morte sans
// timeout, vécu) ne rendait jamais la main — statut « Synchronisation… »
// figé et changement de coffre bloqué jusqu'au redémarrage. Au-delà de ce
// délai, le cycle est DÉCLARÉ ÉCHOUÉ (statut erreur + déblocage) ; s'il
// finit par aboutir en arrière-plan, ses mises à jour sont ignorées
// (génération invalide). Aligné sur le TTL du verrou main (vaults.ts).
const SYNC_CYCLE_TIMEOUT_MS = 10 * 60 * 1000;

// Attente maximale d'un cycle en cours avant une opération de l'interface
// (supprimer, renommer, restaurer) : l'interface ne dépend JAMAIS du réseau.
const EXCLUSIVE_WAIT_MAX_MS = 3_000;

// v0.4.29 : canal broadcast de propagation temps réel + marqueur de session.
// Volontairement au niveau du MODULE (pas des refs React) : une seule
// instance de ce contexte existe par app, et le linter React interdit les
// mutations de refs hors effets — ici, l'effet écrit et runSync lit, sans
// passer par le rendu.
const SESSION_TAG = Math.random().toString(36).slice(2);
let activeBroadcastChannel: RealtimeChannel | null = null;

function summarizeSuccess(summary: SyncSummary): string {
  const base = `${summary.pushed} envoyée(s), ${summary.pulled} reçue(s), ${summary.deleted} supprimée(s), ${summary.conflicts} conflit(s)`;
  return summary.errors.length > 0 ? `${base} — ${summary.errors.length} erreur(s)` : base;
}

export function SyncStatusProvider({ children }: { children: ReactNode }) {
  const { safeMode } = useSafeMode();
  const auth = useAuth();
  const { activeVault, vaults } = useVaults();
  const { preferences, reloadVaultAppearance, reloadVaultPreferences } = usePreferences();

  const [status, setStatus] = useState<SyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastResultSummary, setLastResultSummary] = useState<string | null>(null);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  useEffect(() => subscribeSyncProgress((p) => setProgressLabel(formatSyncProgress(p))), []);
  const [lastConflicts, setLastConflicts] = useState(0);
  const [lastSummary, setLastSummary] = useState<SyncSummary | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  const userId = auth.user?.id ?? null;
  const remoteVaultId = activeVault?.cloudLinked ? activeVault.remoteVaultId : null;
  const [ownersTick, setOwnersTick] = useState(0);
  const ownersReadyRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void hydrateAccountVaultOwners().then(() => {
      if (cancelled || !userId) return;
      recordAccount(
        userId,
        vaults.filter((v) => v.cloudLinked && v.remoteVaultId).map((v) => v.id),
      );
      ownersReadyRef.current = true;
      setOwnersTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, vaults]);
  const otherAccountVault = ownersTick >= 0 && isOtherAccountVault(activeVault?.id ?? null, userId);
  const cloudSyncConfigured = Boolean(userId && remoteVaultId) && !otherAccountVault;

  // ÉTAT « EN PAUSE » (syncPause.ts) : ses sources sont suivies ICI, en
  // direct, pour que l'indicateur le dise AVANT qu'un cycle ne soit tenté.
  const [syncSettings, setSyncSettings] = useState<SyncSettings>(() => loadSyncSettings());
  useEffect(() => {
    void hydrateSyncSettings().then(setSyncSettings, () => undefined);
    return subscribeSyncSettings(setSyncSettings);
  }, []);
  const [online, setOnline] = useState<boolean | undefined>(() => readOnline());
  const [cellular, setCellular] = useState<boolean>(() => readCellular());
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const update = () => {
      setOnline(readOnline());
      setCellular(readCellular());
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  // File de revue (disjoncteur, garde-fou des suppressions) : relue au
  // changement de coffre, après chaque cycle (`status`) et toutes les 30 s
  // (décisions prises dans Paramètres).
  const [review, setReview] = useState<Pick<PendingReview, 'syncBlocked' | 'suspiciousDeletions'> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (typeof window === 'undefined' || !window.vault || !remoteVaultId) {
        if (!cancelled) setReview(null);
        return;
      }
      try {
        const r = await loadPendingReview(window.vault);
        if (!cancelled) setReview({ syncBlocked: r.syncBlocked, suspiciousDeletions: r.suspiciousDeletions });
      } catch {
        // Illisible : déjà signalé par le moteur (erreur du cycle).
      }
    };
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [remoteVaultId, status]);

  // Empêche un cycle auto de démarrer par-dessus un cycle déjà en cours
  // (manuel ou auto) — un ref plutôt qu'un dérivé de `status` : `runSync`
  // doit voir l'état le plus frais possible au moment de l'appel, pas celui
  // capturé à la dernière fermeture de useCallback.
  const syncingRef = useRef(false);

  // v0.4.57 : génération du cycle EN COURS (incrémentée à chaque démarrage
  // et par le watchdog lorsqu'il révoque un cycle suspendu) — les mises à
  // jour d'un cycle révoqué sont ignorées au lieu d'écraser l'état d'un
  // cycle plus récent.
  const cycleGenerationRef = useRef(0);

  // Promise du cycle en cours (null sinon) — runSyncExclusive l'attend
  // avant de commencer une opération critique, au lieu de polluer.
  const currentCycleRef = useRef<Promise<void> | null>(null);

  // True pendant une opération EXCLUSIVE (runSyncExclusive) : tous les
  // déclencheurs automatiques de runSync (dossier, broadcast, focus,
  // démarrage) deviennent des no-ops — les étapes intermédiaires de
  // l'opération ne doivent pas être synchronisées en l'état.
  const syncPausedRef = useRef(false);

  // Même exigence de fraîcheur pour userId/remoteVaultId : un appelant peut
  // détenir une version ANTÉRIEURE de `runSync` (closure créée avant que le
  // coffre actif change) — cas réel v0.4.10 : « Connecter sur cet appareil »
  // enchaîne addExistingVault → setCloudLink → runSync dans une même
  // closure ; sans ref, runSync lirait l'ANCIEN coffre actif (celui d'avant
  // la connexion) et ne synchroniserait pas le coffre récupéré. Mis à jour
  // en effet (pas pendant le rendu) pour rester correct en rendu concurrent.
  const latestRef = useRef<{ userId: string | null; remoteVaultId: string | null; localVaultId: string | null }>({ userId, remoteVaultId, localVaultId: activeVault?.id ?? null });
  useEffect(() => {
    latestRef.current = { userId, remoteVaultId, localVaultId: activeVault?.id ?? null };
  }, [userId, remoteVaultId, activeVault?.id]);

  // Déclencheur du cycle pour le journal (« manuel », « automatique (60 s) »,
  // « surveillance du dossier », « retour à l'app »…) — passé au moteur via
  // un ref pour que chaque appelant garde sa propre version de runSync.
  // v0.4.28 : l'identifiant distant n'est PLUS transmis au moteur — il le
  // déduit lui-même du coffre ACTIF (voir runSync, syncEngine.ts) ; ce ref
  // périmé pendant une bascule était la source de la contamination croisée.
  const triggerRef = useRef<string>('automatique');
  const editRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runSyncRef = useRef<((trigger?: string) => Promise<void>) | null>(null);
  const runSync = useCallback(async (trigger?: string) => {
    // Opération exclusive en cours (restauration de corbeille…) : les
    // déclencheurs auto ET manuels passent leur chemin — l'appelant
    // exclusif lancera lui-même le cycle final, sur l'état cohérent.
    if (syncPausedRef.current) return;
    if (trigger) triggerRef.current = trigger;
    const { userId: currentUserId, remoteVaultId: currentRemoteVaultId } = latestRef.current;
    if (!currentUserId || !currentRemoteVaultId) return;
    // Coffre lié à un AUTRE compte (changement de compte) : aucune synchro,
    // ni auto ni manuelle. Les fichiers locaux restent intacts.
    if (!ownersReadyRef.current || isOtherAccountVault(latestRef.current.localVaultId, currentUserId)) return;
    // Cycle DÉJÀ en cours : l'appelant (bouton manuel) attend CE cycle au
    // lieu de recevoir une promesse résolue sans rien (spinner orphelin).
    if (syncingRef.current) {
      await currentCycleRef.current?.catch(() => undefined);
      return;
    }
    syncingRef.current = true;
    // v0.4.57 — génération de cycle + watchdog : un cycle suspendu (réseau
    // mort sans timeout) est révoqué après SYNC_CYCLE_TIMEOUT_MS — statut
    // erreur, déblocage du changement de coffre et de la synchro ; s'il
    // aboutit finalement en arrière-plan, ses mises à jour sont ignorées.
    // Le corps du cycle est isolé dans une promise tracée par
    // currentCycleRef : runSyncExclusive peut attendre SA fin exacte.
    const generation = ++cycleGenerationRef.current;
    const cycle = (async () => {
    // Watchdog d'INACTIVITÉ (v0.4.96) : un long premier pull qui progresse
    // n'est jamais révoqué ; seul un cycle SANS progression depuis
    // SYNC_CYCLE_TIMEOUT_MS l'est.
    const startedAt = Date.now();
    const watchdog = setInterval(() => {
      if (!syncingRef.current || cycleGenerationRef.current !== generation) return;
      const lastActivity = Math.max(startedAt, getSyncProgress()?.at ?? 0);
      if (Date.now() - lastActivity < SYNC_CYCLE_TIMEOUT_MS) return;
      cycleGenerationRef.current += 1;
      setStatus('error');
      setLastError('Synchro interrompue : aucune progression depuis 10 minutes (réseau coupé ?). Réessayez — un nouveau cycle repartira proprement.');
      syncingRef.current = false;
      void window.sync?.watchResume?.().catch(() => undefined);
    }, 15_000);
    // La surveillance du dossier se tait pendant le cycle : les écritures
    // du pull ne doivent pas redéclencher une synchro (boucle).
    await window.sync?.watchPause?.().catch(() => undefined);
    setStatus('syncing');
    try {
      const summary = await runSyncEngine(currentUserId, triggerRef.current);
      // Cycle révoqué par le watchdog (suspendu puis remplacé) : ne touche
      // à aucun état — un cycle PLUS RÉCENT est peut-être déjà en cours.
      if (cycleGenerationRef.current !== generation) return;
      setLastSummary(summary);
      // RELANCE APRÈS ÉDITION : un fichier différé (tâches, préférences,
      // note) part dès qu'il est silencieux, sans attendre un autre événement.
      if (summary.retryAfterMs) {
        if (editRetryRef.current) clearTimeout(editRetryRef.current);
        const delay = Math.min(Math.max(summary.retryAfterMs - Date.now(), 1_000), 120_000);
        editRetryRef.current = setTimeout(() => {
          editRetryRef.current = null;
          void runSyncRef.current?.('fin d’édition');
        }, delay);
      }
      if (summary.errors.length > 0) {
        setStatus('error');
        setLastError(summary.errors[0]);
        setLastResultSummary(summarizeSuccess(summary));
      } else {
        setStatus('success');
        setLastError(null);
        // Cycle NON exécuté (synchro en pause) : ce n'est PAS une synchro
        // réussie — l'heure « À jour » ne doit pas avancer.
        if (!summary.paused) setLastSyncedAt(Date.now());
        setLastConflicts(summary.conflicts);
        setLastResultSummary(summarizeSuccess(summary));
      }
      // L'apparence PAR COFFRE est synchronisee (v0.4.42) : un cycle qui a
      // rapatrie des fichiers a pu la mettre a jour — le theme suit sans
      // attendre un changement de coffre. Les PRÉFÉRENCES PAR COFFRE aussi
      // (v0.4.65 : .123ecriture/preferences.json).
      // Bulle « N nouveaux fichiers synchronisés » (même clé : une seule
      // bulle, mise à jour si un autre cycle en apporte pendant qu'elle est
      // affichée).
      if ((summary.received ?? 0) > 0) {
        notify({ type: 'info', key: 'sync-received', message: receivedFilesMessage(summary.received ?? 0) });
      }
      if (summary.pulled > 0) {
        reloadVaultAppearance();
        reloadVaultPreferences();
        reloadSupertags();
        reloadMaps();
        reloadAiSetup();
      }
      // v0.4.29 : annoncer aux autres appareils du compte qu'un cycle a
      // change le cloud — ils lanceront un cycle ~3 s plus tard au lieu
      // d'attendre le leur (propagation quasi instantanee, broadcast
      // Realtime). Best-effort : une emission perdue retombe sur le cycle.
      if (summary.pushed > 0 || summary.deleted > 0 || summary.conflicts > 0) {
        void activeBroadcastChannel?.send({
          type: 'broadcast',
          event: 'sync',
          payload: {
            from: SESSION_TAG,
            vaultId: currentRemoteVaultId,
            pushed: summary.pushed,
            deleted: summary.deleted,
          },
        });
      }
    } catch (error) {
      if (cycleGenerationRef.current !== generation) return;
      console.error('[sync] échec de la synchronisation :', error);
      const message = errorMessage(error);
      // Au plus une bulle toutes les 5 min : un réseau coupé ferait sinon
      // échouer chaque cycle (le détail reste dans Paramètres → Synchro).
      notify({ type: 'error', key: 'sync-error', message: `Synchro : ${message}`, throttleMs: 5 * 60_000 });
      setStatus('error');
      setLastSummary(null);
      setLastError(message);
      setLastResultSummary(message);
    } finally {
      clearInterval(watchdog);
      // Génération courante uniquement : un cycle révoqué par le watchdog ne
      // doit pas libérer le verrou d'un cycle PLUS RÉCENT qui aurait démarré.
      if (cycleGenerationRef.current === generation) {
        await window.sync?.watchResume?.().catch(() => undefined);
        syncingRef.current = false;
      }
    }
    })();
    currentCycleRef.current = cycle;
    try {
      await cycle;
    } finally {
      if (currentCycleRef.current === cycle) currentCycleRef.current = null;
    }
    // reloadVaultAppearance/reloadVaultPreferences sont stables (useCallback
    // [] côté Preferences), la dépendance ne recrée jamais runSync — elle
    // satisfait juste le lint.
  }, [reloadVaultAppearance, reloadVaultPreferences]);
  useEffect(() => {
    runSyncRef.current = runSync;
    return () => {
      if (editRetryRef.current) clearTimeout(editRetryRef.current);
    };
  }, [runSync]);

  // Exécution HORS cycle (voir le contrat dans SyncStatusContextValue) :
  // attend le cycle éventuellement en cours, gèle tous les déclencheurs de
  // runSync pendant `fn`, puis rend la main — l'appelant enchaîne un
  // runSync() explicite sur l'état final cohérent.
  // Détection de MISE À JOUR au démarrage (version installée vs dernière
  // vue) → synchro en pause jusqu'à reconnexion/confirmation explicite.
  useEffect(() => {
    void (async () => {
      const g = globalThis as { updater?: { getVersion?: () => Promise<string> } };
      const version = installedAppVersion() ?? (await g.updater?.getVersion?.().catch(() => null)) ?? null;
      // Installation antérieure à la détection : un coffre déjà relié au cloud.
      const v = globalThis as { vaults?: { list?: () => Promise<{ cloudLinked?: boolean }[]> } };
      const list = await v.vaults?.list?.().catch(() => null);
      const priorInstall = Array.isArray(list) && list.some((e) => e?.cloudLinked === true);
      await checkAppUpdate(version, priorInstall);
    })();
  }, []);

  const runSyncExclusive = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    // LOCAL-FIRST : on n'attend PLUS la fin d'un cycle (jusqu'à 10 min) —
    // au plus EXCLUSIVE_WAIT_MAX_MS. Au-delà, l'opération locale passe :
    // le moteur à trois états relit le disque au cycle suivant (une absence
    // dans la base = suppression, un nouveau chemin = création), donc rien
    // n'est perdu ni ressuscité.
    const deadline = Date.now() + EXCLUSIVE_WAIT_MAX_MS;
    while (currentCycleRef.current && Date.now() < deadline) {
      const remaining = deadline - Date.now();
      await Promise.race([
        currentCycleRef.current.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, remaining)),
      ]);
    }
    syncPausedRef.current = true;
    try {
      return await fn();
    } finally {
      syncPausedRef.current = false;
    }
  }, []);

  // Synchro automatique (Paramètres → Compte et synchronisation → "Synchro-
  // niser automatiquement") : STRICTEMENT rien si la préférence est fausse
  // (défaut) — un seul cycle après le délai de démarrage. PAS de cycle
  // périodique ensuite : la sync est ÉVÉNEMENTIELLE (demande utilisateur :
  // plus de loop minute polluant le journal à vide). Les déclencheurs :
  // - surveillance du dossier (les changements locaux, ~2 s après écriture) ;
  // - broadcast temps réel (les changements distants, ~3 s après un push
  //   d'un autre appareil) ;
  // - retour au premier plan de la fenêtre (rattrape ce qui aurait pu être
  //   manqué pendant l'inactivité).
  // Le cycle de démarrage rattrape de toute façon tout ce qui aurait pu
  // être manqué pendant que l'app était fermée.
  useEffect(() => {
    if (safeMode || !preferences.autoSyncEnabled || !cloudSyncConfigured) return;
    const startupTimeout = setTimeout(() => {
      markStartup('sync:startup-trigger', 'après 60s');
      void runSync('démarrage');
    }, AUTO_SYNC_STARTUP_DELAY_MS);
    return () => clearTimeout(startupTimeout);
  }, [safeMode, preferences.autoSyncEnabled, cloudSyncConfigured, runSync]);

  // Un cycle au retour du premier plan : après une période d'inactivité
  // (app en arrière-plan, le watcher s'exécute quand même — mais un
  // événement perdu n'aurait personne pour le rattraper ici), le retour de
  // l'utilisatrice est le moment le plus sûr pour rattraper.
  useEffect(() => {
    if (safeMode || !preferences.autoSyncEnabled || !cloudSyncConfigured) return;
    const onFocus = () => void runSync('retour au premier plan');
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
      return () => window.removeEventListener('focus', onFocus);
    }
  }, [safeMode, preferences.autoSyncEnabled, cloudSyncConfigured, runSync]);

  // Synchro continue (v0.4.20) : le dossier du coffre actif est surveillé —
  // chaque modification de contenu déclenche une synchro ~2 s après la
  // dernière écriture (un cycle déjà en cours verra la modification).
  useEffect(() => {
    const sync = typeof window !== 'undefined' ? window.sync : undefined;

    if (safeMode || !preferences.autoSyncEnabled || !cloudSyncConfigured || !sync?.onLocalChanged) return;
    void sync.watchRestart?.().catch(() => undefined);
    let debounce: ReturnType<typeof setTimeout> | null = null;
    let afterEdit: ReturnType<typeof setTimeout> | null = null;
    const changed = new Set<string>();
    const unsubscribe = sync.onLocalChanged((filename) => {
      if (filename) changed.add(filename);
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        // Perf desktop (lib/sync/ownWrites.ts) : seules NOS sauvegardes de
        // la note en cours de frappe → pas de cycle maintenant (il la
        // différerait de toute façon), un seul cycle quand elle refroidit.
        const { others, ownHotUntil } = partitionWatchEvents(changed);
        changed.clear();
        if (others.length === 0 && ownHotUntil !== null) {
          if (afterEdit) clearTimeout(afterEdit);
          afterEdit = setTimeout(() => {
            afterEdit = null;
            void runSync('fin d’édition');
          }, Math.max(ownHotUntil - Date.now(), 0) + 1_000);
          return;
        }
        void runSync('surveillance du dossier');
      }, 2000);
    });
    return () => {
      if (debounce) clearTimeout(debounce);
      if (afterEdit) clearTimeout(afterEdit);
      unsubscribe();
    };
  }, [safeMode, preferences.autoSyncEnabled, cloudSyncConfigured, runSync]);

  // Relance la surveillance quand le coffre actif change (le watcher est
  // lié au chemin du dossier côté processus principal).
  useEffect(() => {
    if (!preferences.autoSyncEnabled || !cloudSyncConfigured) return;
    void window.sync?.watchRestart?.().catch(() => undefined);
  }, [preferences.autoSyncEnabled, cloudSyncConfigured, remoteVaultId]);

  // Réception TEMPS RÉEL (v0.4.29) : Realtime BROADCAST entre appareils du
  // même compte — quand un appareil pousse des changements, il l'annonce sur
  // le canal du compte et les autres lancent un cycle ~3 s plus tard.
  // Pourquoi broadcast et plus postgres_changes (tenté en v0.4.26) : l'écoute
  // de la base accepte nos abonnements mais ne diffuse JAMAIS les événements
  // pour notre schéma privé (publication + replica identity testés sans
  // effet — vécu) ; le broadcast, lui, passe par le websocket Realtime sans
  // dépendre du WAL : c'est le canal de propagation instantanée, le « flux
  // continu » demandé par l'utilisatrice. Le cycle de 20 s reste en filet de
  // sécurité, et le focus de la fenêtre déclenche aussi un cycle.
  // L'émission se fait dans runSync (après un cycle qui a changé le cloud) ;
  // sessionTag identifie cette session pour ignorer ses propres annonces.
  useEffect(() => {
    if (safeMode || !preferences.autoSyncEnabled || !userId || !supabase) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const scheduleSync = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void runSync('annonce temps réel'), 3000);
    };
    const channel = supabase
      .channel(`sync-activity-${userId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'sync' }, (payload: { payload?: { from?: string; vaultId?: string } }) => {
        const info = payload.payload ?? {};
        if (info.from === SESSION_TAG) return;
        // Seul le coffre ACTIF se synchronise : ignorer les annonces des
        // autres coffres (ils se synchroniseront à leur activation).
        if (info.vaultId && info.vaultId !== latestRef.current.remoteVaultId) return;
        scheduleSync();
      })
      .subscribe();
    activeBroadcastChannel = channel;
    const onFocus = () => scheduleSync();
    window.addEventListener('focus', onFocus);
    return () => {
      if (debounce) clearTimeout(debounce);
      window.removeEventListener('focus', onFocus);
      activeBroadcastChannel = null;
      if (supabase) void supabase.removeChannel(channel);
    };
  }, [safeMode, preferences.autoSyncEnabled, userId, runSync]);


    // v0.4.84 — CYCLE DE FOND PÉRIODIQUE : le filet qui rattrape TOUT ce
    // que les événements peuvent rater — le watcher fsSync qui meurt
    // silencieusement sous Windows (§15 du journal d'incidents), une
    // édition externe sans événement, un fichier raté par un parcours.
    // Toutes les 2 minutes : relancer la surveillance (idempotent) puis
    // lancer un cycle. Les cycles à vide ne laissent rien au journal.
    useEffect(() => {
      if (safeMode || !preferences.autoSyncEnabled || !cloudSyncConfigured) return;
      const t = setInterval(() => {
        if (syncingRef.current || syncPausedRef.current) return;
        void window.sync?.watchRestart?.().catch(() => undefined);
        void runSync('périodique (2 min)');
      }, AUTO_SYNC_PERIODIC_INTERVAL_MS);
      return () => clearInterval(t);
    }, [safeMode, preferences.autoSyncEnabled, cloudSyncConfigured, runSync]);

  const pause = useMemo(
    () =>
      derivePause({
        vaultCloudLinked: Boolean(remoteVaultId),
        signedIn: Boolean(userId),
        authLoading: auth.loading,
        remoteVaultId,
        online,
        cellular,
        settings: syncSettings,
        autoSyncEnabled: preferences.autoSyncEnabled,
        lastSummary,
        lastError: status === 'error' ? lastError : null,
        review,
      }),
    [remoteVaultId, userId, auth.loading, online, cellular, syncSettings, preferences.autoSyncEnabled, lastSummary, lastError, status, review],
  );
  const pauseWarning = useMemo(() => (pause?.blocking ? null : deriveWarning({ lastSummary })), [pause, lastSummary]);

  // JOURNAL : entrée DATÉE à chaque passage en pause et à chaque reprise.
  // Jamais pendant un cycle (le moteur retire du journal ce qu'un cycle à
  // vide a ajouté) ; état stable PAUSE_JOURNAL_SETTLE_MS avant d'écrire ;
  // dernier état relu du journal → pas de doublon à chaque lancement.
  const pauseRef = useRef<SyncPause | null>(null);
  useEffect(() => {
    pauseRef.current = pause;
  }, [pause]);
  const pauseKind = pause?.kind ?? null;
  useEffect(() => {
    if (!remoteVaultId || status === 'syncing' || auth.loading) return;
    const timer = setTimeout(() => {
      void (async () => {
        if (syncingRef.current || typeof window === 'undefined' || !window.vault) return;
        let entries: SyncJournalEntry[] = [];
        try {
          const parsed = JSON.parse(await window.vault.readNote(SYNC_JOURNAL_READ_PATH)) as { entries?: SyncJournalEntry[] };
          entries = Array.isArray(parsed.entries) ? parsed.entries : [];
        } catch {
          // Journal absent : aucune pause déjà notée.
        }
        await appendJournalEntries(pauseTransitionEntries(lastLoggedPause(entries), pauseRef.current));
      })();
    }, PAUSE_JOURNAL_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [pauseKind, remoteVaultId, status, auth.loading]);

  const value = useMemo<SyncStatusContextValue>(
    () => ({
      status,
      lastSyncedAt,
      lastResultSummary,
      progressLabel,
      lastConflicts,
      lastSummary,
      lastError,
      cloudSyncConfigured,
      runSync,
      runSyncExclusive,
      pause,
      pauseWarning,
    }),
    [
      status,
      lastSyncedAt,
      lastResultSummary,
      progressLabel,
      lastConflicts,
      lastSummary,
      lastError,
      cloudSyncConfigured,
      runSync,
      runSyncExclusive,
      pause,
      pauseWarning,
    ],
  );

  return <SyncStatusReactContext.Provider value={value}>{children}</SyncStatusReactContext.Provider>;
}

export function useSyncStatus(): SyncStatusContextValue {
  const ctx = useContext(SyncStatusReactContext);
  if (!ctx) {
    throw new Error('useSyncStatus() doit être appelé sous <SyncStatusProvider>');
  }
  return ctx;
}
