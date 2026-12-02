# Ellie — parler avec l’IA locale dans 123Écriture

Ellie est le chat intégré de 123Écriture : ton Qwen (ou un autre modèle
local) devient un « second cerveau » *dans* l’app, en **lecture seule**.
Elle propose des textes ; rien n’est modifié dans une note sans un clic
sur **Copier** ou **Insérer dans la note**. On peut aussi **régénérer**
une réponse, ou en copier le texte markdown.

La passerelle MCP (Paramètres → 🤖 IA / Passerelle, `docs/passerelle-ia.md`)
reste disponible pour une IA *externe* (LM Studio, etc.). Ellie s’en sert
des mêmes règles : verrous 🔒, autorisations, dossiers autorisés, journal.

## 1. Activer Ellie

1. Paramètres → 🤖 IA / Passerelle → cocher **Activer la passerelle IA**.
   Tant que cette case est décochée, le panneau Ellie reste inerte.
2. Carte **💬 Ellie (chat dans l’app)** :
   - fournisseur **Ollama** (défaut) ou **OpenAI / LM Studio** ;
   - URL (défaut `http://127.0.0.1:11434`) ;
   - modèle (ex. `qwen3:8b`) ;
   - nom de l’IA (défaut « Ellie ») et prompt système / personnalité ;
   - option « Joindre la note ouverte par défaut » ;
   - **Température** (0 à 2, pas de 0,05) et **Pénalité de répétition**
     (0,5 à 2) : par défaut, le réglage du serveur est conservé (affichage
     « par défaut », le paramètre n’est pas envoyé). Une température plus
     haute rend Ellie plus inventive ; une pénalité au-dessus de 1 réduit
     les répétitions. Ces réglages s’appliquent au chat (panneau 💬 et
     page Ellie) et à l’ampoule 💡.
   - **Raisonnement** (réflexion visible, désactivé par défaut) et
     **🌐 Recherche web** (désactivée par défaut) : voir § 7.
3. **Tester la connexion** (liste les modèles via `/api/tags` ou `/v1/models`,
   et affiche ce que le modèle annonce : outils, raisonnement).

Le bouton **💬** de l’en-tête de l’éditeur ouvre le panneau (onglet du
panneau latéral droit sur le PC ; feuille plein écran sur le téléphone).
La page de chat plein écran (section **💬 Ellie** de la barre latérale
gauche) est décrite au § 6.

## 2. Configurer Ollama

Sur le **même PC** que 123Écriture :

1. Installe Ollama, puis un modèle : `ollama pull qwen3:8b`.
2. URL : `http://127.0.0.1:11434`.
3. Si un message parle de CORS, relance Ollama avec `OLLAMA_ORIGINS=*`.
   L’app PC passe par un proxy (processus principal) : le CORS ne devrait
   pas poser problème une fois l’app packagée.

Sur un **téléphone**, `127.0.0.1` désigne le téléphone, pas le PC :

1. Sur le PC : `OLLAMA_HOST=0.0.0.0` et `OLLAMA_ORIGINS=*`, ouvre le port
   11434 du pare-feu (réseau privé), même Wi-Fi.
2. Dans 123Écriture, URL du type `http://192.168.1.26:11434` (l’IP du PC).
3. Les APK officielles n’autorisent pas encore le HTTP en clair vers le
   réseau local (seul le build de débogage le fait). Pour tester sur
   Android, un build de test sera nécessaire.

## 3. LM Studio (API compatible OpenAI)

Charge un modèle, démarre le serveur local (souvent le port 1234), active
CORS si besoin. Choisis **OpenAI / LM Studio**, URL
`http://127.0.0.1:1234` (avec ou sans `/v1`). Liste : `/v1/models`.
Chat : `/v1/chat/completions`. Une clé API est optionnelle.

## 4. Ce qu’Ellie peut lire

- Option **Inclure / Joindre la note ouverte** (case du panneau ou de la
  page) : le contenu de la note ouverte est joint au message, *sauf* si la
  note est verrouillée 🔒 ou hors des dossiers autorisés.
- Bouton **📎** à côté du champ de saisie : ouvre un sélecteur des notes
  du coffre (recherche par nom ou chemin). On peut en joindre plusieurs ;
  chacune apparaît en puce au-dessus du champ, retirable par **✕**. Taper
  `[[` dans le champ propose aussi des notes : en choisir une l’attache et
  insère le lien `[[Nom]]`.
