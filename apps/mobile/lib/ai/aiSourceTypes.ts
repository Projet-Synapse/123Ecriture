// ✒️ 123ECRITURE — lib/ai/aiSourceTypes.ts — ce que les outils-sources de l’Assistant demandent à l'hôte
//////////////////////////////////////////////////////////////////////////////
//
// Types seuls (aucun code) : séparés de aiSources.ts pour que mcpCore.ts,
// compilé aussi côté Electron, n'ait pas à importer tout le moteur de l’Assistant.
//
//////////////////////////////////////////////////////////////////////////////

import type { GraphGroup } from '../graph/graphGroups';
import type { LinkIndexSnapshot } from '../linkIndex/vaultLinkIndex';

export type AiSourceDeps = {
  // Texte d'un fichier interne du coffre (`.123ecriture/…`) ; rejette s'il est absent.
  readConfig: (relPath: string) => Promise<string>;
  listTree: () => Promise<VaultTreeNode[]>;
  readNote: (relPath: string) => Promise<string>;
  // Groupes de couleur de la vue graphique (préférences).
  graphGroups?: () => GraphGroup[];
  // Instantané de l'index des liens en mémoire (évite de relire le coffre).
  linkSnapshot?: () => Pick<LinkIndexSnapshot, 'vaultKey' | 'entries'>;
  // Identifiant du coffre actif (le cache du graphe ne sert qu'à lui).
  vaultKey?: () => Promise<string>;
  now?: () => Date;
};
