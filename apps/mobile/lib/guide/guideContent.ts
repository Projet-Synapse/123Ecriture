// ✒️ 123ECRITURE — lib/guide/guideContent.ts — mode d'emploi hors ligne de l'application
//////////////////////////////////////////////////////////////////////////////
//
// Contenu structuré du Guide intégré à 123Écriture (fonctionne 100 % hors
// ligne sur Web, Desktop et Android). Chaque libellé, syntaxe et fonction
// correspond à l'implémentation réelle de l'application.
//
//////////////////////////////////////////////////////////////////////////////

export type GuideBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'subtitle'; text: string }
  | { type: 'bullets'; items: readonly string[] }
  | { type: 'callout'; tone: 'tip' | 'info' | 'example'; title: string; text: string }
  | { type: 'table'; headers: readonly [string, string]; rows: readonly (readonly [string, string])[] }
  | { type: 'image'; src: GuideImageId; caption: string };

export type GuideImageId =
  | 'explorateur-plus'
  | 'editeur-note'
  | 'vue-graphique'
  | 'canvas'
  | 'cartographie'
  | 'apercu-3d'
  | 'synchronisation'
  | 'mise-a-jour'
  | 'parametres';

export type GuideChapter = {
  id: string;
  icon: string;
  title: string;
  shortTitle: string;
  summary: string;
  featured?: boolean;
  keywords: readonly string[];
  blocks: readonly GuideBlock[];
};

