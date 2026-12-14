# Cartographie

La **Cartographie** affiche des cartes de ton monde imaginaire : une carte est une **image du coffre** (dessin, scan, export d'un logiciel de cartes) déclarée comme carte. Ce n'est pas une carte du monde réel. On y pose des **épingles** qui renvoient à des notes.

## Où c'est rangé

`.123ecriture/maps.json`, dans le coffre : caché de l'explorateur et synchronisé, comme `supertags.json`.

```json
{ "version": 1, "maps": [ { "id": "map-…", "name": "Monde", "image": "Cartes/monde.png", "width": 8000, "height": 6000,
  "updatedAt": "…", "pins": [ { "id": "pin-…", "x": 0.42, "y": 0.37, "note": "Lieux/Port-Réal.md", "updatedAt": "…" } ] } ] }
```

- `x` et `y` sont **relatifs à l'image** (0 = bord gauche/haut, 1 = bord droit/bas) : remplacer l'image par une version plus grande ou plus petite du même dessin ne décale pas les épingles.
- Retirer une carte ne supprime ni l'image ni les notes.

### Pourquoi un fichier de configuration plutôt que le frontmatter

- Une épingle appartient à une **carte** : une même note peut être épinglée sur plusieurs cartes (monde, région, ville), ce que le frontmatter rendrait vite illisible.
- Déplacer une épingle **ne réécrit aucune note** : pas de date de modification changée, pas de conflit de synchro sur le texte.
- La carte s'affiche sans relire le coffre.
- Contrepartie : renommer une note hors de l'app peut casser le lien de l'épingle ; l'app retrouve alors la note par son nom de fichier (voir Limites).

## Synchro

Fichier listé dans les métadonnées synchronisées (desktop, Android SAF, Android cloud). Conflit : avec une base commune, fusion structurée par carte puis par épingle (id) ; sans base, union par carte et par épingle, la version modifiée le plus récemment gagne. Une épingle supprimée sur un appareil peut alors revenir, mais rien n'est perdu. Le fichier n'est écrit que si son contenu change, et un JSON cassé est sauvegardé en `.corrupt-*` avant d'être réécrit.

## Utiliser la section 🗺️ Cartographie

Barre de gauche sur PC (juste après ⏳ Frise, raccourci **Alt+7**), barre des sections en bas sur téléphone.

1. **＋ Carte** : choisis une image du coffre (liste filtrable des images, pièces jointes comprises sur PC) ou **⤓ Importer une image…**. Le nom de la carte reprend celui du fichier. Les pastilles en haut permettent de passer d'une carte à l'autre (nombre d'épingles affiché).
2. **Se déplacer** : molette = zoom autour du curseur (animé), glisser = déplacer, Maj + molette ou molette horizontale = déplacer ; au tactile, pincer pour zoomer et glisser. Boutons **−**, **＋**, **Tout voir**.
3. **Ajouter une épingle** : appui long (≈ 0,5 s) sur la carte, ou bouton **📍 Épingle** puis clic. Une fenêtre propose les notes du coffre (filtre par nom) ou **＋ Créer la note « … »**.
4. **Déplacer** : glisser l'épingle. **Ouvrir la note** : clic sur l'épingle (PC) ; au tactile, l'appui ouvre une fiche *Ouvrir la note / Changer de note / Supprimer*.
5. Liste **Épingles** (à droite sur PC, sous la carte sur téléphone) : clic = ouvrir la note, 🗑 = supprimer l'épingle.
6. **Retirer** retire la carte de la section (l'image et les notes restent dans le coffre).

Une épingle dont la note a disparu est grise avec ⚠ ; si la note a seulement été renommée/déplacée hors de l'app, elle est retrouvée par son nom de fichier.

## Comment c'est fait (fluidité)

- Une seule image transformée (translation + échelle) : zoomer ou déplacer ne redessine aucun pixel, la carte de 8000 px coûte autant qu'une de 800 px. Calcul par image en O(1) + épingles visibles (lib/maps/mapViewport.ts) ; la vue vit dans une ref, React n'est re-rendu qu'une fois par image et seulement pendant un geste ou une animation.
- Android : l'image est décodée à 2048 px au plus (limite de texture), puis agrandie : au zoom maximal, une très grande carte est un peu floue sur téléphone.
- L'image est lue une seule fois par carte ; la liste des notes vient de l'arborescence déjà en mémoire (aucune lecture du coffre).
- Mesures (Chrome sans écran, image 8000 × 6000) : 59-60 images/s en zoom molette continu et en déplacement, p95 16,8 ms, sur PC comme en 400 px.

## Raccourcis

Alt+1 à Alt+9 = les neuf premières sections, **Alt+0 = Paramètres** (toujours la dernière). Avec 11 sections, l'**Assistant** (10e) n'a plus de chiffre : clic ou palette Ctrl/Cmd+K → « Aller à Assistant ».

## Rôle « 🗺️ Cartographique » des supertags

Onglet ＃ Supertags → un supertag → **Rôles** → cocher **🗺️ Cartographique** (les enfants en héritent : #ville hérite de #lieu).

- Les épingles des notes portant ce supertag prennent **sa couleur** ; sans supertag cartographique, une épingle reste rouge.
- **Pastilles de filtre** au-dessus de la carte (#lieu · 3, #ville · 1…) : un clic masque/affiche ce supertag, « Tout afficher » réinitialise.
- **À placer** (liste à droite sur PC, sous la carte sur téléphone) : les notes taguées qui n'ont pas encore d'épingle sur la carte affichée. Clic sur l'une d'elles, puis clic sur la carte : l'épingle est posée, liée à cette note, sans passer par la fenêtre de choix.
- La position reste l'épingle, rangée dans `.123ecriture/maps.json` : **rien n'est écrit dans le frontmatter** des notes (réservé aux informations techniques des fichiers), et le rôle n'ajoute aucun champ au supertag. Sa configuration dans `supertags.json` est simplement `"cartographic": {}`.
- Les tags viennent de l'index des liens (comme la Frise) : aucune relecture du coffre ; « À placer » est recalculé seulement quand l'index, les supertags ou les épingles changent (plafonné à 200 notes).

## Apparence des épingles et étiquettes

Chaque épingle peut avoir sa propre apparence : bouton **🎨** dans la liste « Épingles » (ou **🎨 Apparence** dans la fiche d'une épingle).

- **Icône** : un emoji (château, village, montagne, forêt, port, étoile…) dessiné dans la tête de l'épingle ; « Aucune » pour revenir au point simple.
- **Couleur** : une couleur propre (palette) ; **Auto** reprend la couleur du supertag 🗺️ Cartographique de la note, sinon le rouge par défaut. La couleur propre est prioritaire.
- **Forme** : épingle (la pointe marque le lieu), rond, losange ou carré (centrés sur le lieu).
- **Taille** : petite, moyenne (par défaut) ou grande.
- **Étiquette** : toujours, au survol (souris, sur PC) ou jamais.

Les étiquettes gardent la même taille quel que soit le zoom. Quand elles se chevaucheraient, seules les plus importantes restent (épingle survolée ou déplacée, puis les plus grandes) : en vue d'ensemble, une partie des noms disparaît et revient en zoomant. Le calcul (lib/maps/mapLabels.ts, repris d'Atlas) range les étiquettes dans une grille et reste fluide avec des centaines d'épingles (mesuré : 58 à 60 images/s avec 372 épingles sur l'image de 8000 px, sur PC et en 400 px).

Stockage : champs facultatifs de l'épingle dans .123ecriture/maps.json (icon, color, shape, size, labelMode), absents tant qu'on garde la valeur par défaut. Les anciennes versions de l'app les ignorent ; une valeur invalide est retirée à la lecture. Rien n'est écrit dans le frontmatter. Les couleurs sont calculées (mixHex, inkOn pour la couleur de l'icône), sans color-mix.

## Fiche, aperçu au survol et légende

- **Survol (souris, sur PC)** : passer sur une épingle affiche un aperçu, avec son nom, son supertag 🗺️ Cartographique et le début de la note liée (frontmatter, titres et liens retirés). La note n'est lue qu'une fois, puis gardée en mémoire.
- **Clic ou appui** sur une épingle : la **fiche**. Elle reprend le même aperçu, avec les boutons :
  - **Ouvrir** ouvre la note ;
  - **✎ Modifier** affiche Changer de note et l'apparence ;
  - **Supprimer** retire l'épingle ;
  - **Fermer**.

  Sur PC, un clic n'ouvre donc plus directement la note.
- **Légende** (en haut à gauche de la carte, repliable avec ▸/▾) : elle liste les supertags présents avec leur icône, leur couleur et leur nombre, ainsi que les icônes et les couleurs propres utilisées. Un appui sur un supertag le masque ou l'affiche, comme les pastilles. Elle est dépliée par défaut sur grand écran et repliée sur téléphone.

## Recherche et estompage

- Le champ **🔎 Lieu…** de la barre d'outils cherche dans le nom de la note, le libellé et le chemin des épingles de la carte. La recherche ignore les accents et la casse, et met en tête les noms qui commencent par le texte tapé. Le compteur affiche les résultats sur le total (par exemple 12/372).
- Choisir un résultat, ou appuyer sur **Entrée** pour le premier, **centre la carte** dessus avec une animation. Si besoin, la carte zoome jusqu'à environ trois fois la vue d'ensemble, et l'épingle est entourée d'un anneau. **Échap** efface la recherche.
- Pendant une recherche, les épingles qui ne correspondent pas sont **estompées** au lieu d'être masquées : elles restent visibles comme repères, sans étiquette ni clic. Les filtres de supertags (pastilles et légende) estompent de la même façon.

## Zones dessinées

- **⬠ Zone** : touche ou clique la carte pour poser les sommets. **↶ Point** retire le dernier, **✓ Terminer** valide la zone (3 sommets minimum) et **✕** abandonne le tracé. Pendant le tracé, les épingles ne réagissent pas, mais le zoom et le déplacement restent disponibles.
- Toucher une zone ouvre sa **fiche** :
  - nom ;
  - couleur : palette, ou **Auto**, qui prend la couleur du supertag 🗺️ de la note liée ;
  - opacité : 15, 30 ou 50 % ;
  - **Lier une note** ou **Changer de note**, et **Ouvrir** ;
  - **✎ Sommets** : glisser un sommet le déplace, glisser un point du milieu ajoute un sommet, toucher un sommet le retire (jamais en dessous de 3) ;
  - **Supprimer**.
- **↶** dans la barre d'outils annule la dernière modification de zone (création, sommets, style, note ou suppression), jusqu'à 50 pas pendant la session.
- Le nom de la zone s'affiche en son centre, à taille constante. Il passe après les étiquettes d'épingles en cas de chevauchement.
- La **recherche** trouve aussi les zones par leur nom ou leur note, et centre la carte dessus. Les zones hors recherche, ou dont la note porte un supertag filtré, sont estompées.
- Rendu : react-native-svg, avec des tracés calculés une fois en pixels d'image. Le zoom ne change que la transformation du groupe, et les traits gardent leur épaisseur grâce à vectorEffect non-scaling-stroke.
- Stockage : tableau facultatif zones de la carte dans .123ecriture/maps.json, avec pour chaque zone id, points (relatifs, de 0 à 1), name, color, opacity, note et updatedAt. La fusion de synchro sans base fait l'union par id. Rien n'est écrit dans le frontmatter.

## Chemins et routes

- **〰 Chemin** : même principe que les zones. On pose les points en touchant la carte, **↶ Point** retire le dernier, **✓ Terminer** valide (2 points minimum) et **✕** abandonne.
- Toucher un chemin (tolérance de quelques pixels autour du trait) ouvre sa **fiche** :
  - nom ;
  - couleur : palette, ou **Auto**, qui prend la couleur du supertag de la note liée, sinon brun ;
  - **épaisseur** : 2, 3, 5 ou 8 px à l'écran, constante au zoom ;
  - **trait** : plein, tirets ou pointillés ;
  - note liée ;
  - **✎ Sommets** : déplacer, ajouter par les points du milieu, retirer en touchant, jamais en dessous de 2 points ;
  - **Supprimer**.
- **↶** annule aussi les modifications de chemins.
- Le nom s'affiche à mi-longueur du chemin. La recherche et les filtres s'appliquent comme pour les zones. Les chemins sont dessinés au-dessus des zones et reçoivent le clic en priorité.
- Stockage : tableau facultatif paths de la carte dans .123ecriture/maps.json, avec pour chaque chemin id, points, name, color, width, dash (solid, dash ou dot), note et updatedAt. La fusion se fait par id. Rien n'est écrit dans le frontmatter.

## Plans vierges (sans image)

Une carte peut aussi être **dessinée soi-même**, comme dans l'Atlas : **＋ Nouvelle carte** propose **🖼️ À partir d'une image** (comme avant) ou **📐 Plan vierge**.

- Le plan vierge a un **fond neutre** et une **taille logique** en unités (carré 1000 × 1000 par défaut ; large 1600 × 1000, haut 1000 × 1600 ou grand 2000 × 2000) à la place de l'image. Sa pastille porte 📐.
- **▦ Grille** affiche ou masque la grille (cases de 25 unités, une ligne majeure toutes les 4). La grille fine s'efface toute seule quand elle devient trop serrée en vue d'ensemble.
- **🧲 Aimant** (activé par défaut) aimante à la grille tout ce qu'on pose : épingles, sommets de zones et de chemins, sommets déplacés.
- Tous les outils existants fonctionnent sur un plan : épingles, fiche, légende, recherche, zones, chemins, ↶.
- Stockage : la carte garde la même forme, avec un champ facultatif `plan` (`width`, `height`, et seulement s'ils diffèrent des valeurs par défaut `grid`, `showGrid`, `snap`, `background`). Son champ `image` vaut `plan:<id>` : une ancienne version de l'app garde la carte (elle affiche « image introuvable ») au lieu de la supprimer. Coordonnées toujours relatives (0..1).
- Rendu : react-native-svg, fond et grille en deux tracés dans un groupe transformé ; le zoom ne change que la transformation. Mesuré (Chrome sans écran) sur un plan avec 150 zones et 100 épingles : 60 images/s en zoom et en déplacement, p95 16,8 ms, sur PC comme en 400 px.

## Pièces (plans vierges)

Sur un plan vierge, deux outils de plus dans la barre :

- **▭ Pièce** : glisse d'un coin à l'autre (ou touche deux coins) pour poser une pièce rectangulaire.
- **⬡ Pièce** : touche les sommets un par un, puis **✓ Terminer** (3 sommets minimum).
- **Aimantation** : chaque sommet vient se coller au sommet d'une pièce voisine à moins d'une demi-case (les murs se touchent), sinon à la grille si 🧲 Aimant est actif.
- Toucher une pièce ouvre sa **fiche** : nom, **sol** (7 teintes douces), **murs** (couleur et épaisseur 3, 6, 10 ou 16 unités), **Taille** ↔ −/＋ et ↕ −/＋ (une case à la fois, coin haut-gauche fixe), **✎ Sommets** (mêmes gestes que les zones), **Supprimer**. ↶ annule aussi les pièces.
- **Déplacer** : pièce sélectionnée, glisse-la. À la fin du geste, elle s'aimante à un sommet voisin, sinon à la grille.
- **Nom au centre** : affiché au *centre visuel* de la pièce (le point intérieur le plus éloigné des murs, qui reste dans la pièce même en L), avec une taille adaptée à la pièce. Le nom grandit et rétrécit avec le zoom, comme la pièce.
- **Liens** : un nom écrit `[[Note]]` ou `[[Note|Alias]]` s'affiche sans crochets, souligné, dans la couleur des liens, et plus pâle si la note n'existe pas encore. Un clic ou un appui sur le nom (ou **Ouvrir la note** dans la fiche) l'ouvre dans l'éditeur. Si elle n'existe pas, elle est créée exactement comme depuis un lien de l'éditeur (même résolution, même dossier des nouvelles notes, même gabarit, même réglage « créer automatiquement »).
- La recherche 🔎 trouve aussi les pièces par leur nom (estompage des autres).
- Stockage : tableau facultatif `rooms` de la carte dans .123ecriture/maps.json, avec pour chaque pièce id, points (relatifs), name, color (sol), wallColor, wallWidth (unités) et updatedAt. Fusion de synchro par id, comme les zones.
- **Rétroliens** : les liens des pièces ne comptent pas encore dans l'index des liens ni dans les rétroliens. L'index ne lit que des notes, alors que maps.json est un fichier de configuration caché. L'y ajouter demanderait une « note » fictive qui apparaîtrait dans le graphe, compterait dans les orphelins et serait réécrite par le renommage des liens. Ce n'est ni simple ni sûr, et c'est à décider à part. Conséquence : renommer une note ne met pas à jour un nom de pièce `[[Ancien nom]]`.
- Mesuré (Chrome sans écran) : plan de 150 pièces (dont 30 en L) avec leurs noms : 60 images/s en zoom et en déplacement, p95 16,8 ms, sur PC comme en 400 px.
- Sur téléphone, les outils tiennent sur une seule ligne qui défile horizontalement.

## Portes, ouvertures et fenêtres (plans vierges)

- Boutons **🚪 Porte**, **▯ Ouverture** et **🪟 Fenêtre** : choisis-en un, puis touche un mur de pièce (à moins d'une case). L'ouverture se pose centrée là où tu as touché, aimantée à la grille le long du mur.
- Elle est **rattachée au mur** : la pièce, le côté et la position le long du côté sont enregistrés. Elle suit donc le mur quand la pièce est déplacée ou redimensionnée, ou quand ses sommets changent : un sommet ajouté coupe le côté en deux, et l'ouverture reste sur sa moitié. Supprimer la pièce supprime ses ouvertures.
- Rendu : le mur est interrompu. Une **porte** affiche son vantail et un arc d'un quart de cercle. Une **ouverture** n'a que ses deux jambages. Une **fenêtre** a un double trait de vitrage.
- Toucher une ouverture ouvre sa **fiche** : type, **largeur** ± une case, **position** ◀ ▶ le long du mur, et pour une porte **⇅ Sens** (côté où elle s'ouvre) et **⇆ Charnière**. **Supprimer** la retire.
- Stockage : tableau facultatif `openings` de la carte, avec pour chaque ouverture id, room, edge, t (0..1), width (unités), type (door, opening ou window), flip, hinge et updatedAt. Fusion par id.
- Limite : ↶ n'annule pas encore les ouvertures.
- Mesuré (Chrome sans écran) : 150 pièces et 150 ouvertures, 60 images/s en zoom et en déplacement, p95 16,8 ms, sur PC comme en 400 px.

## Zones au lasso

- **➰ Lasso** (sur toutes les cartes, image ou plan) : entoure la zone d'un seul geste, au doigt ou à la souris. Au lâcher, le tracé est fermé et simplifié par l'algorithme de Ramer-Douglas-Peucker (tolérance : 0,3 % de la taille de la carte). Par exemple, une boucle de 120 points devient une zone de 27 à 29 sommets.
- La zone obtenue est une **zone ordinaire** : même fiche (nom, couleur, opacité, note liée, ✎ Sommets, Supprimer), même stockage dans `zones`, et ↶ l'annule.
- Un geste trop petit ou trop plat ne crée rien (message). Pendant le lasso, on peut toujours pincer pour zoomer.

## Étages

- La barre des étages apparaît sur les plans, et sur toute carte qui a déjà des étages. Les pastilles **🏢** affichent un étage à la fois.
- **＋ Étage** ajoute un étage au-dessus. Au premier ajout, l'étage unique devient « Rez-de-chaussée » et tout ce qui existait y reste.
- Pour l'étage affiché : **✎** le renomme, **▼ / ▲** le descendent ou le montent dans l'ordre, et **🗑** le supprime après une confirmation qui indique le nombre d'objets supprimés avec lui. Le dernier étage ne peut pas être supprimé.
- **👻 Filigrane** (activé par défaut) montre en transparence les pièces de l'étage du dessous, sans nom ni clic.
- Épingles, zones, chemins et pièces appartiennent à un étage. Ce qu'on pose va sur l'étage affiché, et les portes suivent l'étage de leur pièce.
- La **recherche** parcourt tous les étages. Choisir un résultat bascule sur son étage puis centre la carte dessus.
- Stockage : tableau facultatif `floors` (`id`, `name`, du plus bas au plus haut) sur la carte, et champ facultatif `floor` sur chaque objet. Un objet sans `floor` appartient au premier étage, donc les cartes existantes ne changent pas. Quand on réordonne ou supprime le premier étage, ses objets reçoivent un `floor` explicite pour ne pas changer d'étage.
- Mesuré (Chrome sans écran) : 150 pièces sur 3 étages (50 par étage, plus 50 en filigrane) : 60 images/s en zoom et en déplacement, p95 16,8 ms, sur PC comme en 400 px.

## Limites

- Zones et chemins en très grand nombre : avec 60 zones, 81 chemins et 372 épingles, le déplacement reste fluide (55 à 58 im/s). Le zoom a été mesuré à 54 im/s en 400 px, mais à 25 im/s sur PC dans Chrome headless sans GPU (rendu SVG logiciel) ; à vérifier sur une vraie machine. Si besoin, pistes : masquer les tracés hors écran ou simplifier les traits pendant le geste.
- Une épingle posée sur un chemin ou une zone reçoit le clic en priorité. Pour sélectionner l'objet, touche-le à côté de l'épingle ou passe par la recherche.
- L'annulation (↶) concerne les zones et les chemins de la session en cours, pas les épingles.

- Une épingle = une note ; pas d'étiquette libre, d'icône ni de couleur par épingle (hors couleur du supertag).
- Android : la liste « ＋ Carte » ne montre que les images visibles dans l'arborescence ; utiliser « Importer une image… » sinon.
- Pas de calques ni de carte dans la carte (région → ville), pas de rattachement d'une note à une note Lieu.
- Une note aux propriétés très volumineuses (> 4000 caractères en JSON) n'a pas ses tags dans l'index : elle reste rouge et n'apparaît pas dans « À placer ».

## Suite possible

- Rattacher une note (personnage, événement) à une note Lieu pour l'afficher à l'emplacement du lieu, avec un stockage hors frontmatter à décider avec Marianne.
- Cartes imbriquées (clic sur une région → sa carte détaillée), étiquettes/icônes d'épingles, croisement avec la Frise (filtrer la carte par période).
