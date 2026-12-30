import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { loadVaultTree } from '../../lib/notes/useVaultTree';
import { syncMayHaveChangedLocalFiles } from '../../lib/notes/vaultTreeStore';
import { onVaultTreeRefreshed } from '../../lib/storage/vaultTreeEvents';
import { useSafeMode } from '../../lib/startup/SafeModeContext';
import { markStartup } from '../../lib/startup/startupTrace';
import { useVaults } from '../../lib/sync/VaultsContext';
import { useSyncStatus } from '../../lib/sync/SyncStatusContext';

// ✒️ 123ECRITURE — components/vault/VaultTreeLoader.tsx — garde l'arbre du coffre à jour pour toute l'app
//////////////////////////////////////////////////////////////////////////////
//
// Monté UNE fois, au niveau de l'app (App.tsx), indépendamment de l'écran
// affiché. Il charge l'arborescence du coffre actif dès que le coffre est
// connu (donc aussi quand on démarre sur le Graphique ou les Tâches) puis la
// tient à jour dans le magasin partagé (lib/notes/vaultTreeStore.ts) :
//   • changement de coffre actif → chargement ;
//   • desktop/web : la fenêtre reprend le focus → relecture (des fichiers
//     ont pu être ajoutés depuis l'explorateur Windows) ;
//   • Android : le parcours natif complet est terminé → relecture ;
//   • un cycle de synchro a rapatrié/supprimé/fusionné des fichiers →
//     relecture. On LIT seulement : aucune action sur la synchro.
//
// Invariants du fichier :
//   • Aucune attente de la synchro ni de Supabase : le premier chargement ne
//     dépend que du dossier local.
//   • Un échec de lecture est journalisé, jamais bloquant : l'arbre déjà
//     affiché reste (voir le magasin).
//   • Ne rend rien.
//
//////////////////////////////////////////////////////////////////////////////

export function VaultTreeLoader(): null {
  const { safeMode } = useSafeMode();
  const { activeVaultPath } = useVaults();
  const { lastSummary } = useSyncStatus();

  const reload = useRef<(() => void) | null>(null);
  useEffect(() => {
    reload.current = activeVaultPath
      ? () => {
          loadVaultTree(activeVaultPath).catch((error) => {
            console.error('[vault] échec de la mise à jour de l’arborescence :', error);
          });
        }
      : null;
  }, [activeVaultPath]);

  // Chargement initial / changement de coffre. Toujours relu, même si un
  // arbre est déjà connu pour ce coffre : c'est la RÉCONCILIATION en arrière-
  // plan (l'arbre connu reste affiché pendant ce temps).
  useEffect(() => {
    if (safeMode || !activeVaultPath) return;
    const t0 = Date.now();
    loadVaultTree(activeVaultPath)
      .then(() => {
        markStartup('vault-tree:loaded', undefined, Date.now() - t0);
      })
      .catch((error) => {
        console.error('[vault] échec du chargement de l’arborescence :', error);
      });
  }, [safeMode, activeVaultPath]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onFocus = () => reload.current?.();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    return onVaultTreeRefreshed(() => reload.current?.());
  }, []);

  useEffect(() => {
    if (lastSummary && syncMayHaveChangedLocalFiles(lastSummary)) reload.current?.();
  }, [lastSummary]);

  return null;
}