export const GUIDE_CHAPTERS: readonly GuideChapter[] = [
  {
    id: 'demarrage-coffres',
    icon: '🚀',
    title: 'Coffres, fichiers et synchronisation',
    shortTitle: 'Coffres & synchro',
    summary: 'Comprendre les coffres locaux, le dossier .123ecriture et la synchro cloud.',
    keywords: ['coffre', 'vault', 'synchro', 'sync', 'cloud', 'obsidian', 'local', 'journal', 'multi-coffres'],
    blocks: [
      {
        type: 'paragraph',
        text: 'Dans 123Écriture, vos notes vivent dans un coffre : un dossier standard sur votre appareil contenant des fichiers Markdown (.md/.mdx), des canvas (.canvas), des graphiques (.chart) et des dessins (.excalidraw). Vos fichiers restent lisibles tels quels, y compris avec Obsidian.',
      },
      {
        type: 'subtitle',
        text: 'Changer ou ajouter un coffre',
      },
      {
        type: 'bullets',
        items: [
          'Le sélecteur tout en haut de la barre latérale gauche affiche le coffre actif et permet de basculer entre plusieurs coffres.',
          'La personnalisation visuelle (couleurs, thème, fond d’éditeur) est propre à chaque coffre : elle est enregistrée dans le dossier caché .123ecriture/ du coffre.',
          'Les réglages avancés des coffres se trouvent dans Paramètres ▸ Synchronisation et Paramètres ▸ Compte et synchronisation.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Synchronisation automatique et manuelle',
      },
      {
        type: 'bullets',
        items: [
          'Une fois connecté à votre compte, la synchronisation automatique tourne toutes les 2 minutes en arrière-plan.',
          'Vous pouvez lancer une synchronisation manuelle ou consulter l’historique détaillé dans Paramètres ▸ Journal de synchronisation.',
          'Dans Paramètres ▸ Synchronisation, vous choisissez les types de fichiers synchronisés, les coffres concernés et l’option Wi-Fi uniquement.',
        ],
      },
      {
        type: 'image',
        src: 'synchronisation',
        caption: 'Paramètres ▸ Synchronisation : la case « Ne pas mettre en pause la synchronisation après une mise à jour » est décochée par défaut.',
      },
      {
        type: 'bullets',
        items: [
          'Après une mise à jour, la synchronisation est mise en pause par défaut, le temps de vérifier que la nouvelle version lit bien vos fichiers. La case « Ne pas mettre en pause la synchronisation après une mise à jour » évite cette pause.',
        ],
      },
      {
        type: 'callout',
        tone: 'tip',
        title: 'Coffres partagés',
        text: 'Un coffre peut être partagé entre plusieurs personnes (par exemple un projet commun comme Blendertree). Les notes, les supertags (.123ecriture/supertags.json) et les réglages synchronisés restent alignés entre les appareils connectés au même coffre.',
      },
    ],
  },
  {
    id: 'notes-editeur',
    icon: '📝',
    title: 'Notes, explorateur et éditeur',
    shortTitle: 'Notes & éditeur',
    summary: 'Créer, organiser, relier et mettre en forme vos notes avec l’éditeur Markdown.',
    keywords: [
      'notes',
      'explorateur',
      'bouton +',
      'markdown',
      'slash',
      'tableaux',
      'liens internes',
      'propriétés',
      'frontmatter',
      'yaml',
      'raccourcis',
      'favoris',
      'couper',
      'coller',
    ],
    blocks: [
      {
        type: 'subtitle',
        text: 'L’explorateur de fichiers',
      },
      {
        type: 'image',
        src: 'explorateur-plus',
        caption: 'Le bouton « + » de l’explorateur propose une note, un canvas, un graphique, un dessin, un fichier de code ou un dossier.',
      },
      {
        type: 'image',
        src: 'editeur-note',
        caption: 'Une note ouverte : explorateur à gauche, modes Source, Intermédiaire et Aperçu, barre de mise en forme.',
      },
      {
        type: 'bullets',
        items: [
          'Bouton « + » : ouvre le menu thématique de création (📝 Nouvelle note, 🎨 Nouveau canvas, 📊 Nouveau graphique, 🖍️ Nouvel excalidraw, 💻 Nouveau fichier de code… avec choix du langage, 📁 Nouveau dossier).',
          'Boutons de l’en-tête : 🔍 Rechercher dans le coffre, ⇅ Ordre de tri, 🔄 Actualiser l’arborescence, 🏷️ Voir les tags.',
          'Glisser-déposer pour déplacer ou réordonner un fichier ou un dossier ; clic droit (ou appui long sur mobile) pour Renommer, Couper, Coller, Déplacer vers…, Dupliquer, Ajouter aux favoris ou Verrouiller à l’IA.',
          'Un clic sur le chevron d’un dossier le déplie ; un clic sur son nom ouvre l’aperçu du dossier.',
        ],
      },
      {
        type: 'subtitle',
        text: 'L’éditeur Markdown et les commandes slash',
      },
      {
        type: 'bullets',
        items: [
          'Tapez « / » en début de ligne ou après un espace pour ouvrir le menu des commandes slash (Titres, Listes, Blocs, Insérer, Mise en forme, Application).',
          'Tableaux Markdown : insérez un tableau via la barre d’outils ou « /tableau », puis naviguez entre les cellules et ajoutez des lignes ou colonnes.',
          'Liens internes : tapez [[Nom de la note]] pour relier deux notes entre elles (avec suggestions automatiques). Ces liens alimentent directement la Vue graphique et les mentions.',
          'Propriétés et frontmatter : les métadonnées YAML en haut d’une note s’éditent proprement dans le bloc Propriétés ou dans la barre latérale droite.',
          'La barre d’outils de l’éditeur est personnalisable dans Paramètres ▸ Éditeur.',
        ],
      },
      {
        type: 'subtitle',
        text: 'La barre d’outils de l’éditeur',
      },
      {
        type: 'paragraph',
        text: 'La barre au-dessus de la note applique la mise en forme Markdown. Sur mobile elle tient sur une ligne que l’on fait défiler horizontalement. Son ordre et ses boutons visibles se règlent dans Paramètres ▸ Éditeur.',
      },
      {
        type: 'table',
        headers: ['Bouton', 'Effet'],
        rows: [
          ['H1 à H6', 'Transforme la ligne en titre du niveau choisi.'],
          ['↩ / ↪', 'Annuler et rétablir la dernière modification.'],
          ['G', 'Met la sélection en gras (**texte**).'],
          ['I', 'Met la sélection en italique (_texte_).'],
          ['Barré', 'Barre la sélection (~~texte~~).'],
          ['Souligné', 'Souligne la sélection (<u>texte</u>).'],
          ['</>', 'Met la sélection en code inline (`code`).'],
          ['❝', 'Transforme les lignes en citation (> ).'],
          ['•', 'Liste à puces.'],
          ['1.', 'Liste numérotée.'],
          ['🔗', 'Insère un lien. Dans l’éditeur, Ctrl/Cmd + K fait la même chose.'],
          ['▦', 'Insère un tableau Markdown.'],
          ['📎', 'Joint un fichier ou une image.'],
          ['📋', 'Insère un modèle du coffre.'],
          ['✨', 'Formate le fichier.'],
          ['Alignement', 'Aligne à gauche, centre, aligne à droite ou justifie.'],
          ['/', 'Ouvre les commandes slash.'],
          ['☑', 'Insère une case à cocher.'],
          ['💬', 'Insère un callout.'],
          ['{ }', 'Insère un bloc de code.'],
          ['―', 'Insère un séparateur.'],
          ['📅', 'Insère la date du jour.'],
          ['[[ ]]', 'Insère un lien interne.'],
          ['{{ }}', 'Insère une occurrence.'],
          ['#', 'Insère un tag.'],
        ],
      },
      {
        type: 'table',
        headers: ['Raccourci', 'Action'],
        rows: [
          ['Ctrl/Cmd + K', 'Palette de commandes et recherche globale (ou insérer un lien dans l’éditeur)'],
          ['Ctrl/Cmd + N', 'Créer une nouvelle note'],
          ['Ctrl/Cmd + S', 'Enregistrer la note active'],
          ['Ctrl/Cmd + F', 'Rechercher dans la note ouverte'],
          ['Alt + 1 à Alt + 9', 'Accéder directement aux 9 premières sections de la barre latérale'],
          ['Alt + 0', 'Ouvrir Paramètres'],
          ['Paramètres ▸ ⌨️ Raccourcis', 'Section dédiée : rechercher un raccourci, cliquer sa combinaison puis taper la nouvelle, voir les conflits, réinitialiser un raccourci ou tous. Ces réglages sont synchronisés avec le coffre.'],
        ],
      },
    ],
  },
  {
    id: 'supertags',
    icon: '＃',
    title: 'Supertags : modèles de champs, héritage et rôles',
    shortTitle: 'Supertags',
    summary: 'Transformer un simple #tag en fiche structurée, reliée à la Frise, à la Cartographie et aux tableaux.',
    featured: true,
    keywords: [
      'supertag',
      'supertags',
      'modèle',
      'champs',
      'héritage',
      'rôles',
      'chronologique',
      'cartographique',
      'gabarits',
      'tableau',
      'cohérence',
      'relation inverse',
      'formule',
      'tana',
      'propriétés',
    ],
    blocks: [
      {
        type: 'paragraph',
        text: 'Un supertag est un tag (par exemple #personnage ou #biome) auquel vous associez un modèle de champs typés, inspiré de Tana. Dès qu’une note porte ce tag — dans sa propriété « tags » ou simplement en écrivant #personnage dans le texte — tous les champs du supertag apparaissent automatiquement dans son panneau Propriétés.',
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Où sont stockées vos données ?',
        text: 'Les définitions de supertags sont enregistrées dans .123ecriture/supertags.json (synchronisé avec le coffre). Les valeurs remplies pour chaque note restent écrites en YAML standard dans le frontmatter de la note : vos fichiers restent 100 % lisibles hors de l’application.',
      },
      {
        type: 'subtitle',
        text: '1. Créer et configurer un supertag',
      },
      {
        type: 'bullets',
        items: [
          'Ouvrez la section ＃ Supertags dans la barre latérale gauche (ou l’onglet ＃ de la barre latérale droite quand une note est ouverte).',
          'Créez un nouveau supertag en donnant son nom sans le # (ex. personnage, biome, lieu, faction).',
          'Choisissez sa couleur et ajoutez autant de champs typés que nécessaire, avec une valeur par défaut facultative.',
          'Cochez « Obligatoire (signalé s’il est vide) » sur les champs essentiels : la section « ⚠️ Cohérence » vous signalera automatiquement les fiches incomplètes.',
        ],
      },
      {
        type: 'subtitle',
        text: '2. Les 9 types de champs disponibles',
      },
      {
        type: 'table',
        headers: ['Type de champ', 'Usage'],
        rows: [
          ['≡ Texte', 'Texte libre (surnom, devise, résumé court).'],
          ['# Nombre', 'Valeur numérique (âge, altitude, population).'],
          ['📅 Date', 'Date calendaire précise (AAAA-MM-JJ).'],
          ['⏳ Date souple', 'Date d’univers imaginaire ou approximative (ex. « An 342 », « -1200 », « Printemps 48 »).'],
          ['☑ Case à cocher', 'État vrai / faux (vivant, terminé, vérifié).'],
          ['🔘 Choix', 'Sélection parmi une liste d’options prédéfinies (climat, statut, espèce).'],
          ['☰ Liste', 'Plusieurs valeurs textuelles dans un même champ.'],
          ['🔗 Lien vers une note', 'Relie vers une autre note du coffre. Vous pouvez définir un nom de relation inverse (ex. « Faction » affiche automatiquement « Membres » sur la fiche de la faction) et un supertag attendu pour vérifier la cohérence.'],
          ['ƒ Formule', 'Propriété calculée dynamiquement à partir des autres champs de la note (stockée dans _formules).'],
        ],
      },
      {
        type: 'subtitle',
        text: '3. Héritage (« Hérite de »)',
      },
      {
        type: 'paragraph',
        text: 'Un supertag peut hériter des champs d’un supertag parent grâce au sélecteur « Hérite de ». Par exemple, #héros peut hériter de #personnage : il récupère automatiquement Âge, Espèce et Faction, tout en ajoutant ses propres champs spécifiques (Pouvoir, Arc narratif). L’application empêche la création de cycles d’héritage.',
      },
      {
        type: 'subtitle',
        text: '4. Les rôles et leurs effets dans toute l’application',
      },
      {
        type: 'paragraph',
        text: 'En plus des champs, un supertag peut porter un ou plusieurs rôles cumulables. Chaque rôle connecte automatiquement les notes de ce supertag à une autre vue de 123Écriture :',
      },
      {
        type: 'bullets',
        items: [
          '⏳ Chronologique : vous indiquez quel champ sert de date de début (obligatoire) et, si besoin, de date de fin (période). Effet : toutes les notes qui portent ce supertag apparaissent automatiquement sur la ⏳ Frise chronologique.',
          '🗺️ Cartographique : connecte le supertag à la section 🗺️ Cartographie. Effet : les notes apparaissent avec la couleur du supertag et peuvent être placées par épingles sur vos cartes (les coordonnées sont enregistrées dans .123ecriture/maps.json sans encombrer vos notes).',
        ],
      },
      {
        type: 'subtitle',
        text: '5. Gabarits, Tableau des notes et Cohérence',
      },
      {
        type: 'bullets',
        items: [
          '📄 Gabarits : associez un ou plusieurs modèles de corps de texte à un supertag, puis créez une fiche prête à remplir en un clic via « 📝 Nouvelle note #nom ». ',
          '▦ Tableau des notes : ouvre une vue tableau de toutes les notes portant ce supertag, avec leurs champs en colonnes.',
          '⚠️ Cohérence : liste repliable qui repère les champs marqués Obligatoires restés vides et les liens pointant vers une note qui ne porte pas le supertag attendu.',
        ],
      },
      {
        type: 'callout',
        tone: 'example',
        title: 'Exemple concret — Worldbuilding (#personnage)',
        text: 'Créez le supertag « personnage » avec : Âge (# Nombre), Espèce (🔘 Choix : Humain, Elfe…), Faction (🔗 Lien vers une note, inverse « Membres », supertag attendu « faction ») et Naissance (⏳ Date souple). Activez le rôle « ⏳ Chronologique » sur Naissance. Résultat : chaque nouvelle note #personnage propose ces champs, remplit automatiquement « Membres » sur la fiche de sa faction et se place sur la Frise.',
      },
      {
        type: 'callout',
        tone: 'example',
        title: 'Exemple concret — Blendertree (#biome)',
        text: 'Créez le supertag « biome » avec : Climat (🔘 Choix), Altitude moyenne (# Nombre), Essences principales (🔗 Lien vers une note) et Statut (🔘 Choix). Activez le rôle « 🗺️ Cartographique » et choisissez une couleur verte. Résultat : vous gérez tous vos biomes en tableau via « ▦ Tableau des notes », vérifiez qu’aucun champ obligatoire ne manque et les placez directement sur la Cartographie.',
      },
    ],
  },
  {
    id: 'vue-graphique',
    icon: '🔗',
    title: 'Vue graphique',
    shortTitle: 'Vue graphique',
    summary: 'Explorer visuellement les relations entre vos notes, groupes en bulles et flèches.',
    keywords: ['graphique', 'graphe', 'flèches', 'liens', 'groupes', 'bulles', 'path:', 'tag:', '-file:', 'filtres', 'vues', 'blendertree'],
    blocks: [
      {
        type: 'paragraph',
        text: 'La Vue graphique affiche vos notes sous forme de nœuds reliés par leurs liens internes [[…]]. Elle permet d’explorer la structure d’un univers, d’un projet ou d’un ensemble de biomes en un coup d’œil.',
      },
      {
        type: 'image',
        src: 'vue-graphique',
        caption: 'Vue graphique et sa barre latérale : recherche, affichage, tags, groupes, vues et options avancées.',
      },
      {
        type: 'subtitle',
        text: 'Zoom et barre latérale',
      },
      {
        type: 'bullets',
        items: [
          'Le zoom agrandit aussi les nœuds et leurs noms : ils ne rétrécissent plus tout seuls après un coup de molette.',
          'La barre latérale de droite regroupe la recherche (Filtrer ou Surligner), puis des sections repliables : Affichage, Tags et propriétés, Groupes de couleurs, Vues enregistrées et Options avancées.',
          '« ↺ Réinitialiser » efface la recherche et les filtres, sans supprimer les vues, les groupes ni les épingles.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Flèches et liens nommés',
      },
      {
        type: 'bullets',
        items: [
          'Flèches de sens des liens : activées par défaut, elles montrent quelle note cite l’autre (une pointe à chaque extrémité pour un lien réciproque). Vous pouvez les masquer à tout moment dans le panneau de réglages.',
          'Nommer un lien : cliquez sur un trait entre deux notes pour ouvrir le champ « Nom du fil de liaison » et préciser la relation (ex. « appartient à », « voisin de »). Le libellé est conservé entre les sessions.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Groupes de couleurs, bulles imbriquées et syntaxe de requête',
      },
      {
        type: 'table',
        headers: ['Requête', 'Ce qu’elle sélectionne'],
        rows: [
          ['path:Biomes', 'Toutes les notes situées dans un dossier nommé « Biomes » (ne regarde que les dossiers, jamais le nom du fichier).'],
          ['-file:Index', 'Exclut un fichier par son nom (utile pour retirer une note sommaire d’un groupe).'],
          ['tag:héros', 'Toutes les notes portant le tag #héros (dans le frontmatter ou le texte).'],
          ['[statut:actif]', 'Toutes les notes dont la propriété « statut » vaut « actif ».'],
        ],
      },
      {
        type: 'bullets',
        items: [
          'Chaque groupe reçoit une couleur et forme une bulle visuelle autour de ses notes ; des sous-dossiers créent des bulles imbriquées.',
          'Utilisez les Filtres, la recherche (filtrer ou surligner) et le zoom à la molette pour isoler une partie d’un grand graphe.',
          'Vous pouvez aussi enregistrer des Vues pour retrouver instantanément une configuration de filtres et de groupes.',
        ],
      },
    ],
  },
  {
    id: 'canvas',
    icon: '🎨',
    title: 'Canvas (tableaux visuels)',
    shortTitle: 'Canvas',
    summary: 'Organiser cartes texte, notes, médias, liens web et groupes sur une toile infinie.',
    keywords: ['canvas', '.canvas', 'json canvas', 'cartes', 'groupes', 'flèches', 'liens', 'zoom', 'obsidian canvas'],
    blocks: [
      {
        type: 'paragraph',
        text: 'Les fichiers .canvas offrent une toile visuelle libre compatible avec le format standard JSON Canvas (Obsidian Canvas). Créez-en un depuis le bouton « + » de l’explorateur (🎨 Nouveau canvas).',
      },
      {
        type: 'subtitle',
        text: 'Créer et relier des éléments',
      },
      {
        type: 'bullets',
        items: [
          'Barre d’outils : ajoutez une 📝 Carte texte (Markdown éditable en place), une 📄 Note du coffre (avec recherche), une 🖼️ Image / média du coffre, un 🌐 Lien web ou un 🗂️ Groupe (cadre nommé pour regrouper plusieurs cartes).',
          'Double-cliquez sur le fond vide de la toile pour créer directement une carte texte à cet endroit.',
          'Tirez depuis les poignées sur les bords d’une carte vers une autre pour tracer un lien fléché. Cliquez sur un lien pour le nommer, changer son sens ou sa couleur.',
          'Déplacez et redimensionnez les cartes, faites un cadre de sélection pour en sélectionner plusieurs, utilisez le clic droit pour dupliquer, colorer ou supprimer, et utilisez Annuler / Rétablir ainsi que le bouton Tout afficher.',
        ],
      },
      {
        type: 'image',
        src: 'canvas',
        caption: 'Un canvas avec des listes, des cases à cocher, un groupe, des couleurs libres et l’aperçu d’un modèle 3D.',
      },
      {
        type: 'subtitle',
        text: 'Listes, replis et couleurs libres',
      },
      {
        type: 'bullets',
        items: [
          'Dans une carte texte, les listes à puces, les listes numérotées et les cases à cocher s’affichent comme de vraies listes. Cliquez une case pour la cocher ou la décocher.',
          'Un titre (#, ##, ###) ou un bloc <details> se replie avec le chevron : le contenu reste dans la carte, il est seulement masqué.',
          'Le chevron d’un groupe replie le cadre et masque les cartes qu’il contient. Déplier restaure la taille précédente.',
          'En plus des couleurs 1 à 6, le sélecteur de couleur et le champ hex permettent une couleur libre pour une carte, un groupe ou un lien.',
        ],
      },
    ],
  },
  {
    id: 'tables-taches-calendrier',
    icon: '🗂️',
    title: 'Tables, Tâches et Calendrier',
    shortTitle: 'Tables, Tâches & Cal.',
    summary: 'Piloter vos propriétés en tableau, vos listes de tâches et vos évènements.',
    keywords: ['tables', 'base', 'tâches', 'todo', 'calendrier', 'évènements', 'échéances'],
    blocks: [
      {
        type: 'bullets',
        items: [
          '🗂️ Tables : affiche vos notes sous forme de tableaux dynamiques filtrables et triables selon leurs propriétés YAML.',
          '✅ Tâches : organise vos tâches par listes et dossiers, avec priorités, échéances et possibilité de lier directement une tâche à une note du coffre.',
          '📅 Calendrier : rassemble vos évènements et échéances de tâches sur une vue calendaire, avec ouverture directe des notes et tâches associées.',
        ],
      },
    ],
  },
  {
    id: 'frise-cartographie',
    icon: '🗺️',
    title: 'Frise chronologique et Cartographie',
    shortTitle: 'Frise & Carto',
    summary: 'Situer vos récits dans le temps et dans l’espace.',
    keywords: ['frise', 'timeline', 'chronologie', 'cartographie', 'cartes', 'plans', 'épingles', 'étages', 'pièces'],
    blocks: [
      {
        type: 'subtitle',
        text: '⏳ Frise chronologique',
      },
      {
        type: 'paragraph',
        text: 'La Frise affiche automatiquement les notes qui portent un supertag muni du rôle « ⏳ Chronologique ». Si le supertag a une date de début et une date de fin, la note apparaît comme une période ; sinon comme un point. Cliquez sur un élément pour ouvrir sa note.',
      },
      {
        type: 'subtitle',
        text: '🗺️ Cartographie',
      },
      {
        type: 'bullets',
        items: [
          'Créez des cartes ou des plans d’architecture avec pièces aimantées bord à bord, plusieurs étages et ouvertures (portes, fenêtres).',
          'Épinglez vos notes du coffre directement sur la carte ; les notes issues de supertags au rôle « 🗺️ Cartographique » reprennent la couleur de leur supertag.',
          'Le panneau latéral des épingles peut être masqué pour profiter de toute la largeur de la carte, puis réaffiché via sa pastille.',
        ],
      },
      {
        type: 'image',
        src: 'cartographie',
        caption: 'Cartographie : épingles d’une note et d’un modèle 3D, avec la vignette du modèle dans la liste.',
      },
      {
        type: 'image',
        src: 'apercu-3d',
        caption: 'Aperçu d’un fichier OBJ ouvert depuis l’explorateur : glisser pour tourner, molette ou pincer pour zoomer.',
      },
      {
        type: 'bullets',
        items: [
          'Les fichiers 3D du coffre (DAE, FBX, OBJ, GLB, GLTF, STL) s’ouvrent depuis l’explorateur dans un aperçu interactif. Un DXF s’affiche en aperçu 2D.',
          'Un modèle peut être épinglé sur une carte comme une note. La liste des épingles montre sa vignette, et la fiche permet d’ouvrir l’aperçu.',
          'Si une texture relative est absente, l’aperçu reste affiché sans elle. Un fichier trop volumineux (40 Mo, 12 Mo sur mobile) affiche un message clair au lieu de bloquer l’application.',
        ],
      },
    ],
  },
  {
    id: 'occurrences',
    icon: '🔤',
    title: 'Occurrences (dictionnaire personnel)',
    shortTitle: 'Occurrences',
    summary: 'Réutiliser des termes, définitions et variables cohérentes dans tout un coffre.',
    keywords: ['occurrences', 'dictionnaire', 'glossaire', '{{}}', 'auto-complétion'],
    blocks: [
      {
        type: 'paragraph',
        text: 'La section 🔤 Occurrences gère votre dictionnaire personnel de termes et expressions récurrents. Dans une note, tapez {{ pour déclencher l’auto-complétion, afficher un aperçu contextuel et obtenir des suggestions de liens cohérents.',
      },
    ],
  },
  {
    id: 'assistant-ia',
    icon: '💬',
    title: 'Assistant et Passerelle IA',
    shortTitle: 'Assistant & IA',
    summary: 'Discuter avec une IA locale ou distante connectée en toute sécurité à vos coffres.',
    keywords: ['assistant', 'ia', 'passerelle', 'mcp', 'ollama', 'openai', 'verrouillé', 'journal', 'confirmation'],
    blocks: [
      {
        type: 'bullets',
        items: [
          'Configurez votre fournisseur (Ollama local ou API compatible OpenAI) dans Paramètres ▸ IA / Passerelle.',
          'Les conversations sont isolées par coffre. Vous pouvez ouvrir l’Assistant en plein écran (💬 Assistant) ou dans le panneau latéral droit de Notes.',
          'Sécurité : la lecture est autorisée sur les coffres sélectionnés, mais toute écriture (création, modification, déplacement, suppression) demande votre confirmation inline (Oui / Toujours autoriser ce fichier / Non).',
          'Dossiers verrouillés : un clic droit sur un dossier dans l’explorateur permet de le rendre totalement invisible à l’IA.',
          'Passerelle MCP (Desktop) : expose un serveur MCP local (ou LAN filtré par IP et jeton) permettant à un outil IA externe de consulter vos coffres avec journal d’activité complet.',
        ],
      },
    ],
  },
  {
    id: 'parametres-mode-sur',
    icon: '⚙️',
    title: 'Paramètres et mode sûr Android',
    shortTitle: 'Paramètres & Mode sûr',
    summary: 'Personnaliser la barre latérale, l’apparence et débloquer Android en cas de gel.',
    keywords: ['paramètres', 'personnalisation', 'barre latérale', 'thème', 'android', 'mode sûr', 'secours', 'crash', 'gel'],
    blocks: [
      {
        type: 'subtitle',
        text: 'Personnaliser l’interface et la barre latérale',
      },
      {
        type: 'bullets',
        items: [
          'Paramètres ▸ Personnalisation de l’UI : choisissez le thème clair/sombre, la couleur d’accent, le fond de l’éditeur et l’ordre ou le masquage des sections de la barre latérale (y compris ce Guide).',
          'Paramètres ▸ Templates : définissez les modèles appliqués automatiquement lors de la création d’une note.',
          'Paramètres ▸ Gestion des fichiers et des liens : choisissez l’emplacement des nouvelles notes et des pièces jointes.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Mises à jour',
      },
      {
        type: 'paragraph',
        text: 'Quand une nouvelle version est disponible, une notification reste affichée et propose « Oui » pour télécharger et installer, ou « Pas maintenant » pour la masquer jusqu’au prochain lancement. Sur desktop, la progression, une erreur ou la fin du téléchargement s’affichent dans cette notification.',
      },
      {
        type: 'image',
        src: 'mise-a-jour',
        caption: 'Notification de mise à jour avec les boutons « Oui » et « Pas maintenant ».',
      },
      {
        type: 'image',
        src: 'parametres',
        caption: 'Paramètres ▸ Personnalisation de l’UI : thème, couleurs et apparence du coffre actif.',
      },
      {
        type: 'subtitle',
        text: '🛡️ Démarrage en mode sûr (Android)',
      },
      {
        type: 'paragraph',
        text: 'Si l’application se fige ou s’arrête anormalement lors d’un lancement sur Android (par exemple sur un très gros coffre), le lancement suivant démarre automatiquement en mode sûr : un bandeau « Démarrage en mode sûr » apparaît en haut de l’écran, sans lancer ni la synchronisation ni l’indexation.',
      },
      {
        type: 'callout',
        tone: 'tip',
        title: 'Que faire en mode sûr ?',
        text: 'Aucune donnée n’est supprimée ni modifiée. Depuis le bandeau, vous pouvez ouvrir les Paramètres (par exemple pour désactiver la synchro automatique) ou relancer l’ouverture normale de votre coffre.',
      },
    ],
  },
  {
    id: 'templates',
    icon: '🧩',
    title: 'Gestion des templates',
    shortTitle: 'Templates',
    summary: 'Créer des modèles, les insérer dans une note et les appliquer aux nouveaux fichiers.',
    keywords: ['templates', 'modèles', 'modeles', 'nouveau fichier'],
    blocks: [
      {
        type: 'paragraph',
        text: 'Un modèle est une note .md ou .mdx placée dans un dossier MODÈLES ou TEMPLATES, quelle que soit la casse, y compris dans un sous-dossier. Le nom peut être précédé d’un emoji, par exemple « 📁 MODÈLES ».',
      },
      {
        type: 'subtitle',
        text: 'Insérer un modèle',
      },
      {
        type: 'bullets',
        items: [
          'Le bouton 📋 de la barre d’outils ouvre la liste des modèles du coffre et insère le contenu choisi dans la note ouverte.',
          'Les variables {{title}}, {{date}} et {{time}} sont remplacées à l’insertion. On peut préciser le format : {{date:YYYY-MM-DD}} et {{time:HH:mm}}.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Paramètres ▸ Templates',
      },
      {
        type: 'bullets',
        items: [
          'Templates par chemin : une règle associe un dossier du coffre à un modèle. À la création, la règle du dossier le plus spécifique s’applique, sous-dossiers compris.',
          'Template par défaut : utilisé pour les autres chemins, avec « + Nouvelle note » et depuis un [[lien]] vers une fiche absente. On peut choisir « Aucun ».',
          'Dossier des nouveaux fichiers : racine du coffre, même dossier que la note active, ou dossier personnalisé.',
        ],
      },
    ],
  },
  {
    id: 'proprietes-frontmatter',
    icon: '🏷️',
    title: 'Propriétés et frontmatter',
    shortTitle: 'Propriétés',
    summary: 'Métadonnées YAML en tête de note, types de propriétés et lien avec les supertags.',
    keywords: ['propriétés', 'frontmatter', 'yaml', 'types', 'supertags'],
    blocks: [
      {
        type: 'paragraph',
        text: 'Le frontmatter est le bloc YAML placé entre deux lignes --- tout en haut d’une note. Il contient les propriétés de la note, par exemple tags, statut ou date.',
      },
      {
        type: 'subtitle',
        text: 'Où les modifier',
      },
      {
        type: 'bullets',
        items: [
          'En mode Intermédiaire, le bloc Propriétés en haut de la note permet de modifier les valeurs sans écrire le YAML à la main.',
          'La barre latérale droite affiche aussi les propriétés de la note ouverte.',
          'En mode Source, le YAML reste visible et modifiable directement.',
          'Paramètres ▸ Gestion des propriétés définit le type de chaque propriété pour tout le coffre.',
        ],
      },
      {
        type: 'subtitle',
        text: 'Types',
      },
      {
        type: 'table',
        headers: ['Type', 'Usage'],
        rows: [
          ['Texte', 'Une valeur libre.'],
          ['Liste', 'Plusieurs valeurs.'],
          ['Nombre', 'Une valeur numérique.'],
          ['Case à cocher', 'Oui ou non.'],
          ['Date', 'Une date.'],
          ['Date et heure', 'Une date avec une heure.'],
          ['Chemin', 'Un chemin de fichier du coffre.'],
          ['Options', 'Un choix parmi une liste.'],
          ['Options multiples', 'Plusieurs choix parmi une liste.'],
          ['Bulles', 'Des valeurs affichées en bulles, comme les tags.'],
        ],
      },
      {
        type: 'subtitle',
        text: 'Lien avec les supertags',
      },
      {
        type: 'paragraph',
        text: 'Un supertag décrit un modèle de champs. Quand une note porte ce supertag, les propriétés attendues apparaissent pour être remplies. Le chapitre Supertags détaille l’héritage et les rôles.',
      },
    ],
  },
];

function foldText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function chapterSearchBlob(chapter: GuideChapter): string {
  const parts: string[] = [
    chapter.title,
    chapter.shortTitle,
    chapter.summary,
    ...chapter.keywords,
  ];
  for (const block of chapter.blocks) {
    if (block.type === 'paragraph' || block.type === 'subtitle') {
      parts.push(block.text);
    } else if (block.type === 'bullets') {
      parts.push(...block.items);
    } else if (block.type === 'callout') {
      parts.push(block.title, block.text);
    } else if (block.type === 'table') {
      parts.push(...block.headers);
      for (const row of block.rows) parts.push(...row);
    } else if (block.type === 'image') {
      parts.push(block.caption);
    }
  }
  return foldText(parts.join(' '));
}

// Filtre les chapitres du Guide par recherche simple (insensible à la casse
// et aux accents ; tous les mots saisis doivent apparaître dans le chapitre).
export function searchGuideChapters(
  chapters: readonly GuideChapter[],
  query: string,
): GuideChapter[] {
  const terms = foldText(query)
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (terms.length === 0) return [...chapters];
  return chapters.filter((chapter) => {
    const blob = chapterSearchBlob(chapter);
    return terms.every((term) => blob.includes(term));
  });
}
