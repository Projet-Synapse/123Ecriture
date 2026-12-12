# Supertags

Un **supertag** est un tag qui porte un modèle de champs (inspiré de Tana). Exemple : `#personnage` avec Âge (nombre), Espèce (choix), Faction (lien vers une note). Toute note qui porte le tag, via la propriété `tags` du frontmatter ou un `#personnage` écrit dans le texte, affiche ces champs en tête du panneau **Propriétés**.

## Utiliser

- Section **＃ Supertags** du menu principal (gauche sur PC, barre des sections sur mobile) : la même gestion, en pleine largeur et **sans note ouverte** : liste avec hiérarchie (héritage en retrait) et nombre de notes, création, renommage, suppression (avec confirmation), icône, couleur, champs typés, rôles, et ▦ tableau des notes (clic sur une ligne : bascule sur Notes et ouvre la note). « ⏳ Ouvrir la Frise » bascule sur la Frise filtrée sur le supertag. C'est le même composant que l'onglet latéral : les deux restent synchronisés.
- Barre latérale droite de Notes (bouton ◀) → onglet **＃ Supertags**, toujours disponible avec une note ouverte : créer un supertag, choisir son icône et sa couleur, son parent (« Hérite de »), et ses champs. Chaque champ a un type (texte, nombre, date, case à cocher, choix, liste, lien vers une note, formule) et, en option, une valeur par défaut, des options (pour un choix) ou une formule.
- Héritage : `#mage` hérite de `#personnage` et reprend ses champs. Un champ du même nom redéfini chez l'enfant remplace celui du parent. Les boucles (A hérite de B qui hérite de A) sont refusées.
- Panneau **Propriétés** d'une note : remplir un champ écrit sa valeur dans le **bloc « fiche »** en tête de la note (voir plus bas), pas dans le frontmatter, réservé aux informations techniques. Un champ vide n'écrit **rien**. Une valeur ancienne encore dans le frontmatter est lue en repli ; dès qu'on la modifie, elle passe dans la fiche et quitte le frontmatter. « ＃ Ajouter un supertag » ajoute le tag à la clé `supertags` de la fiche et y écrit les valeurs par défaut des champs encore absents, sans jamais écraser une valeur existante. Les formules gardent leur définition dans `_formules` (frontmatter, technique).
- Formules : même moteur et même syntaxe que les propriétés dynamiques ([PROPRIETES-DYNAMIQUES.md](PROPRIETES-DYNAMIQUES.md)). La valeur est calculée à l'affichage ; « Écrire » la pose dans la note avec sa formule dans `_formules`, et elle est ensuite recalculée à la sauvegarde.
- ▦ **Tableau des notes** : une ligne par note portant le supertag (ou un de ses descendants), une colonne par champ, tri par clic sur l'en-tête, filtre texte, clic sur une ligne pour ouvrir la note. Les données viennent de l'index des liens : le coffre n'est pas relu.
- **Rôles** (cumulables) : « ⏳ Chronologique » associe un champ de début (et de fin) et fait apparaître les notes dans la **Frise** — voir [FRISE.md](FRISE.md). « 🗺️ Cartographique » fait apparaître les notes sur la **Cartographie**, à la couleur du supertag, avec un filtre par supertag et une liste « À placer » ; la position est l'épingle de la note dans `.123ecriture/maps.json`, jamais le frontmatter — voir [CARTOGRAPHIE.md](CARTOGRAPHIE.md). Type de champ **Date souple** (⏳) : texte libre lu par la frise (« vers 1200 », « XIIe siècle »…).
- Éditeur (PC) : les `#tags` qui portent un supertag prennent sa couleur, avec un soulignement pointillé discret.

## Relations dans les deux sens

