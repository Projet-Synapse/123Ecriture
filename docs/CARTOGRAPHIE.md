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