- Les notes jointes via 📎 (markdown `.md` / `.mdx` uniquement) sont lues
  au moment de l’envoi et ajoutées au message, avec leur titre et leur
  chemin. Une note verrouillée 🔒, hors des dossiers autorisés, ou
  interdite par la permission de lecture de la passerelle **ne peut pas
  être jointe** (message clair, aucun contenu envoyé). La taille totale
  est limitée (même plafond qu’une lecture de la passerelle) : le contenu
  est tronqué avec un avertissement.
- L’historique (`.123ecriture/ellie-conversations.json`) conserve des
  **références lisibles** (nom + chemin), pas le corps des notes.
- Ellie peut aussi **chercher et lire d’elle-même** dans le coffre
  (`search`, `read_file`, `list_files`), et sur le web si tu l’as activé :
  voir § 7 « Outils, web et réflexion d’Ellie ». Toujours la même décision
  que la passerelle (verrous 🔒, permissions Interdit / Demander / Toujours,
  dossiers autorisés, journal). « Demander » est encore traité comme un
  refus (pas d’écran de confirmation).

Ellie **n’écrit pas** dans le coffre. Les boutons **Copier**, **Insérer
dans la note** et **Régénérer** exigent un clic. L’insertion se fait au
curseur, en mode Source ou Intermédiaire.

Sous chaque réponse, **Copier** place le texte markdown dans le
presse-papiers (le bouton affiche **Copié** un instant). **↻ Régénérer**
n’apparaît que sur la **dernière** réponse : il renvoie le même message
(texte, notes jointes via 📎, et la note ouverte si la case est cochée),
puis remplace la réponse. L’ancienne version est conservée : on navigue
entre les variantes avec **◀ 1/2 ▶**. Pendant une génération, ces
boutons sont indisponibles ; **Stop** annule et garde la version
précédente. Une suggestion 💡 arrivée seule, sans message de ta part,
n’a pas de bouton Régénérer.

Les conversations sont enregistrées dans le coffre, dans
`.123ecriture/ellie-conversations.json`, dès le premier message (le fichier
est créé s’il n’existe pas encore : une lecture « fichier introuvable » est
traitée comme un historique vide, pas comme un échec d’écriture). Ce fichier
**voyage avec le coffre** (synchronisation cloud, comme les tâches et les
préférences ; Paramètres → Synchronisation → type « Configuration »). Le
journal IA (`ai-journal.json`) reste, lui, local.

Fusion entre appareils (`lib/sync/ellieMerge.ts`) : jamais d’écrasement, la
fusion se fait **par conversation** (`id`). Modifiée d’un seul côté : ce côté
gagne ; modifiée des deux côtés : la dernière mise à jour (`updatedAt`) gagne ;
sans base de fusion fiable : union. Une conversation absente d’un côté mais
présente dans le dernier état synchronisé et inchangée de l’autre est une
suppression, appliquée (elle ne ressuscite pas) ; si l’autre appareil l’a
poursuivie entre-temps, elle est conservée. Avant chaque écriture, le panneau
relit le disque et fusionne (une synchro a pu y déposer des conversations d’un
autre appareil). Limites : 50 conversations ; les conversations d’un autre
appareil apparaissent à la prochaine ouverture du panneau ; il n’y a pas encore
d’interface de suppression.

Le texte non envoyé (et les notes 📎 sélectionnées) est conservé **par
conversation** dans `.123ecriture/ellie-drafts.json` (même dossier, non
synchronisé). Quitter le panneau ou la page, changer de section ou de
conversation, ou redémarrer l’app : le champ en bas retrouve ce qui
s’y trouvait. Le brouillon est effacé une fois le message envoyé.

## 5. Ampoule 💡 — suggestions sur la note ouverte

À côté du statut **Enregistré** de l’éditeur, le bouton **💡** demande à
Ellie d’analyser la note ouverte (même connexion, mêmes verrous, mêmes
réglages de température et de pénalité). Il est grisé si l’IA n’est pas
activée ou si le fichier est verrouillé 🔒. Le prompt système
personnalisé, s’il y en a un, est conservé : l’ampoule l’ajoute, elle
ne l’écrase pas. Ellie n’écrit pas dans le fichier : elle propose
seulement.