Un champ de type **lien** (par exemple « Faction » → `[[Les Ailés]]`) peut déclarer une **relation inverse**, par exemple « Membres ». Le réglage se fait dans la section Supertags → champ → « Relation inverse ». La note visée, ici « Les Ailés », affiche alors en tête de ses **Propriétés** une liste « ↩ Membres (n, via « Faction » de #personnage) », et un clic ouvre la note.

- La liste est **calculée** depuis l'index des liens (tags + données de chaque note, fiche comprise). Rien n'est écrit dans les fichiers, et le coffre n'est pas relu. Elle n'est recalculée que si l'index ou les supertags changent, jamais à la frappe.
- Héritage compris : un `#mage` qui hérite de `#personnage` compte aussi.
- Résolution : nom de note sans dossier, sans casse ni accents (`[[Factions/Les Ailés|alias]]` → « Les Ailés »). La valeur peut être un lien, une liste de liens ou un simple nom.
- Homonymes : liens résolus par chemin (voir plus bas), chaque note reçoit sa propre liste inverse.

## Résolution des liens (relations, cohérence)

Comme dans Obsidian : `[[Dossier/Nom]]` vise la note dont le chemin finit par ce dossier et ce nom ; `[[Nom]]` vise la note de ce nom, et s'il y a des homonymes, celle du même dossier que la note qui écrit le lien, sinon le chemin le plus court. Deux notes homonymes ne se confondent plus.

## Guide pour l'Assistant

Chaque supertag a un champ **« Guide pour l'Assistant »** (2000 caractères au plus) : des consignes sur les notes de ce type. Quand la note ouverte porte ce supertag (ou un enfant), ses consignes et celles des parents sont ajoutées au prompt de l'Assistant, juste après la note jointe.
- Elles ne sont jointes **qu'avec la note** : note verrouillée 🔒 (aiLock), hors des dossiers autorisés, ou non jointe, alors pas de guide.
- Tags lus dans l'index (mis à jour à la sauvegarde), pas à chaque frappe.
- La note jointe est le corps sans frontmatter, **fiche comprise** : l'Assistant lit les valeurs de la fiche de la note courante.
- Code : `lib/supertags/guide.ts`, `buildEllieSystemPrompt` (`lib/ai/ellieChat.ts`).

## Recherche et Assistant : lecture des fiches

La recherche du coffre (`lib/search/vaultSearch.ts`), qui sert aussi l'outil `search` de l'Assistant, compte les valeurs de la fiche comme des propriétés (`[Faction:Ailés]`) et ses supertags comme des tags (requêtes strictes : groupes, requêtes). Le corps n'est pas modifié. Constat de vérification : l'Assistant **ne lit pas l'index des liens** ; il lit les fiches par `read_note` (texte brut, fiche comprise) et par la recherche. La recherche de fichiers garde son comportement historique pour `tag:` (mots-clés du texte seulement).

## Requêtes (bloc `123-requete`)

Dans n'importe quelle note :

````
```123-requete
requete: tag:personnage [Faction:Ailés]
colonnes: [Âge, Faction]
tri: -Âge
limite: 50
```
````

- Même syntaxe que la recherche et les groupes du graphe (`tag:`, `[Champ:valeur]`, `path:`, `file:`, ET/OU/NON). Les mots libres (texte des notes) sont refusés : seul l'index est lu, jamais le coffre entier.
- **Aperçu** : tableau calculé en direct (recalculé quand l'index change), noms de notes cliquables. `tri` : colonne (`-` = décroissant), sinon le titre. `limite` : 100 par défaut, 500 au plus.
- **Version lisible hors appli** : le type déclare `render` (premier consommateur du moteur `123-rendu`, voir SMART-INTERFACES.md) ; le tableau Markdown est prêt et testé.
- **⟳ Mettre à jour la version texte** (carte de l'Aperçu) écrit le tableau Markdown sous le bloc, entre les marqueurs `123-rendu` (empreinte). Si cette version a été retouchée à la main : « ⚠️ … Remplacer · Garder mes retouches » (Garder = rendu figé, plus jamais réécrit sans ⟳ + Remplacer). L'Aperçu masque cette version texte (la carte suffit).
- Limites actuelles : dans l'éditeur (Source / Intermédiaire) le bloc et sa version texte restent du texte ; pas de mise à jour automatique à la sauvegarde ni à l'export ; pas encore de « Voir les différences ».
- Code : `lib/supertags/requete.ts`, `components/supertags/RequeteCardView.tsx`.

## Rangement suggéré

Chaque supertag peut avoir un **dossier conseillé** (réglage « Dossier », ex. `Monde/Personnages`), hérité par ses enfants. Une note qui porte ce supertag hors de ce dossier affiche en tête de ses Propriétés : « 📁 Ranger dans « Monde/Personnages » ? — Déplacer · Plus tard ».
- Rien ne bouge sans clic. « Plus tard » masque la suggestion pour cette note jusqu'au prochain lancement.
- « Déplacer » crée les dossiers manquants puis fait le déplacement habituel de l'explorateur : liens mis à jour comme pour un renommage.
- Une note déjà rangée dans le dossier conseillé d'un de ses supertags (ou un sous-dossier) n'a pas de suggestion.
- Code : `lib/supertags/placement.ts`, `components/supertags/PlacementHint.tsx`. Limite : si une note du même nom existe déjà dans le dossier, le déplacement échoue (erreur journalisée, rien n'est écrasé).

## Cohérence du monde

L'appli **signale**, sans rien modifier :
- un champ **obligatoire** vide (case « Obligatoire » dans le réglage du champ) ;
- un **lien** vers une note qui ne porte pas le **supertag attendu** (réglage « Supertag attendu » d'un champ lien, ses descendants comptent), ou vers une note absente ;
- des **dates incohérentes** : fin avant début, pour les supertags au rôle ⏳ Chronologique.

Où : petites lignes « ⚠️ … » en tête des Propriétés de la note, et encart repliable « ⚠️ Cohérence : n point(s) dans m note(s) » dans la section ＃ Supertags (clic = ouvrir la note). Tout est calculé depuis l'index des liens (`lib/supertags/coherence.ts`) : pas de relecture du coffre, pas de calcul à la frappe. Les liens sont résolus **par chemin** (voir Relations).

## Gabarits multiples

Un supertag peut avoir **plusieurs gabarits**. Un gabarit est un squelette de note en Markdown (titres, sections). On les règle dans la section **＃ Supertags** → un supertag → **📄 Gabarits** : nom, squelette (enregistré à la sortie du champ), suppression avec confirmation. Chaque modification du squelette augmente la **version** du gabarit (v1, v2…). Les gabarits des parents sont proposés aussi (`#mage` propose ceux de `#personnage`).

- **À l'ajout d'un supertag** (Propriétés → « ＃ Ajouter un supertag »), si des gabarits existent : choix d'un gabarit ou « Sans gabarit ».
- **Depuis la section** : « 📝 Nouvelle note #tag », avec le nom de la note puis le choix du gabarit. La note est créée puis ouverte.
- Effet : le supertag et les valeurs par défaut vont dans la fiche, et le **lien vers le gabarit** y est toujours écrit (`gabarits: [{id, version}]`). Le squelette est ajouté au corps **sans jamais rien effacer** : il est copié en entier si le corps est vide, sinon seules les sections (titres) absentes sont ajoutées à la fin.
- Le lien note → gabarit sert de base aux *smart templates*, qui propageront la structure d'un gabarit à ses notes : voir [SMART-INTERFACES.md](SMART-INTERFACES.md).

```json
"templates": [ { "id": "st-…", "name": "Fiche complète", "body": "## Apparence\n\n## Histoire\n", "version": 3 } ]
```

## Bloc « fiche » (données des supertags)

Les valeurs des champs vivent dans un bloc de code délimité, langage `123-fiche`, une [interface intelligente](SMART-INTERFACES.md) de type « fiche »,, placé **en tête du corps**, juste après le frontmatter (lignes vides tolérées avant) :

````markdown
---
created: 2026-12-12
---

```123-fiche
supertags: [personnage]
Âge: 900
Faction: '[[Les Ailés]]'
```

Texte de la note…
````

Pourquoi ce format :
- **Lisible partout** : dans Obsidian ou sur GitHub, c'est un bloc de code affiché en texte brut, sans plugin.
- **Robuste à la synchro** : YAML à plat, une valeur par ligne, donc une fusion ligne à ligne touche rarement deux valeurs à la fois.
- **Rapide** : le bloc n'est cherché qu'en tête du corps (coût constant, pas de parcours du texte) et lu avec le même parseur YAML que le frontmatter.
- **Supertags dans la fiche** : la clé `supertags` porte les supertags ajoutés depuis l'appli. La propriété `tags` du frontmatter et les `#tag` du texte restent reconnus.

Clés réservées de la fiche : `supertags` et `gabarits` (liens vers les gabarits d'origine). Règles : priorité à la fiche, puis au frontmatter en repli, avec des noms de clés comparés sans casse. Un YAML cassé est ignoré sans erreur et le texte reste intact. Une fiche vidée est supprimée. Un bloc `123-fiche` plus bas dans le texte n'est **pas** lu. L'index des liens, donc le tableau ▦, la Frise, le graphe et les requêtes, ainsi que le panneau Propriétés et les formules (`tags`) lisent la fiche (lib/graph/graphFacets → extractNoteFacets). Code : `lib/supertags/dataBlock.ts`.

### Carte de la fiche dans l'éditeur

- **Mode Intermédiaire** (web, Electron et éditeur Android, même extension CodeMirror : `lib/editor/ficheWidget.ts`) : le bloc est remplacé par une carte « 📇 Fiche » avec les supertags, un repère « 📄 gabarit lié » et une ligne par champ. **Clic sur une valeur** → champ de saisie ; **Entrée** ou sortie du champ enregistre, **Échap** annule. Le type est conservé (nombre, liste séparée par des virgules, oui/non) ; une valeur vidée retire le champ. « ＋ Champ » ajoute une ligne `Champ : valeur`. Les `[[liens]]` des valeurs sont cliquables.
- **Revenir au texte brut** : bouton « ✎ Texte brut » (le curseur entre dans le bloc, le YAML réapparaît ; la carte revient quand le curseur en sort), ou mode **Source**, qui montre toujours le texte brut.
- **Mode Aperçu** : même carte en lecture seule (`components/supertags/FicheCardView.tsx`), liens cliquables.
- Un YAML illisible affiche « ⚠️ Contenu illisible » au lieu des champs, sans rien réécrire.
- Seule la tête du document est lue pour trouver le bloc ; rien n'est écrit sans saisie.

### Migrer les anciennes notes

Section **＃ Supertags** → encart « 🗂️ Fiches : valeurs encore dans le frontmatter », visible seulement s'il reste des notes concernées, repérées via l'index et sans parcourir le coffre :
1. **Analyser** relit uniquement les notes candidates et affiche le nombre de notes et de valeurs à déplacer.
2. **Migrer N note(s)**, puis **Confirmer** : chaque fichier modifié est d'abord copié tel quel dans `.123ecriture/sauvegardes/fiches-<date>/<chemin>`, puis réécrit.
Seules les clés qui sont des champs d'un supertag porté par la note sont déplacées. Les clés techniques (`tags`, `aliases`, `created`/`modified`, `cssclasses`, `_formules`, clés commençant par `_`…) ne bougent jamais. Rien n'est automatique.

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

- Le dossier de sauvegarde de la migration est dans `.123ecriture/` : il suit les règles de synchro de ce dossier.

- Renommer un supertag ou un champ ne renomme pas les tags et les clés déjà écrits dans les notes. Supprimer un supertag ne touche aucune note.
- Les sous-tags ne comptent pas : `#personnage/mage` n'est pas `#personnage`. Il faut utiliser l'héritage.
- Le tableau dépend de l'index des liens : une note aux propriétés très volumineuses (> 4000 caractères en JSON) y apparaît avec des cellules vides.
- La couleur des tags dans l'éditeur n'est pas encore appliquée dans l'éditeur Android (WebView).
