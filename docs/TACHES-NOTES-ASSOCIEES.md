# Listes de tâches associées à des notes

## Comment les tâches fonctionnent (avant)

- Les tâches sont du contenu du coffre, pas des préférences : `.123ecriture/tasks.json` (toutes les tâches de toutes les listes, chacune avec un `listId`) et `.123ecriture/tasklists.json` (`{ lists, activeListId }` : listes et dossiers de listes).
- Trois ponts miroirs exposent `window.tasks` / `window.taskLists` : Electron (`apps/desktop/electron/tasks.ts`), Android (`lib/storage/nativeTasksAdapter.ts`) et web (`lib/storage/webModulesAdapter.ts`).
- Les deux fichiers sont dans les métadonnées synchronisées (`syncRules.ts`, `SYNCED_META_FILES`) et fusionnés structurellement (`configMerge.ts`, fusion à trois voix, tableaux à `id` par identifiant).
- Pas de Supabase propre aux tâches : elles voyagent comme des fichiers du coffre.

## Association liste ↔ note

- **Choix : la liste, pas la tâche.** Une liste est le « projet » (les tâches d'un personnage, d'un chapitre…). Une tâche déplacée vers une autre liste change d'association toute seule, et un renommage de note ne réécrit qu'un champ au lieu de N tâches.
- **Stockage :** champ optionnel `linkedNotes: string[]` (chemins relatifs, séparateurs `/`) sur une liste de `tasklists.json`. Aucun nouveau fichier, aucun schéma Supabase, `.mdx` jamais modifié. Un tableau vide supprime la clé.
- **Suivi :** `NotesScreen` appelle `taskLists.remapNotePath(ancien, nouveau)` après chaque renommage / déplacement / conversion `.md` ⇄ `.mdx` / déplacement groupé. Un dossier renommé réécrit aussi les chemins situés dessous. Aucune écriture (ni création de fichier) si aucune association n'est concernée.
- **Suppression d'une note :** l'association reste (orpheline, signalée « ⚠ introuvable » dans l'écran Tâches). Restaurer la note depuis la corbeille au même chemin la réactive.
- **Synchro :** même fichier, même fusion. Association d'un côté + renommage de liste de l'autre : les deux survivent. Deux appareils qui changent *le même* tableau `linkedNotes` en même temps : le plus récent gagne (limite connue).
- **Interface :** menu ⋯ d'une liste → « 🔗 Associer à des notes… » (écran Tâches) ; icône ☑ + badge dans l'en-tête de l'éditeur → aperçu (cases cochables, ajout rapide, « Ouvrir », « Associer une liste… », « Dissocier »).
- L'aperçu lit `tasklists.json` / `tasks.json` en lecture seule (sans passer par `taskLists.list()`, qui crée la liste par défaut) : ouvrir une note n'écrit rien.
