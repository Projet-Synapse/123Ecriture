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
enquête, par une **boucle bornée** — au plus **8 appels d’outils** par
réponse, puis une réponse finale sans outil (voir « Éviter les boucles »
ci-dessous). Les consignes d’usage des outils
sont ajoutées au prompt système **même si tu l’as personnalisé** (un prompt
qui ne parle pas d’outils ne l’empêche donc plus de s’en servir).

### Ce que fait Ellie

| Outil | Rôle | Garde-fous |
| --- | --- | --- |
| `search` | cherche dans les **noms et le contenu** des notes. C’est la recherche du coffre (#263) : plusieurs mots = tous dans la même note ; **si aucune note ne les a tous, repli automatique mot par mot** (notes les plus complètes d’abord, signalées « partiels »), les dossiers dont le nom correspond sont renvoyés aussi ; accents, casse et apostrophes (’ = ') ignorés, `"phrase"`, `OR`, `-exclure`, `tag:`, `file:`, `path:` | permission « Chercher » ; l’arbre est filtré **avant** la recherche : une note verrouillée 🔒 ou hors des dossiers autorisés n’est même pas lue ; chaque résultat est re-contrôlé |
| `read_file` | lit une note trouvée (coupée à 8 000 caractères pour un petit modèle ; le message annonce alors l’`offset` pour lire la suite). Le chemin n’a pas à être parfait : apostrophe droite, casse, accents ou « .md » oublié sont corrigés (une seule note possible), sinon les chemins proches sont proposés | permission « Lire », verrous, dossiers autorisés (re-contrôlés sur le chemin corrigé) |
| `list_files` | montre le contenu d’un dossier : sous-dossiers (avec leur nombre de fichiers) puis notes, chacun avec son **chemin complet**. `depth` (1 à 3, défaut 1) descend dans les sous-dossiers : `depth: 2` = un dossier **et** ses sous-dossiers en un appel. Plafonné à 80 lignes (le reste est annoncé : relancer sur un sous-dossier). Dossier introuvable → dossiers proches ; chemin d’une note → « c’est une note, utilise read_file » | idem ; la permission « Lire » est exigée aussi pour `search` (sinon refus explicite plutôt qu’un faux « Aucun résultat ») |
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

### Éviter les boucles

Un petit modèle local peut tourner en rond (relister le même dossier, relire la
même note). Causes trouvées et parades :

- **Contexte d’Ollama trop petit.** Sans réglage, Ollama n’alloue que
  **4 096 jetons** de contexte sur un GPU de moins de 24 Go et, quand la
  conversation dépasse, **jette silencieusement le début** (consignes, question).
  Une seule note lue de 20 000 caractères suffisait : Ellie « oubliait » ce
  qu’elle cherchait et refaisait les mêmes appels. Désormais Ellie demande
  **8 192 jetons** (`num_ctx`, constante `ELLIE_NUM_CTX`) à chaque requête
  Ollama, lit au plus **8 000 caractères** par note et ne renvoie au modèle
  que **12 000 caractères d’outils par réponse** ; au-delà, on passe à la
  réponse finale. Un `OLLAMA_CONTEXT_LENGTH` plus grand côté serveur est
  ramené à 8 192 pour Ellie.
- **Appels identiques.** Un appel identique à un appel déjà fait dans la même
  réponse (mêmes arguments, à l’apostrophe, la casse, l’accent, le « .md » ou
  la barre finale près) **n’est pas relancé** : le modèle reçoit le même
  résultat avec la note « Déjà consulté… ne le redemande pas », et l’étape
  s’affiche `↩️ Déjà consulté : …`. Ils ne comptent pas dans la limite de 8,
  mais **au bout de 3 doublons**, Ellie doit conclure.
- **Chemins approximatifs.** Un `read_file` raté pour une apostrophe (’ ou ')
  renvoyait « Fichier introuvable » et le modèle réessayait : le chemin est
  maintenant retrouvé ou corrigé (voir plus haut).
- **Identifiants d’appels.** Les numéros d’appels repartaient de `call_0` à
  chaque tour de boucle : OpenAI / LM Studio ne savaient plus relier un
  résultat à son appel. Ils sont uniques sur toute la réponse (`call_1`,
  `call_2`…).
- **Historique d’un tour à l’autre.** Les résultats d’outils ne sont pas
  conservés dans la conversation (volontairement : pas de contenu de notes).
  Ellie recevait donc une réponse sans savoir ce qu’elle avait déjà ouvert. Le
  prompt de chaque tour contient maintenant la liste des **chemins** déjà
  listés ou lus plus tôt dans la conversation (jamais leur contenu).
- **Limite atteinte.** Au 8ᵉ appel (ou au 3ᵉ doublon, ou contexte plein), l’appli
  ajoute une consigne « n’appelle plus d’outil, résume ce que tu as trouvé,
  dis ce que tu n’as pas pu explorer ». Si le modèle s’obstine à écrire un
  appel (`<tool_call>…`, ligne `[OUTIL]`, JSON brut) ou ne dit rien, une
  réponse de secours liste ce qui a été consulté (libellés et liens `[[…]]`
  seulement). Un appel écrit en texte n’est jamais affiché comme réponse.
- **Repli texte.** L’écho de la ligne `[OUTIL]` déjà utilisée est traité comme
  n’importe quel doublon : il ne relance pas l’outil.

Pourquoi 8 et pas plus : 8 permet de lister un dossier (`depth: 2`), d’entrer
dans deux sous-dossiers et de lire quelques notes. Chaque tour de boucle
relance le modèle sur tout le contexte : au-delà, une réponse dépasse
facilement les 3 minutes sur un 7 b, sans gagner en qualité.

### La démarche, en direct

Sous « Ellie écrit… », les étapes s’affichent au fur et à mesure, avec le
**chemin exact** consulté :

```
📂 Liste du dossier : L’homme volant/Worldbuilding → 12 éléments (5 dossiers, 7 notes)
   ▸ 12 éléments                    ← dépliable : chaque chemin, cliquable
📄 Lecture : L’homme volant/Worldbuilding/Personnages.md (3 200 caractères, tronqué)
🔎 Recherche : « homme volant templates » → 4 résultats
   Mot par mot : aucune note ne contient tous les mots
   ▸ 4 résultats                    ← dépliable : les chemins trouvés
📄 Lecture : Privé/journal.md → refusé
   🔒 verrouillé pour l’IA
```

- **Chemins cliquables** (dans le libellé et dans les listes dépliables) : une
  note s’ouvre dans l’éditeur ; un dossier est **révélé dans l’explorateur**
  (parents dépliés, dossier en évidence ; son aperçu s’ouvre s’il n’y a pas de
  note ouverte — la note en cours d’édition n’est jamais fermée). Sur la page
  Ellie, cliquer bascule vers l’écran Notes. Sur téléphone, le panneau 💬 se
  referme avant l’ouverture.
- **Refus** : `🔒 verrouillé pour l’IA`, `⛔ hors des dossiers autorisés`,
  `⛔ permission refusée…`. Un dossier listé affiche aussi « N éléments
  masqués » (verrouillés ou hors dossiers autorisés : leur nombre seulement,
  jamais leur nom ; le modèle, lui, ne le sait pas).
- Une lecture dit si elle est `complet` ou `tronqué` (y compris coupée pour
  tenir dans le contexte), et si le chemin a été corrigé.
- `↩️ Déjà consulté` : appel identique, non relancé.
- `🧠 Réflexion…` pendant que le modèle réfléchit.

Une fois la réponse terminée, la démarche reste dans le message sous la forme
d’un bandeau repliable **🔎 Démarche d’Ellie · 8 étapes + réflexion** (fermé
par défaut). Elle est enregistrée dans l’historique (et suit la variante
affichée après un « Régénérer »). Une étape ne garde que des **chemins et des
métadonnées** (nombre d’éléments, de caractères, indicateurs tronqué / mot par
mot / refus, jusqu’à 40 chemins par liste) : **jamais le contenu d’une note**.
Le raisonnement, lui, est conservé (6 000 caractères au plus) et part dans le
cloud avec la conversation.

### Ajouter un outil à Ellie

`registerEllieTool({ def, run, promptHint })` (`lib/ai/ellieChat.ts`) ajoute un
outil : sa définition pour le modèle, son exécution (renvoie `{ text, isError,
trace? }`) et une ligne d’usage dans le prompt. `registerStepPresenter(nom, {
start, finish })` (`lib/ai/ellieProcess.ts`) dit comment l’afficher dans la
démarche (libellé, chemin cliquable, liste dépliable). La déduplication, le
plafond d’appels, le budget de contexte et la réponse de secours s’appliquent
automatiquement à tout outil.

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
- Au plus 8 appels d’outils par réponse (les doublons ne comptent pas, mais
  3 doublons terminent la réponse) ; la recherche web ne lit que des
  extraits (pas de page entière) et DuckDuckGo peut refuser si on l’interroge
  trop (message clair). La recherche de l’outil `search` ne couvre pas les
  tâches ni le calendrier, seulement les notes.
- Le texte d’une note lue par un outil est coupé à 8 000 caractères (suite avec
  `offset`)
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
  `options.temperature` et `options.repeat_penalty`, et **toujours**
  `options.num_ctx` = 8192 (contexte ; voir « Éviter les boucles »). Ce
  contexte n’est pas encore un réglage : il est fixe. L’API OpenAI / LM
  Studio n’a pas de `repeat_penalty` : la pénalité est envoyée comme
  `frequency_penalty` égal à (valeur − 1), l’équivalent le plus proche
  (1 reste neutre des deux côtés).
