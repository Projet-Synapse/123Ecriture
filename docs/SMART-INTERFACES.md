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
| `render(valeur, { relPath, body })` | Facultatif : rendu Markdown lisible écrit sous le bloc (voir plus bas). |
| `update(valeur, { relPath, body })` | Facultatif : calcule la valeur à jour, ou `null` si rien ne change. Appelé sur une action de l'appli (sauvegarde, renommage, bouton), **jamais à chaque frappe**. `updateSmartBlocks(texte, ctx)` l'applique à tous les blocs d'une note. |
| Rendu | Carte dans l'éditeur et l'aperçu, rattachée côté interface par type. |

Fonctions utiles : `leadingSmartBlock(corps, type)` pour un bloc en tête, `findSmartBlocks(texte)` pour tous les blocs typés d'un texte, `serializeSmartBlock(type, contenu)` et `smartBlockType(type)`.

## Types

| Type | État | Rôle |
|---|---|---|
| `123-fiche` | Livré (supertags, PR 1) | Valeurs des champs des supertags et supertags de la note. Emplacement `head`. Voir [SUPERTAGS.md](SUPERTAGS.md). Pas de mise à jour automatique. |
| `123-requete` | Livré (Aperçu + `render`) | Requête sur les notes (tags, champs), tableau calculé en direct depuis l'index ; voir SUPERTAGS.md. |
| `123-sommaire` | Futur | Sommaire tenu à jour quand on renomme des titres ou des chapitres. |

## Ajouter un type, par exemple « sommaire »

1. Créer `lib/smartBlocks/types/sommaire.ts`, puis appeler `registerSmartBlockType` avec `placement: 'anywhere'`, un `parse`/`serialize` (liste de titres) et un `update` qui recalcule la liste depuis `ctx.body` et renvoie `null` si elle n'a pas changé. Le test `smartBlocks.test.ts` contient un exemple complet.
2. Importer ce module une fois au démarrage, comme `lib/supertags/dataBlock`.
3. Appeler `updateSmartBlocks` au moment voulu, par exemple à la sauvegarde ou après un renommage. C'est le seul endroit où l'appli réécrit le bloc.
4. Ajouter son rendu dans l'éditeur.

## Contenu généré lisible hors de l'appli

Ce choix concerne les types dont le contenu est **calculé** par l'appli, comme la requête ou le sommaire. La fiche est déjà lisible telle quelle.

**Décision : la source reste dans le bloc, et un rendu Markdown simple est écrit juste en dessous, entre deux commentaires.**

```markdown
```123-sommaire
niveaux: 2
```
<!-- 123-rendu:debut -->
- [Chapitre 1](#chapitre-1)
- [Chapitre 2](#chapitre-2)
<!-- 123-rendu:fin empreinte=9f2c41 -->
```

**Livré (moteur)** : `lib/smartBlocks/rendu.ts` — `refreshRendus(texte, ctx, { force, keep })` écrit ou met à jour le rendu des types qui déclarent `render(valeur, ctx)` dans le registre, `renduAfter` le relit, `fingerprint` calcule l'empreinte (FNV-1a sur le texte normalisé). Premier consommateur : `123-requete` (`render` = tableau Markdown, source = index des liens via `setRequeteSource`), testé avec `refreshRendus`. Branché sur le bouton ⟳ de la carte (Aperçu), avec Remplacer / Garder mes retouches. Restent : la sauvegarde après pause, l'export et « Voir les différences ».

Pourquoi :
- **Lisible partout.** Dans Obsidian, à l'export ou sur GitHub, on voit une vraie liste ou un vrai tableau. Les commentaires HTML sont invisibles en lecture.
- **Source séparée du résultat.** Le bloc garde les paramètres et le rendu peut toujours être régénéré. Dans l'appli, l'ensemble bloc + rendu s'affiche comme une seule carte.
- **Pas de réécriture à chaque frappe.** Le rendu n'est réécrit que sur un événement : sauvegarde après une pause de frappe, renommage d'une note ou d'un titre, bouton ⟳ de la carte, ou **export**. L'export régénère toujours avant d'écrire. Si le résultat n'a pas changé, le fichier n'est pas touché (`update` renvoie `null`).
- Un rendu absent, par exemple pour un bloc écrit à la main, est simplement créé à la prochaine mise à jour.

