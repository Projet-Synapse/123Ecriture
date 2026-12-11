import { useEffect } from 'react';

import { vaultLinkIndex } from '../../lib/linkIndex';
import { useVaultTreeEntry } from '../../lib/notes/useVaultTree';
import { useVaults } from '../../lib/sync/VaultsContext';

// ✒️ 123ECRITURE — components/vault/VaultLinkIndexLoader.tsx — tient l'index des liens à jour pour toute l'app
//////////////////////////////////////////////////////////////////////////////
//
// Monté UNE fois (App.tsx), à côté de VaultTreeLoader, quel que soit
// l'écran affiché : l'index des liens internes (lib/linkIndex) ne dépend
// donc plus de l'ouverture du graphe.
//   • coffre actif connu → recharge du cache local de l'index ;
//   • arborescence réelle chargée ou rafraîchie (démarrage, focus fenêtre,
//     fin de synchro entrante, renommage, déplacement, suppression…) →
//     réconciliation : notes disparues retirées, nouvelles ou modifiées
//     relues par lots en arrière-plan.
// Ne rend rien ; n'écrit jamais dans le coffre.
//
//////////////////////////////////////////////////////////////////////////////

export function VaultLinkIndexLoader(): null {
  const { activeVaultPath } = useVaults();
  const { tree, status } = useVaultTreeEntry(activeVaultPath);

  useEffect(() => {
    if (activeVaultPath) void vaultLinkIndex.open(activeVaultPath);
  }, [activeVaultPath]);

  useEffect(() => {
    if (!activeVaultPath || status !== 'ready') return;
    const control = new AbortController();
    // Laisse d'abord l'écran se dessiner (démarrage de l'app).
    const timer = setTimeout(() => {
      void vaultLinkIndex.open(activeVaultPath).then(() => vaultLinkIndex.syncTree(tree, control.signal));
    }, 300);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [activeVaultPath, tree, status]);

  return null;
}
