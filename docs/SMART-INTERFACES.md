# Interfaces intelligentes (blocs typés)

Une **interface intelligente** est un bloc typé placé dans une note. L'appli le lit, l'affiche et, selon son type, en tient le contenu à jour. Hors de l'appli (Obsidian, GitHub, un éditeur de texte), ça reste du Markdown lisible : un simple bloc de code.

## Syntaxe commune

Un bloc de code délimité dont le langage est `123-<type>` :

``````markdown
```123-fiche
supertags: [personnage]
Âge: 900
```
``````

- Le préfixe `123-` évite toute collision avec un vrai langage de code.
- Le contenu dépend du type. YAML à plat pour la fiche : une valeur par ligne, ce qui rend les fusions de synchro plus sûres.
- Emplacement : selon le type, `head` (seulement en tête du corps, juste après le frontmatter, lu à coût constant) ou `anywhere` (n'importe où dans le texte).

## Registre des types

Code : `apps/mobile/lib/smartBlocks/smartBlocks.ts`. Chaque type s'enregistre avec `registerSmartBlockType({ type, label, placement, parse, serialize, update? })` :

| Élément | Rôle |
|---|---|
| `parse(contenu)` | Transforme le contenu brut en valeur, sans jamais lever d'erreur : un contenu cassé est ignoré. |
| `serialize(valeur)` | Transforme la valeur en contenu brut. `''` supprime le bloc. |
| `update(valeur, { relPath, body })` | Facultatif : calcule la valeur à jour, ou `null` si rien ne change. Appelé sur une action de l'appli (sauvegarde, renommage, bouton), **jamais à chaque frappe**. `updateSmartBlocks(texte, ctx)` l'applique à tous les blocs d'une note. |
| Rendu | Carte dans l'éditeur et l'aperçu, rattachée côté interface par type. |

Fonctions utiles : `leadingSmartBlock(corps, type)` pour un bloc en tête, `findSmartBlocks(texte)` pour tous les blocs typés d'un texte, `serializeSmartBlock(type, contenu)` et `smartBlockType(type)`.

## Types

| Type | État | Rôle |
|---|---|---|
| `123-fiche` | Livré (supertags, PR 1) | Valeurs des champs des supertags et supertags de la note. Emplacement `head`. Voir [SUPERTAGS.md](SUPERTAGS.md). Pas de mise à jour automatique. |
| `123-requete` | Prévu (PR 6) | Requête sur les notes (par exemple tous les #personnage de la faction X), avec un tableau calculé en direct. |
| `123-sommaire` | Futur | Sommaire tenu à jour quand on renomme des titres ou des chapitres. |

## Ajouter un type, par exemple « sommaire »

1. Créer `lib/smartBlocks/types/sommaire.ts`, puis appeler `registerSmartBlockType` avec `placement: 'anywhere'`, un `parse`/`serialize` (liste de titres) et un `update` qui recalcule la liste depuis `ctx.body` et renvoie `null` si elle n'a pas changé. Le test `smartBlocks.test.ts` contient un exemple complet.
2. Importer ce module une fois au démarrage, comme `lib/supertags/dataBlock`.
3. Appeler `updateSmartBlocks` au moment voulu, par exemple à la sauvegarde ou après un renommage. C'est le seul endroit où l'appli réécrit le bloc.
4. Ajouter son rendu dans l'éditeur.

## Limites actuelles

- Le rendu en carte dans l'éditeur n'est pas encore branché : un bloc s'affiche comme un bloc de code. La fiche s'édite par le panneau Propriétés.
