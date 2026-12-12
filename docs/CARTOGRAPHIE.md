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

## Limites

- Pas encore de lien avec les supertags (rôle 🗺️ Cartographique toujours « bientôt ») : voir « Suite ».
- Une épingle = une note ; pas d'étiquette libre, d'icône ni de couleur par épingle pour l'instant.
- Android : la liste « ＋ Carte » ne montre que les images visibles dans l'arborescence ; utiliser « Importer une image… » sinon.
- Pas de calques ni de carte dans la carte (région → ville).

## Suite prévue

Activer le rôle **🗺️ Cartographique** des supertags : les notes portant ce supertag apparaissent sur la carte avec la couleur du supertag, filtre par supertag (pastilles, comme la Frise). Les positions restent dans `maps.json` (jamais dans le frontmatter) : une note taguée est placée par son épingle, ou par l'épingle de la note Lieu à laquelle elle est rattachée.
