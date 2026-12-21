# Recherche de fichiers (correctif après la v0.5.5)

Retour utilisateur (v0.5.5) : « La recherche de fichiers prend énormément de temps et va jusqu'à faire figer l'application. J'ai besoin que la recherche ait un fonctionnement beaucoup plus simple, fonctionnant par lettres correspondantes. »

## Comportement

Deux modes dans la recherche de l'explorateur (`components/vault/ExplorerSearch.tsx`) :

| Mode | Déclenchement | Ce qu'il fait |
|---|---|---|
| **Noms** (défaut) | Dès la première lettre tapée | Recherche « par lettres correspondantes » sur le nom et le chemin. Instantanée, aucun accès disque. |
| **Contenu** | Bouton « Contenu », lien « Chercher « … » dans le contenu des notes » ou Ctrl/Cmd+Entrée | Recherche plein texte et opérateurs (`tag:`, `path:`, `"phrase"`, …) comme avant. Annulable, hors fil UI. |

### Mode Noms

- Insensible à la casse, aux accents et aux apostrophes (`ecriture` trouve `Écriture`, `l'ile` trouve `L’île`).
- Les lettres tapées doivent apparaître **dans l'ordre**, pas forcément côte à côte (`chpt3` trouve `Chapitre 3`).
- Classement : nom exact > début du nom > sous-chaîne du nom > lettres dans l'ordre dans le nom > sous-chaîne du chemin > lettres dans l'ordre dans le chemin ; à égalité, la correspondance la plus serrée, puis le nom le plus court.
- Lettres trouvées surlignées (titre et dossier parent).
- 50 résultats affichés, puis « Afficher plus » (+100).
- Même moteur dans la palette Ctrl+K (30 résultats max), qui ne lit plus jamais de contenu.
- Bureau et web : les pièces jointes, tâches et évènements sont aussi cherchables par leur nom ; Android : l'arborescence déjà chargée (aucune entrée/sortie).

### Mode Contenu

- 2 caractères minimum, délai de 350 ms après la dernière frappe.
- Résultats plafonnés à 300 (« 300+ fichiers — précisez la recherche »).
- Annulée dès qu'on change de mode, qu'on retape ou qu'on ferme ; les anciens résultats restent affichés pendant le calcul.
- Le moteur travaille par tranches de 8 ms et rend la main à la boucle d'évènements entre deux tranches : l'interface reste fluide.

### Assistant

L'outil `search` de l’Assistant garde exactement ses résultats (fixture de référence générée avec l'ancien moteur : 38 requêtes identiques) et ses garde-fous (dossiers verrouillés/autorisés jamais lus). Il passe par le même moteur découpé en tranches, donc il ne fige plus l'interface non plus. Voir `docs/assistant-ia.md`.

## Causes du gel (v0.5.5)

1. **Lecture du contenu de tout le coffre à chaque frappe**, y compris pour une simple recherche de nom.
2. **Aucune annulation** : chaque frappe lançait une recherche complète qui continuait après la suivante ; elles s'empilaient dans le processus principal d'Electron.
3. **Normalisation coûteuse** : `normalize('NFD')` + expression régulière caractère par caractère sur chaque note (`foldWithMap`), sans cache.
4. **Aucun cache** : les notes étaient relues et re-découpées (frontmatter/corps) à chaque recherche, tags extraits à chaque requête.
5. **Rendu sans plafond** : des milliers de lignes de résultats montées d'un coup, ce qui bloque le rendu.
6. La palette Ctrl+K utilisait la même recherche de contenu.

## Architecture