Elle commence par une courte ouverture (un bonjour, ou ce qu’elle a
remarqué dans le texte), puis des idées commentées et justifiées, en
liste à puces. Pendant l’analyse, l’ampoule affiche un indicateur de
chargement ; un nouveau clic annule. Les réponses arrivent en
**notifications empilables** (lisibles, fermables par ✕) : l’ouverture
occupe la première bulle, puis les idées (au plus 4 bulles ; au-delà,
« … et N autres »). Un clic sur une bulle ouvre le détail dans le
panneau Ellie : **Copier**, **Insérer dans la note** et **Régénérer**
(si c’est la dernière réponse, et qu’un message de ta part la précède)
exigent toujours un clic. Rien n’est modifié tout seul.

## 6. Page de chat Ellie (barre latérale)

La barre latérale gauche (PC) / la barre du bas (téléphone) a une section
**💬 Ellie**, entre Calendrier et Paramètres. Elle ouvre une **page de chat
plein écran** dans la zone principale, comme les autres sections
(Alt+6 au clavier sur le PC ; Alt+1…5 restent inchangés).

C’est le **même chat** que le panneau 💬, avec la même logique :

- mêmes réglages (Paramètres → 🤖 IA / Passerelle), mêmes verrous 🔒,
  mêmes permissions et dossiers autorisés, lecture seule ;
- si l’IA n’est pas activée, la page l’explique et propose un bouton
  **Ouvrir les paramètres** ;
- **Entrée** envoie, **Maj+Entrée** fait un retour à la ligne (clavier du
  PC ; sur téléphone, Entrée fait un retour à la ligne et le bouton
  **Envoyer** envoie) ;
- réponses affichées en Markdown, état « Ellie écrit… » avec la réponse
  qui s’affiche au fil de l’eau, bouton **Stop** ;
- **Copier**, **Insérer dans la note (à la fin)** et **↻ Régénérer**
  (dernière réponse, avec variantes **◀ 1/2 ▶**), toujours sur clic ;
- case **Joindre la note ouverte** (valeur par défaut = réglage « Joindre
  la note ouverte par défaut ») ; la note jointe est la **dernière note
  ouverte** dans l’écran Notes, relue depuis le coffre (jamais jointe si
  elle est verrouillée 🔒 ou hors des dossiers autorisés) ;
- bouton **📎** et raccourci `[[` pour joindre d’autres notes du coffre
  (même règles, plusieurs notes possibles, puces retirables) ;
- **Nouvelle** crée une conversation ; sur grand écran, la liste des
  conversations enregistrées reste affichée à gauche (sinon : bouton
  **Historique**) ;
- l’historique est enregistré dans `.123ecriture/ellie-conversations.json`
  (synchronisé avec le cloud, cf. § 4 ; comme le panneau : les deux partagent les mêmes conversations). Quitter
  la page puis y revenir retrouve la conversation en cours (y compris une
  « Nouvelle » encore vide) et le texte non envoyé encore dans le champ
  (brouillons partagés avec le panneau 💬, y compris après un
  redémarrage). Quitter la page ou le panneau **n’interrompt pas** une
  réponse en cours : la génération continue en arrière-plan et
  s’enregistre dans l’historique. En revenant, on voit la réponse déjà
  terminée, ou « Ellie écrit… » si elle n’a pas fini. Seul le bouton
  **Stop** interrompt. Si l’appli est fermée pendant une génération, un
  état « réponse interrompue » est affiché au prochain lancement.

Différence avec le panneau : la page n’a pas d’éditeur, donc pas de
curseur. **Insérer dans la note** ajoute la réponse **à la fin** de la
note ouverte (ligne vide de séparation, contenu et propriétés intacts) ;
le fichier est relu puis réécrit au moment du clic. Le bouton est grisé
sans note ouverte, ou si la dernière note ouverte n’est pas une note texte
(canvas, graphique, etc.). Un lien `[[…]]` cliqué dans une réponse ouvre la
note dans l’écran Notes (pas de création automatique depuis la page).

## 7. Outils, web et réflexion d’Ellie

