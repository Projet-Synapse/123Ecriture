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
- Les formules sont **par note**. Il n'y a pas encore de formule commune à toutes les notes d'une propriété.
- Une valeur recalculée à la sauvegarde est écrite sur le disque. Le panneau la montre à la réouverture de la note, comme les dates système.
- Renommer une propriété dans Paramètres → Gestion des propriétés ne renomme pas son entrée dans `_formules`.
