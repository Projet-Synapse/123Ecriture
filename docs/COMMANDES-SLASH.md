# Commandes slash

Taper `/` **en début de ligne ou après un espace**, dans l'éditeur (Source et Intermédiaire, PC, web et Android), ouvre un menu flottant près du curseur. Le bouton **/** de la barre d'outils (groupe « Divers ») ouvre le même menu à la position du curseur — pratique sur téléphone.

## Utilisation

- **↑ ↓** pour naviguer, **Entrée** pour appliquer, **Échap** pour fermer ; au toucher/clic, on choisit l'entrée directement.
- Ce qu'on tape après `/` filtre la liste (accents et majuscules ignorés, plusieurs mots possibles : `/titre 2`, `/callout danger`). Le nom passe avant les mots-clés.
- Le `/xxx` est retiré, puis la commande s'applique, en **une seule** annulation (Ctrl+Z).
- Le menu ne s'ouvre pas dans un frontmatter, un bloc de code (``` ou ~~~), du code en ligne, un lien (`[texte]`, `](url)`), un lien interne `[[…`, une occurrence `{{…`, une balise HTML, ni collé à un mot (`et/ou`, URL, chemin).
- Bouton **/** : écrit un `/` au curseur (précédé d'une espace si on est collé à un mot) et ouvre le menu. Il ne remplace jamais la sélection. Dans un code, un lien ou une URL il n'écrit rien et affiche une explication.

## Commandes

| Rubrique | Commandes |
| --- | --- |
| Titres | Titre 1, 2, 3 |
| Listes | Liste à puces, Liste numérotée, Case à cocher |
| Blocs | Citation, Callout (note, info, astuce, attention, danger), Bloc de code, Tableau, Séparateur |
| Insérer | Lien interne `[[ ]]`, Occurrence `{{ }}`, Tag, Lien web, Date du jour (AAAA-MM-JJ), Heure actuelle, Image ou pièce jointe, Insérer un modèle |
| Mise en forme | Gras, Italique, Barré, Souligné, Code en ligne, Centrer / Aligner à droite / Justifier |
| Application | Formater le fichier |

Lien interne et Occurrence laissent le curseur entre les délimiteurs et enchaînent sur l'autocomplétion des notes / des mots.

## Où est le code

- `lib/editor/slashCommands.ts` — catalogue, déclenchement, filtrage, application (pur, testé).
- `lib/editor/slashInsertions.ts` — insertions de texte (blocs, date, squelettes), partagées avec la barre d'outils.
- `lib/editor/slashMenu.ts` — source d'autocomplétion CodeMirror, bouton « / » (`openSlashMenu`), styles du menu.
- Le menu est une source de plus du `autocompletion()` unique de `MdxEditor.tsx` (PC/web) et de `webview/editor-entry.tsx` (Android). Sur Android il s'ouvre **au-dessus** du curseur (`aboveCursor`) pour rester visible avec le clavier. Les actions de l'appli (pièce jointe, modèle, formater) passent par le pont WebView (message `slashApp`) et les mêmes fonctions que les boutons de la barre dans `NotesScreen.tsx`.
- Les mises en forme existantes (titres, listes, gras, alignement…) viennent du **registre de la barre** (`NOTES_TOOLBAR_ACTIONS`) : une seule implémentation.
- Après modification de `editor-entry.tsx` ou de ces fichiers : `pnpm --filter @123ecriture/mobile build:editor-web`.

## Épingler des commandes dans la barre

Paramètres → Éditeur → Barre d'outils Notes : huit boutons « Insérer… » sont proposés dans **Boutons masqués** (absents par défaut) — ☑ case à cocher, 💬 callout, { } bloc de code, ― séparateur, 📅 date du jour, [[ ]] lien interne, {{ }} occurrence, # tag. On les glisse dans un groupe comme les autres boutons. Ils ne sont jamais ajoutés d'office (`PINNABLE_ONLY_TOOLBAR_IDS`, `notesToolbarActions.ts`).