Ellie n’attend plus qu’on lui joigne une note : elle peut mener sa propre
enquête, par une **boucle bornée** — au plus **5 appels d’outils** par
réponse, puis une réponse finale sans outil. Les consignes d’usage des outils
sont ajoutées au prompt système **même si tu l’as personnalisé** (un prompt
qui ne parle pas d’outils ne l’empêche donc plus de s’en servir).

### Ce que fait Ellie

| Outil | Rôle | Garde-fous |
| --- | --- | --- |
| `search` | cherche dans les **noms et le contenu** des notes. C’est la recherche du coffre (#263) : plusieurs mots = tous dans la même note ; **si aucune note ne les a tous, repli automatique mot par mot** (notes les plus complètes d’abord, signalées « partiels »), les dossiers dont le nom correspond sont renvoyés aussi ; accents, casse et apostrophes (’ = ') ignorés, `"phrase"`, `OR`, `-exclure`, `tag:`, `file:`, `path:` | permission « Chercher » ; l’arbre est filtré **avant** la recherche : une note verrouillée 🔒 ou hors des dossiers autorisés n’est même pas lue ; chaque résultat est re-contrôlé |
| `read_file` | lit une note trouvée (coupée à 20 000 caractères pour un petit modèle) | permission « Lire », verrous, dossiers autorisés |
| `list_files` | liste les fichiers ; au-delà de 200, **vue par dossiers** (nombre de fichiers par dossier) à ouvrir un par un ; dossier introuvable → dossiers proches proposés | idem ; la permission « Lire » est exigée aussi pour `search` (sinon refus explicite plutôt qu’un faux « Aucun résultat ») |
| `web_search` | recherche sur le web — **seulement si activée** | voir ci-dessous |

Chaque appel est écrit dans le **journal IA** (refus compris, y compris
`web : <requête>` pour le web).

### Recherche web (désactivée par défaut)

Paramètres → 🤖 IA / Passerelle → **🌐 Recherche web d’Ellie** :

- **Désactivée** (défaut) : rien ne part sur Internet.
- **DuckDuckGo** : page HTML, **sans compte ni clé**. Les mots cherchés (et
  ton adresse IP) sont envoyés à DuckDuckGo ; l’interface le dit clairement.
- **SearXNG (le mien)** : ton propre serveur, adresse à saisir. Le garde réseau
  s’applique : `http://` seulement vers le réseau local (192.168.x.x, 10.x.x.x,
  Tailscale, `.local`), `https://` ailleurs. Il faut que ton SearXNG accepte le
  JSON (`search.formats: [html, json]` dans son `settings.yml`).

Choix « sobre » : **aucune clé d’API (Brave, Tavily…)** n’est utilisée, parce
qu’une clé saisie dans les préférences voyagerait avec le coffre dans le cloud.
Seuls titres, adresses et courts extraits reviennent à Ellie (5 résultats) ;
aucune page n’est ouverte. Les textes venus du web sont traités comme des
**données**, pas comme des ordres. Sur PC, la requête passe par le processus
principal (pas de CORS). Le réglage suit tes préférences : si tu l’actives sur
un appareil, les autres l’auront aussi.

### Réflexion (« think »)

Option **Raisonnement** (désactivée par défaut). Activée, Ollama reçoit
`think: true` ; la réflexion de Qwen3, GLM, DeepSeek… s’affiche dans un bloc
**🧠 Réflexion** repliable, séparé de la réponse. Avec LM Studio / API OpenAI,
le raisonnement renvoyé (`reasoning_content` ou balises `<think>`) est lu de la
même façon. Un modèle qui ne gère pas le raisonnement (ex. `qwen2.5`) est
**détecté** (erreur du serveur) : la réponse se fait sans réflexion, avec un
avis, et ce refus est retenu pour la session. Plus la réflexion est longue,
plus la réponse l’est aussi.

### La démarche, en direct

Sous « Ellie écrit… », les étapes s’affichent au fur et à mesure :
`🔎 Recherche dans le coffre : « homme volant »` → `📄 Lecture de « Aelis.md »`
→ `🌐 Recherche web : « … »`, chacune avec un résumé du résultat (« 2 résultats :
Aelis.md, Tour.md », « 1 204 caractères lus », « 🔒 verrouillé »…) et
`🧠 Réflexion…` pendant que le modèle réfléchit. Une fois la réponse terminée, la
démarche reste dans le message sous la forme d’un bandeau repliable
**🔎 Démarche d’Ellie · 2 étapes + réflexion** (fermé par défaut). Elle est
enregistrée dans l’historique (et suit la variante affichée après un
« Régénérer »). Une étape ne garde qu’un libellé et un résumé : **jamais le
contenu d’une note**. Le raisonnement, lui, est conservé (6 000 caractères au
plus) et part dans le cloud avec la conversation.

### Selon le modèle

- **Outils natifs** : `qwen2.5` (7b), `qwen3`, `glm-5.3-flash` (y compris
  `:cloud`) annoncent les *tools* dans Ollama ; `qwen3` et `glm-5.3-flash`
  annoncent aussi *thinking*. « Tester la connexion » affiche ce que le modèle
  annonce (« Outils : oui · Raisonnement : non »), via `/api/show` (Ollama ≥ 0.6.4).
- **Repli en texte** : si le serveur répond qu’un modèle « ne gère pas les
  outils », Ellie bascule (et s’en souvient) sur un protocole texte : elle écrit
  une ligne `[OUTIL] search {"query":"…"}` que l’appli détecte, exécute, puis lui
  renvoie le résultat. La ligne n’est jamais affichée. Moins fiable qu’un appel
  natif.
- **L’ampoule 💡** n’utilise ni outils, ni web, ni réflexion : l’analyse de la
  note ouverte reste rapide et locale.
- Un petit modèle (7 b) appelle parfois mal un outil, ou oublie d’en appeler :
  reformuler (« cherche dans mes notes … ») aide. Chaque tour avec outils
  ajoute des aller-retours : compter plus de temps.

## Limites actuelles

- Le panneau s’ouvre depuis l’éditeur (une note ouverte) ; la page Ellie
  fonctionne sans note ouverte (la case « Joindre la note ouverte » est
  alors sans effet). Le bouton 📎 reste disponible dans les deux cas.
- Sur la page, la note ouverte jointe est lue sur le disque : des frappes
  pas encore enregistrées dans l’éditeur n’en font pas partie. Les notes
  jointes via 📎 sont aussi relues sur le disque au moment de l’envoi.
- Seules les notes markdown (`.md` / `.mdx`) sont proposées dans le
  sélecteur (pas les toiles, graphiques, images, etc.).
- Au plus 20 notes jointes par message ; au-delà d’un budget de taille
  total, le contenu est tronqué avec un avertissement.
- Pas d’écriture automatique, pas d’écran « Demander ».
- Au plus 5 appels d’outils par réponse ; la recherche web ne lit que des
  extraits (pas de page entière) et DuckDuckGo peut refuser si on l’interroge
  trop (message clair). La recherche de l’outil `search` ne couvre pas les
  tâches ni le calendrier, seulement les notes.
- Le texte d’une note lue par un outil est coupé à 20 000 caractères
  (limite du contexte d’un petit modèle) ; le gros du coffre ne tient pas en
  une fois : Ellie lit les notes qu’elle juge utiles.
- **Régénérer** réutilise le texte et les notes 📎 du dernier message,
  et la case « Joindre la note ouverte » *telle qu’elle est au moment
  du clic* (les verrous 🔒 et permissions sont relus). On ne peut pas
  régénérer une suggestion 💡 arrivée seule.
- Sur Android en version officielle, le HTTP local peut être bloqué
  (cleartext) ; à traiter dans un build de test / une version future.
- Le délai d’un tour de chat est de 5 minutes (chargement d’un modèle) ;
  15 secondes pour le test de connexion. Le bouton **Stop** annule.
  Fermer l’appli pendant une réponse laisse un état « réponse interrompue »
  (la génération ne peut pas reprendre après la fermeture).
- Température et pénalité de répétition : si tu laisses « par défaut »,
  rien n’est envoyé (le serveur décide). Ollama reçoit
  `options.temperature` et `options.repeat_penalty`. L’API OpenAI / LM
  Studio n’a pas de `repeat_penalty` : la pénalité est envoyée comme
  `frequency_penalty` égal à (valeur − 1), l’équivalent le plus proche
  (1 reste neutre des deux côtés).
