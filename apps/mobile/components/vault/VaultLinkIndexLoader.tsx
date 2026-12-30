import { useEffect } from 'react';
import { InteractionManager, Platform } from 'react-native';

import { vaultLinkIndex } from '../../lib/linkIndex';
import { ANDROID_LINK_INDEX_DEFER_MS } from '../../lib/linkIndex/vaultLinkIndex';
import { useVaultTreeEntry } from '../../lib/notes/useVaultTree';
import { useSafeMode } from '../../lib/startup/SafeModeContext';
import { markStartup } from '../../lib/startup/startupTrace';
import { useVaults } from '../../lib/sync/VaultsContext';

// ✒️ 123ECRITURE — components/vault/VaultLinkIndexLoader.tsx — tient l'index des liens à jour pour toute l'app
//////////////////////////////////////////////////////////////////////////////
//
// Monté UNE fois (App.tsx), à côté de VaultTreeLoader, quel que soit
// l'écran affiché : l'index des liens internes (lib/linkIndex) ne dépend
// donc plus de l'ouverture du graphe.
//   • En mode sûr Android : totalement en pause (aucune lecture automatique).
//   • Sur Android : différé après la première interaction + 5 s (au lieu de
//     300 ms) afin de ne pas bloquer l'interface au démarrage.
//   • Sur desktop/web : comportement inchangé (300 ms).
//
//////////////////////////////////////////////////////////////////////////////

export function VaultLinkIndexLoader(): null {
  const { safeMode } = useSafeMode();
  const { activeVaultPath } = useVaults();
  const { tree, status } = useVaultTreeEntry(activeVaultPath);

  useEffect(() => {
    if (safeMode || !activeVaultPath) return;
    void vaultLinkIndex.open(activeVaultPath);
  }, [safeMode, activeVaultPath]);

  useEffect(() => {
    if (safeMode || !activeVaultPath || status !== 'ready') return;
    const control = new AbortController();
    const isAndroid = Platform.OS === 'android';
    const delayMs = isAndroid ? ANDROID_LINK_INDEX_DEFER_MS : 300;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let interactionHandle: { cancel: () => void } | null = null;

    const schedule = () => {
      timer = setTimeout(() => {
        const t0 = Date.now();
        markStartup('link-index:start', isAndroid ? 'différé Android' : 'standard');
        void vaultLinkIndex
          .open(activeVaultPath)
          .then(() => vaultLinkIndex.syncTree(tree, control.signal))
          .then(() => {
            if (!control.signal.aborted) {
              markStartup('link-index:done', `${vaultLinkIndex.getSnapshot().entries.size} notes`, Date.now() - t0);
            }
          });
      }, delayMs);
    };

    if (isAndroid && typeof InteractionManager?.runAfterInteractions === 'function') {
      interactionHandle = InteractionManager.runAfterInteractions(schedule);
    } else {
      schedule();
    }

    return () => {
      interactionHandle?.cancel();
      if (timer) clearTimeout(timer);
      control.abort();
    };
  }, [safeMode, activeVaultPath, tree, status]);

  return null;
}