## Retouches manuelles

On peut modifier le rendu à la main. Le commentaire de fin garde une **empreinte** du dernier rendu écrit par l'appli. À la régénération :
- si le rendu actuel a la même empreinte, il n'a pas été retouché et il est remplacé sans question ;
- s'il a été retouché, l'appli **avertit avant d'écraser**. La carte affiche « ✏️ Retouché à la main » et propose : **Voir les différences**, **Remplacer** (avec une copie du rendu retouché dans `.123ecriture/sauvegardes/`) ou **Garder mes retouches**. Ce dernier choix fige le rendu : la carte passe en mode manuel et n'est plus mise à jour automatiquement jusqu'à ce qu'on clique sur ⟳.
- Moteur : un rendu retouché est renvoyé dans `reports` (`edited`) sans être touché ; `force` (Remplacer / ⟳) le régénère ; `keep` (Garder mes retouches) ajoute le drapeau `fige` au marqueur de fin (`<!-- 123-rendu:fin fige empreinte=… -->`) et le rendu est ensuite signalé `frozen` au lieu d'être mis à jour.
- Rien n'est jamais écrasé en silence. On peut aussi modifier les paramètres du bloc lui-même : ils sont relus à la mise à jour suivante.

## Smart templates (gabarits liés)

Un gabarit reste **lié** aux notes créées à partir de lui. Le lien est rangé dans la fiche (`gabarits: [{ id, version }]`, voir [SUPERTAGS.md](SUPERTAGS.md)), jamais dans le frontmatter. **Livré dans la PR des gabarits multiples :** le lien est écrit à chaque application d'un gabarit et la version du gabarit augmente quand son squelette change.

**Propagation en masse (livrée)** : section Supertags → supertag → 📄 Gabarits → « ⇉ Propager la vN aux notes liées » (code : `lib/supertags/propagation.ts`, `components/supertags/TemplatePropagation.tsx`). L'analyse relit seulement les notes qui portent le supertag (repérées par l'index) et garde celles liées à ce gabarit :
1. **Aperçu.** Les notes liées dont la version est inférieure à celle du gabarit, avec pour chacune les changements prévus : sections ajoutées, sections déplacées, champs ajoutés à la fiche.
2. **Changements autorisés : ajouter ou réorganiser, jamais supprimer.** Les sections absentes sont ajoutées, et les sections existantes sont replacées dans l'ordre du gabarit en déplaçant tout leur contenu. Le texte de l'autrice n'est jamais supprimé ni modifié, et les sections qui ne viennent pas du gabarit restent en place.
3. **Conflits signalés, non résolus automatiquement.** C'est le cas d'une section renommée ou supprimée dans le gabarit alors que la note a l'ancienne, d'un titre en double ou d'une note verrouillée (aiLock). La note est alors listée « à revoir » et n'est pas touchée pour ce point.
4. **Sauvegarde préalable** de chaque fichier dans `.123ecriture/sauvegardes/gabarits-<date>/`, puis **confirmation explicite**.
5. **Annulable.** Le journal `.123ecriture/sauvegardes/derniere-propagation.json` garde le dossier de sauvegarde et l'empreinte de chaque note écrite. « ↶ Annuler la dernière propagation » restaure les copies, sauf les notes modifiées depuis (empreinte différente), qui sont listées. Une vérification finale refuse toute réorganisation qui perdrait une ligne (conflit « Réorganisation refusée »).
6. Après succès, la version du lien de chaque note est mise à jour.

## Limites actuelles

- Rendu en carte : livré pour `123-fiche` (éditeur Intermédiaire via un StateField CodeMirror — `lib/editor/ficheWidget.ts` — et Aperçu via la règle `fence` de NoteRenderer). Un nouveau type ajoute son widget sur le même modèle.