- `lib/search/nameSearch.ts` — index des noms en mémoire (chaînes pliées + masque de lettres pour rejeter vite), recherche en sous-séquence « fenêtre la plus serrée », surlignage rapporté sur le texte d'origine.
- `lib/search/useNameIndex.ts` — construit l'index depuis l'arborescence déjà chargée (toujours à jour) + extras chargés une fois (`search.listFiles`, tâches, évènements). Deux index concaténés : l'arrivée des extras ne ré-indexe pas l'arbre.
- `lib/search/yieldToEventLoop.ts` — `createSlicer` (tranches de 8 ms), `SearchAbortedError`.
- `lib/search/vaultSearch.ts` — moteur de contenu (renderer/Android) : lectures groupées, cache des notes analysées (plafonné en nombre et en taille), pliage ASCII rapide, `limit`, annulation par `AbortSignal`.
- `apps/desktop/electron/searchEngine.ts` — moteur du processus principal sans import d'Electron (testable) : lectures parallèles (16), cache validé par mtime + taille, parcours des dossiers.
- `apps/desktop/electron/search.ts` — canaux IPC `vault:search` (annule la recherche précédente du même `webContents`), `vault:search-cancel`, `vault:list-files`, `vault:list-tags`.
- Pont `window.search` : `run(query, options)` (+ `limit`), `cancel()`, `listFiles()` — typé dans `types/global.d.ts` et `electron/types.ts`.

## Mesures

Electron réel sous xvfb, coffre synthétique déterministe (notes de 1–4 Ko, ~15 % de pièces jointes), requête « dragon » tapée à 150 ms par lettre. « Latence » = délai entre la dernière frappe et l'affichage du résultat ; « gel max » = plus long intervalle sans traitement de la boucle d'évènements du renderer.

| Coffre | Version | Mode | Latence | Gel max | Tâches longues (>50 ms) |
|---|---|---|---|---|---|
| 3 000 notes | v0.5.5 | recherche unique | 3 450 ms | 1 406 ms | 2 |
| 3 000 notes | v0.5.6 | Noms | 3 ms | ~55 ms | 0 |
| 3 000 notes | v0.5.6 | Contenu | ~840 ms | ~35 ms | 0 |
| 10 000 notes | v0.5.5 | recherche unique | 9 169 ms | 4 333 ms | 3 |
| 10 000 notes | v0.5.6 | Noms | 1–3 ms | ~50 ms | 0 |
| 10 000 notes | v0.5.6 | Contenu | ~1 790 ms | ~90 ms | 0 |

Mesures sur une machine rapide : en valeur absolue, un PC plus lent sera plus lent, mais le rapport reste.

Refaire les mesures :

```bash
pnpm --filter 123ecriture-desktop build:electron
pnpm --filter @123ecriture/mobile build:web   # ou (cd apps/mobile && pnpm build:web)
node scripts/bench-recherche-electron.mjs --mode names   --query dragon --count 10000
node scripts/bench-recherche-electron.mjs --mode content --query dragon --count 3000
# comparer avec une autre version construite ailleurs :
node scripts/bench-recherche-electron.mjs --app /chemin/vers/autre/racine
```

Les tests de performance (vitest, `lib/search/*.test.ts`, `lib/ai/aiRecherchePerf.test.ts`) vérifient en continu : équivalence avec l'ancien moteur, absence de blocage de la boucle d'évènements (> 250 ms), annulation, plafond, cache, Assistant.

## Limites

- La recherche de contenu parcourt toujours tout le coffre (pas d'index de contenu persistant) : le premier passage est « à froid » et prend plusieurs centaines de ms à plusieurs secondes selon la taille et le disque, mais sans geler l'interface et en étant annulable.
- Android (SAF) : lectures à froid non mesurées sur appareil.
- Contenu plafonné à 300 résultats ; Noms : 50 puis « Afficher plus ».
- Pièces jointes cherchables par nom seulement sur desktop/web (l'arborescence Android n'en contient pas).
- Les correspondances « lettres dans l'ordre » sur le chemin peuvent être larges ; elles sont classées en dernier.
- Mémoire des caches de notes : 60 M caractères (processus principal), 40 M (renderer/Android).
- L'adaptateur web garde son moteur historique, simplement découpé en tranches et annulable.
- `components/SearchDialog.tsx` est du code mort, laissé tel quel.
