# Propriétés dynamiques (formules)

Une propriété peut être **calculée** : appuie sur **ƒ** à droite de sa ligne (panneau Propriétés ou bloc en haut de la note), écris une formule, choisis quand la recalculer, puis **Appliquer**.

## Où c'est rangé

Le fichier garde à la fois la **valeur** (à sa place, lisible par Obsidian, la recherche et le graphe) et la **formule**, dans une seule clé technique `_formules` en fin de frontmatter :

```yaml
---
Modifié: 10 décembre 2026 - 23:05
Statut: ⏳ en cours
_formules:
  Modifié: <% tp.file.last_modified_date("D MMMM YYYY - HH:mm") %>
  Statut:
    formule: si(a_tag("fini"), "✅ terminé", "⏳ en cours")
    quand: ouverture
---
```

`quand` : `sauvegarde` (par défaut, forme courte), `ouverture` ou `manuel` (bouton « Appliquer / ↻ Recalculer »). Une formule en erreur ne modifie jamais la valeur ; une valeur identique n'est pas réécrite.

## Fonction pour tout le coffre (Paramètres → Gestion des propriétés)

Le bouton **ƒ Fonction** à côté d'une propriété définit une formule **par défaut pour toutes les notes qui portent déjà cette propriété** (même syntaxe que ci-dessous). Elle est rangée dans la définition de la propriété, dans `.123ecriture/properties.json` (synchronisé, fusion par `id` puis champ par champ) :

```json
{ "id": "…", "name": "Statut", "type": "text",
  "formula": { "formule": "si(a_tag(\"fini\"), \"✅ terminé\", \"⏳ en cours\")", "auto": true, "updatedAt": "2026-12-12T13:00:00.000Z" } }
```

- **👁 Aperçu** lit le coffre par tranches, sans rien écrire : nombre de notes concernées, à mettre à jour, déjà à jour, en erreur, et celles qui gardent leur propre formule, avec quelques exemples avant → après.
- **Appliquer à N notes** (avec confirmation) écrit la valeur dans le frontmatter de chaque note qui change. Seule la ligne de la propriété est remplacée : commentaires, guillemets, espaces, ordre des clés, fins de ligne et corps restent identiques. Si le YAML est trop inhabituel pour un remplacement ligne à ligne vérifié, le bloc est réécrit en entier, comme pour une formule de note, et le résumé le compte. Une note dont la valeur ne change pas n'est pas réécrite. Une note en erreur reste telle quelle. Les notes sans la propriété ne la reçoivent jamais.
- **Synchro** : un cycle avant l'application pour récupérer les versions distantes, écriture hors cycle, puis un seul cycle pour tout envoyer.
- Le travail peut être arrêté (**⏹ Arrêter**). Quitter l'écran l'arrête aussi ; les notes déjà écrites le restent.
- **Mettre à jour automatiquement** : la formule est recalculée à l'ouverture et à l'enregistrement de chaque note qui porte la propriété, seulement si la valeur change. Les données de la note (propriétés, texte, tags) sont prises en compte à l'enregistrement ; les données venues d'autres notes (`liens_entrants()`) et l'heure courante, à l'ouverture, ou pour tout le coffre avec « Appliquer ».
- **Priorité** : une formule posée dans la note (ƒ du panneau, clé `_formules`) l'emporte toujours sur celle du coffre. L'éditeur de formule de la note affiche la fonction du coffre et indique laquelle s'applique ; le ƒ est en couleur dans les deux cas.

## Syntaxe

Il y a deux formes possibles : une **expression** seule (`mots()`), ou du **texte avec des balises** `<% … %>`, comme Templater (`Mis à jour le <% tp.date.now("D MMM") %>`). Aucun JavaScript n'est exécuté : `<%* … %>` est refusé.

| Famille | Fonctions |
|---|---|
| Templater | `tp.date.now(format, jours)`, `tp.date.tomorrow()`, `tp.date.yesterday()`, `tp.file.creation_date(format)`, `tp.file.last_modified_date(format)`, `tp.file.title`, `tp.file.path()`, `tp.file.folder(relatif)`, `tp.file.tags`, `tp.frontmatter.nom` / `tp.frontmatter["nom"]` |
| Dates | `maintenant(format)`, `aujourdhui(format)`, `creation(format)`, `modification(format)`, `format_date(valeur, format)`, `ajouter_jours(date, n, format)`, `jours_entre(a, b)` |
| Fichier | `titre()`, `chemin()`, `dossier()`, `chemin_dossier()`, `mots()`, `caracteres()`, `liens_sortants()`, `tags` |
| Propriétés | `prop("nom")`, `a_prop("nom")`, `a_tag("tag")` |
| Conditions | `si(cond, alors, sinon)`, `cond ? a : b`, `== != < <= > >=`, `et` `ou` `non` (`&&` `\|\|` `!`), `contient(a, b)`, `vide(x)` |
| Texte / nombres | `+ - * / %`, `majuscules()`, `minuscules()`, `longueur()`, `arrondi(x, n)`, `joindre(liste, sep)`, `texte()`, `nombre()` |

Formats de date (comme moment.js / Templater, en français) : `YYYY YY MMMM MMM MM M DD D dddd ddd HH H mm m ss s`, et `[texte]` pour du texte littéral.

## Limites

- `liens_entrants()` n'est pas encore disponible : il faudrait un index des liens, et la fonction renvoie une erreur explicite.
- Une valeur recalculée à la sauvegarde est écrite sur le disque. Le panneau la montre à la réouverture de la note, comme les dates système.
- Renommer une propriété dans Paramètres → Gestion des propriétés ne renomme pas son entrée dans `_formules`.
- Fonction du coffre : sur Android, sans pont de dates de fichier, la date de création vient de la propriété `created` et la date de modification de l'arborescence. Renommer une propriété garde sa fonction, mais pas les `prop("ancien nom")` écrits dans d'autres formules. Une fonction modifiée sur un autre appareil est vue par l'éditeur au plus 10 s après la synchro.
