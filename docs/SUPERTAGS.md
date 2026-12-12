# Supertags

Un **supertag** est un tag qui porte un modèle de champs (inspiré de Tana). Exemple : `#personnage` avec Âge (nombre), Espèce (choix), Faction (lien vers une note). Toute note qui porte le tag, via la propriété `tags` du frontmatter ou un `#personnage` écrit dans le texte, affiche ces champs en tête du panneau **Propriétés**.

## Utiliser

- Section **＃ Supertags** du menu principal (gauche sur PC, barre des sections sur mobile) : la même gestion, en pleine largeur et **sans note ouverte** : liste avec hiérarchie (héritage en retrait) et nombre de notes, création, renommage, suppression (avec confirmation), icône, couleur, champs typés, rôles, et ▦ tableau des notes (clic sur une ligne : bascule sur Notes et ouvre la note). « ⏳ Ouvrir la Frise » bascule sur la Frise filtrée sur le supertag. C'est le même composant que l'onglet latéral : les deux restent synchronisés.
- Barre latérale droite de Notes (bouton ◀) → onglet **＃ Supertags**, toujours disponible avec une note ouverte : créer un supertag, choisir son icône et sa couleur, son parent (« Hérite de »), et ses champs. Chaque champ a un type (texte, nombre, date, case à cocher, choix, liste, lien vers une note, formule) et, en option, une valeur par défaut, des options (pour un choix) ou une formule.
- Héritage : `#mage` hérite de `#personnage` et reprend ses champs. Un champ du même nom redéfini chez l'enfant remplace celui du parent. Les boucles (A hérite de B qui hérite de A) sont refusées.
- Panneau **Propriétés** d'une note : remplir un champ écrit sa valeur dans le frontmatter, sous le nom du champ (clé YAML simple, lisible par Obsidian). Un champ vide n'écrit **rien**. « ＃ Ajouter un supertag » ajoute le tag à `tags` et écrit les valeurs par défaut et les formules des champs encore absents, sans jamais écraser une valeur existante.
- Formules : même moteur et même syntaxe que les propriétés dynamiques ([PROPRIETES-DYNAMIQUES.md](PROPRIETES-DYNAMIQUES.md)). La valeur est calculée à l'affichage ; « Écrire » la pose dans la note avec sa formule dans `_formules`, et elle est ensuite recalculée à la sauvegarde.
- ▦ **Tableau des notes** : une ligne par note portant le supertag (ou un de ses descendants), une colonne par champ, tri par clic sur l'en-tête, filtre texte, clic sur une ligne pour ouvrir la note. Les données viennent de l'index des liens : le coffre n'est pas relu.
- **Rôles** (cumulables) : « ⏳ Chronologique » associe un champ de début (et de fin) et fait apparaître les notes dans la **Frise** — voir [FRISE.md](FRISE.md). « 🗺️ Cartographique » fait apparaître les notes sur la **Cartographie**, à la couleur du supertag, avec un filtre par supertag et une liste « À placer » ; la position est l'épingle de la note dans `.123ecriture/maps.json`, jamais le frontmatter — voir [CARTOGRAPHIE.md](CARTOGRAPHIE.md). Type de champ **Date souple** (⏳) : texte libre lu par la frise (« vers 1200 », « XIIe siècle »…).
- Éditeur (PC) : les `#tags` qui portent un supertag prennent sa couleur, avec un soulignement pointillé discret.

## Raccourcis clavier (PC)

Alt+1 à Alt+9 sautent aux neuf premières sections dans l'ordre du menu, et **Alt+0** toujours à la dernière (Paramètres). Ordre actuel : Notes, Graphique, Tables, Tâches, Calendrier, Frise, Cartographie (Alt+7), Occurrences, Supertags (Alt+9), Assistant (sans chiffre : clic ou palette Ctrl/Cmd+K), Paramètres (Alt+0).

## Où c'est rangé

`.123ecriture/supertags.json`, dans le coffre : caché de l'explorateur et synchronisé, comme `properties.json`.

```json
{ "version": 1, "supertags": [ { "id": "st-…", "name": "mage", "extends": "st-…", "color": "#7c6cf0", "icon": "🧙",
  "fields": [ { "id": "st-…", "name": "École", "type": "choice", "options": ["Feu", "Eau"], "default": "Feu" } ],
  "roles": { "chronological": { "start": "<id du champ début>", "end": "<id du champ fin>" }, "cartographic": {} } } ] }
```

Le champ « roles » est facultatif (absent = aucun rôle) ; un rôle inconnu est conservé tel quel.

Conflit de synchro : s'il existe une base commune, la fusion se fait par supertag, puis par clé et par champ. Sinon, c'est une union par supertag, et pour un même supertag la version modifiée le plus récemment gagne. Un supertag supprimé sur un appareil peut alors revenir, mais rien n'est perdu. Le fichier n'est écrit que lorsque son contenu change, et un JSON cassé est sauvegardé en `.corrupt-*` avant d'être réécrit.

## Limites

- Renommer un supertag ou un champ ne renomme pas les tags et les clés déjà écrits dans les notes. Supprimer un supertag ne touche aucune note.
- Les sous-tags ne comptent pas : `#personnage/mage` n'est pas `#personnage`. Il faut utiliser l'héritage.
- Le tableau dépend de l'index des liens : une note aux propriétés très volumineuses (> 4000 caractères en JSON) y apparaît avec des cellules vides.
- La couleur des tags dans l'éditeur n'est pas encore appliquée dans l'éditeur Android (WebView).
