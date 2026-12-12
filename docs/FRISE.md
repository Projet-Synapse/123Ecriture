# Frise chronologique

La **Frise** (section ⏳ de la barre de navigation, aussi dans la palette Ctrl/Cmd+K → « Aller à Frise ») affiche toutes les notes qui portent un supertag au rôle **Chronologique**, héritage compris.

## Activer une frise

1. Barre latérale droite → **＃ Supertags** → choisir un supertag (ex. #evenement).
2. Section **Rôles** → cocher **⏳ Chronologique**.
   - Si le supertag (ou un parent) a déjà un champ date, il est associé : « Début », « Date », « Naissance »… pour le début, « Fin », « Mort »… pour la fin.
   - Sinon, deux champs **Début** et **Fin** de type *Date souple* sont créés.
   - Les menus **Début** / **Fin** permettent d'associer n'importe quel champ Date, Date souple, Texte ou Nombre (hérités compris). Fin vide = événement ponctuel.
3. Les supertags enfants héritent du rôle (#bataille hérite de #evenement) ; il se règle sur le parent.
4. **🗺️ Cartographique** (cumulable) place les notes sur la Cartographie — voir [CARTOGRAPHIE.md](CARTOGRAPHIE.md).

Une note apparaît dès que son champ de début contient une date lisible. La frise n'écrit rien dans les notes.

## Dates souples

Calendrier grégorien classique, saisie souple (lib/timeline/flexDate.ts) :

| Saisie | Sens |
|---|---|
| 1200 · 1200-05 · 1200-05-14 | année, mois, jour (ISO) |
| 14/05/1200 · 05/1200 · 14 mai 1200 · mai 1200 | formats français |
| vers 1200 · ~1200 · env. 1200 · circa 1200 · 1200 ? | approximatif (losange en pointillés, barre en dégradé) |
| -500 · 500 av. J.-C. · 500 BC | avant notre ère |
| années 1920 · 1920s · XIIe siècle · 12e siècle · IIe millénaire | décennie, siècle, millénaire |
| 1200–1250 · 1200 - 1250 · 1200..1250 · de 1200 à 1250 | période (dans le seul champ de début) |

Une date seule couvre sa précision : « 1200 » occupe toute l'année (bande pâle derrière le losange quand on zoome).

## Utiliser la frise

- Molette (ou pincement du pavé tactile) : zoom autour du curseur, du millénaire au jour, avec transition douce. Molette horizontale : déplacement ; Maj + molette : défilement vertical.
- Glisser : déplacement (avec inertie). Boutons **−**, **＋**, **Tout voir**.
- Survol : aperçu (titre, supertag, dates, premiers champs). Clic : ouvre la note.
- Pastilles en haut : filtre par supertag. Le bouton **⏳ Voir dans la frise** de l'onglet Supertags ouvre la frise filtrée sur ce supertag et ses descendants.
- Android : glisser pour se déplacer, pincer pour zoomer, appui = aperçu avec « Ouvrir la note ».

## Comment c'est fait (fluidité)

- Données : l'index des liens (tags + propriétés de chaque note), jamais de relecture du coffre ; extraction par tranches de 8 ms, annulée si l'index change.
- Couloirs : rangement glouton sans chevauchement (libellé compris), calculé par palier de zoom (puissance de 2) et mis en cache ; au-delà de 400 couloirs, chevauchement accepté.
- Chaque image ne parcourt que les éléments visibles (dichotomie sur les débuts triés + maximum courant des fins). Web/Electron : un seul canvas, redessiné uniquement pendant une animation. Android : react-native-svg limité aux éléments visibles.

Mesures (coffre synthétique de 2000 événements) : extraction ≈ 10-13 ms, couloirs ≈ 2 ms ; calcul par image p95 < 0,1 ms (timelineLayout.test.ts) ; dans Chrome sans écran : 60 img/s en zoom continu et en déplacement, aucune image > 34 ms.

## Limites

- Les valeurs viennent de l'index des liens : une note aux propriétés très volumineuses (> 4000 caractères en JSON) n'y a pas ses champs, elle n'apparaît pas.
- Pas de calendrier inventé ; années de -999 999 à 999 999.
- Une ancienne version de l'app (≤ 0.5.7) ignore les rôles et le type « Date souple » (affiché comme Texte) ; si on y modifie ce supertag, le type redevient Texte (la frise lit quand même le champ).
