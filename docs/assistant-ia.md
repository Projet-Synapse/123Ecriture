# Assistant — parler avec l’IA locale dans 123Écriture

Assistant est le chat intégré de 123Écriture : ton Qwen (ou un autre modèle
local) devient un « second cerveau » *dans* l’app, en **lecture seule**.
Elle propose des textes ; rien n’est modifié dans une note sans un clic
sur **Copier** ou **Insérer dans la note**. On peut aussi **régénérer**
une réponse, ou en copier le texte markdown.

La passerelle MCP (Paramètres → 🤖 IA / Passerelle, `docs/passerelle-ia.md`)
reste disponible pour une IA *externe* (LM Studio, etc.). Assistant s’en sert
des mêmes règles : verrous 🔒, autorisations, dossiers autorisés, journal.

## 1. Activer Assistant

1. Paramètres → 🤖 IA / Passerelle → cocher **Activer la passerelle IA**.
   Tant que cette case est décochée, le panneau Assistant reste inerte.
2. Carte **💬 Assistant (chat dans l’app)** :
   - fournisseur **Ollama** (défaut) ou **OpenAI / LM Studio** ;
   - URL (défaut `http://127.0.0.1:11434`) ;
   - modèle (ex. `qwen3:8b`) ;
   - nom de l’IA (défaut « Assistant ») et prompt système / personnalité ;
   - option « Joindre la note ouverte par défaut » ;
   - **Température** (0 à 2, pas de 0,05) et **Pénalité de répétition**
     (0,5 à 2) : par défaut, le réglage du serveur est conservé (affichage
     « par défaut », le paramètre n’est pas envoyé). Une température plus
     haute rend Assistant plus inventive ; une pénalité au-dessus de 1 réduit
     les répétitions. Ces réglages s’appliquent au chat (panneau 💬 et
     page Assistant) et à l’ampoule 💡.
   - **Raisonnement** (réflexion visible, désactivé par défaut) et
     **🌐 Recherche web** (désactivée par défaut) : voir § 7.
   - **📚 Sources** (✅ tâches, 📅 calendrier, 🕸 vue graphique ; activées
     par défaut, une case chacune) : voir § 8.
3. **Tester la connexion** (liste les modèles via `/api/tags` ou `/v1/models`,
   et affiche ce que le modèle annonce : outils, raisonnement).

Le bouton **💬** de l’en-tête de l’éditeur ouvre le panneau (onglet du
panneau latéral droit sur le PC ; feuille plein écran sur le téléphone).
La page de chat plein écran (section **💬 Assistant** de la barre latérale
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

## 4. Ce qu’Assistant peut lire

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
- L’historique (`.123ecriture/ai-conversations.json`) conserve des
  **références lisibles** (nom + chemin), pas le corps des notes.
- Assistant peut aussi **chercher et lire d’elle-même** dans le coffre
  (`search`, `read_file`, `list_files`), et sur le web si tu l’as activé :
  voir § 7 « Outils, web et réflexion de l’Assistant ». Toujours la même décision
  que la passerelle (verrous 🔒, permissions Interdit / Demander / Toujours,
  dossiers autorisés, journal). « Demander » est encore traité comme un
  refus (pas d’écran de confirmation).

Assistant **n’écrit pas** dans le coffre. Les boutons **Copier**, **Insérer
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
`.123ecriture/ai-conversations.json`, dès le premier message (le fichier
est créé s’il n’existe pas encore : une lecture « fichier introuvable » est
traitée comme un historique vide, pas comme un échec d’écriture). Ce fichier
**voyage avec le coffre** (synchronisation cloud, comme les tâches et les
préférences ; Paramètres → Synchronisation → type « Configuration »). Le
journal IA (`ai-journal.json`) reste, lui, local.

Fusion entre appareils (`lib/sync/aiMerge.ts`) : jamais d’écrasement, la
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
conversation** dans `.123ecriture/ai-drafts.json` (même dossier, non
synchronisé). Quitter le panneau ou la page, changer de section ou de
conversation, ou redémarrer l’app : le champ en bas retrouve ce qui
s’y trouvait. Le brouillon est effacé une fois le message envoyé.

## 5. Ampoule 💡 — suggestions sur la note ouverte

À côté du statut **Enregistré** de l’éditeur, le bouton **💡** demande à
Assistant d’analyser la note ouverte (même connexion, mêmes verrous, mêmes
réglages de température et de pénalité). Il est grisé si l’IA n’est pas
activée ou si le fichier est verrouillé 🔒. Le prompt système
personnalisé, s’il y en a un, est conservé : l’ampoule l’ajoute, elle
ne l’écrase pas. Assistant n’écrit pas dans le fichier : elle propose
seulement.

Elle commence par une courte ouverture (un bonjour, ou ce qu’elle a
remarqué dans le texte), puis des idées commentées et justifiées, en
liste à puces. Pendant l’analyse, l’ampoule affiche un indicateur de
chargement ; un nouveau clic annule. Les réponses arrivent en
**notifications empilables** (lisibles, fermables par ✕) : l’ouverture
occupe la première bulle, puis les idées (au plus 4 bulles ; au-delà,
« … et N autres »). Un clic sur une bulle ouvre le détail dans le
panneau Assistant : **Copier**, **Insérer dans la note** et **Régénérer**
(si c’est la dernière réponse, et qu’un message de ta part la précède)
exigent toujours un clic. Rien n’est modifié tout seul.

## 6. Page de chat Assistant (barre latérale)

La barre latérale gauche (PC) / la barre du bas (téléphone) a une section
**💬 Assistant**, entre Calendrier et Paramètres. Elle ouvre une **page de chat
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
- réponses affichées en Markdown, état « Assistant écrit… » avec la réponse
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
- l’historique est enregistré dans `.123ecriture/ai-conversations.json`
  (synchronisé avec le cloud, cf. § 4 ; comme le panneau : les deux partagent les mêmes conversations). Quitter
  la page puis y revenir retrouve la conversation en cours (y compris une
  « Nouvelle » encore vide) et le texte non envoyé encore dans le champ
  (brouillons partagés avec le panneau 💬, y compris après un
  redémarrage). Quitter la page ou le panneau **n’interrompt pas** une
  réponse en cours : la génération continue en arrière-plan et
  s’enregistre dans l’historique. En revenant, on voit la réponse déjà
  terminée, ou « Assistant écrit… » si elle n’a pas fini. Seul le bouton
  **Stop** interrompt. Si l’appli est fermée pendant une génération, un
  état « réponse interrompue » est affiché au prochain lancement.

Différence avec le panneau : la page n’a pas d’éditeur, donc pas de
curseur. **Insérer dans la note** ajoute la réponse **à la fin** de la
note ouverte (ligne vide de séparation, contenu et propriétés intacts) ;
le fichier est relu puis réécrit au moment du clic. Le bouton est grisé
sans note ouverte, ou si la dernière note ouverte n’est pas une note texte
(canvas, graphique, etc.). Un lien `[[…]]` cliqué dans une réponse ouvre la
note dans l’écran Notes (pas de création automatique depuis la page).

## 7. Outils, web et réflexion de l’Assistant

Assistant n’attend plus qu’on lui joigne une note : elle peut mener sa propre
enquête, par une **boucle bornée** — au plus **8 appels d’outils** par
réponse, puis une réponse finale sans outil (voir « Éviter les boucles »
ci-dessous). Les consignes d’usage des outils
sont ajoutées au prompt système **même si tu l’as personnalisé** (un prompt
qui ne parle pas d’outils ne l’empêche donc plus de s’en servir).

### Ce que fait Assistant

| Outil | Rôle | Garde-fous |
| --- | --- | --- |
| `search` | cherche dans les **noms et le contenu** des notes. C’est la recherche du coffre (#263) : plusieurs mots = tous dans la même note ; **si aucune note ne les a tous, repli automatique mot par mot** (notes les plus complètes d’abord, signalées « partiels »), les dossiers dont le nom correspond sont renvoyés aussi ; accents, casse et apostrophes (’ = ') ignorés, `"phrase"`, `OR`, `-exclure`, `tag:`, `file:`, `path:` | permission « Chercher » ; l’arbre est filtré **avant** la recherche : une note verrouillée 🔒 ou hors des dossiers autorisés n’est même pas lue ; chaque résultat est re-contrôlé. **Depuis la v0.5.6**, la recherche travaille par tranches de quelques millisecondes (elle ne fige plus l’interface, même sur 3 000 notes) et garde les notes déjà lues en cache — voir `docs/RECHERCHE.md` |
| `read_file` | lit une note trouvée (coupée à 8 000 caractères pour un petit modèle ; le message annonce alors l’`offset` pour lire la suite). Le chemin n’a pas à être parfait : apostrophe droite, casse, accents ou « .md » oublié sont corrigés (une seule note possible), sinon les chemins proches sont proposés | permission « Lire », verrous, dossiers autorisés (re-contrôlés sur le chemin corrigé) |
| `list_files` | montre le contenu d’un dossier : sous-dossiers (avec leur nombre de fichiers) puis notes, chacun avec son **chemin complet**. `depth` (1 à 3, défaut 1) descend dans les sous-dossiers : `depth: 2` = un dossier **et** ses sous-dossiers en un appel. Plafonné à 80 lignes (le reste est annoncé : relancer sur un sous-dossier). Dossier introuvable → dossiers proches ; chemin d’une note → « c’est une note, utilise read_file » | idem ; la permission « Lire » est exigée aussi pour `search` (sinon refus explicite plutôt qu’un faux « Aucun résultat ») |
| `web_search` | recherche sur le web — **seulement si activée** | voir ci-dessous |

Chaque appel est écrit dans le **journal IA** (refus compris, y compris
`web : <requête>` pour le web).

### Recherche web (désactivée par défaut)

Paramètres → 🤖 IA / Passerelle → **🌐 Recherche web de l’Assistant** :

- **Désactivée** (défaut) : rien ne part sur Internet.
- **DuckDuckGo** : page HTML, **sans compte ni clé**. Les mots cherchés (et
  ton adresse IP) sont envoyés à DuckDuckGo ; l’interface le dit clairement.
- **SearXNG (le mien)** : ton propre serveur, adresse à saisir. Le garde réseau
  s’applique : `http://` seulement vers le réseau local (192.168.x.x, 10.x.x.x,
  Tailscale, `.local`), `https://` ailleurs. Il faut que ton SearXNG accepte le
  JSON (`search.formats: [html, json]` dans son `settings.yml`).

Choix « sobre » : **aucune clé d’API (Brave, Tavily…)** n’est utilisée, parce
qu’une clé saisie dans les préférences voyagerait avec le coffre dans le cloud.
Seuls titres, adresses et courts extraits reviennent à l’Assistant (5 résultats) ;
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
  Une seule note lue de 20 000 caractères suffisait : Assistant « oubliait » ce
  qu’elle cherchait et refaisait les mêmes appels. Désormais Assistant demande
  **8 192 jetons** (`num_ctx`, constante `AI_NUM_CTX`) à chaque requête
  Ollama, lit au plus **8 000 caractères** par note et ne renvoie au modèle
  que **12 000 caractères d’outils par réponse** ; au-delà, on passe à la
  réponse finale. Un `OLLAMA_CONTEXT_LENGTH` plus grand côté serveur est
  ramené à 8 192 pour l’Assistant.
- **Appels identiques.** Un appel identique à un appel déjà fait dans la même
  réponse (mêmes arguments, à l’apostrophe, la casse, l’accent, le « .md » ou
  la barre finale près) **n’est pas relancé** : le modèle reçoit le même
  résultat avec la note « Déjà consulté… ne le redemande pas », et l’étape
  s’affiche `↩️ Déjà consulté : …`. Ils ne comptent pas dans la limite de 8,
  mais **au bout de 3 doublons**, Assistant doit conclure.
- **Chemins approximatifs.** Un `read_file` raté pour une apostrophe (’ ou ')
  renvoyait « Fichier introuvable » et le modèle réessayait : le chemin est
  maintenant retrouvé ou corrigé (voir plus haut).
- **Identifiants d’appels.** Les numéros d’appels repartaient de `call_0` à
  chaque tour de boucle : OpenAI / LM Studio ne savaient plus relier un
  résultat à son appel. Ils sont uniques sur toute la réponse (`call_1`,
  `call_2`…).
- **Historique d’un tour à l’autre.** Les résultats d’outils ne sont pas
  conservés dans la conversation (volontairement : pas de contenu de notes).
  Assistant recevait donc une réponse sans savoir ce qu’elle avait déjà ouvert. Le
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

Pendant qu’une réponse charge, l’en-tête du message dit **ce que fait
l’assistant maintenant** (et depuis combien de secondes, au-delà de 4 s) :

| En-tête | Quand |
| --- | --- |
| « Murphy attend la réponse du serveur… » | requête envoyée, rien reçu (modèle qui charge, outil serveur qui tourne) |
| « Murphy réfléchit… » | raisonnement reçu (`reasoning_content`, `thinking`, `<think>`) |
| « Murphy prépare un appel d’outil… » | l’appel d’outil arrive en morceaux, ou est écrit en texte (`<tool_call>`, `[OUTIL]`) |
| « Murphy consulte le coffre… » / « cherche sur le web… » / « attend un outil du serveur… » | un outil s’exécute |
| « Murphy analyse les résultats… » | relecture des résultats avant de continuer |
| « Murphy écrit… » | le texte de la réponse arrive |

Sous cet en-tête, les étapes s’affichent au fur et à mesure, **avant même la
fin du flux** : dès que le modèle a annoncé le nom de l’outil, l’étape existe
(« 📄 Lit une note… »), puis son chemin apparaît (« 📄 Lit la note A/B.md »), puis
elle se termine avec le libellé de résultat ci-dessous (✓, 🔒 / ⛔ ou ⚠️). Sur
écran étroit, seules les 4 dernières étapes sont visibles ; les précédentes se
replient en une ligne (« ▸ 3 étapes précédentes »). Le raisonnement en cours
montre ses deux dernières lignes, le détail reste repliable. Chaque étape montre
le **chemin exact** consulté :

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
  Assistant, cliquer bascule vers l’écran Notes. Sur téléphone, le panneau 💬 se
  referme avant l’ouverture.
- **Refus** : `🔒 verrouillé pour l’IA`, `⛔ hors des dossiers autorisés`,
  `⛔ permission refusée…`. Un dossier listé affiche aussi « N éléments
  masqués » (verrouillés ou hors dossiers autorisés : leur nombre seulement,
  jamais leur nom ; le modèle, lui, ne le sait pas).
- Une lecture dit si elle est `complet` ou `tronqué` (y compris coupée pour
  tenir dans le contexte), et si le chemin a été corrigé.
- `↩️ Déjà consulté` : appel identique, non relancé.
- `🧠 Réflexion…` pendant que le modèle réfléchit.
- `🛰 Outil serveur : …` : un outil exécuté **par le serveur** (Open WebUI), voir
  § « Avec Open WebUI ».
- **Erreurs visibles** : une étape en échec est en rouge (⚠️) ; si la réponse
  s’arrête sur une erreur (serveur injoignable, HTTP 502, flux coupé), une étape
  « 🛑 Erreur : la réponse s’est arrêtée » (avec le message) est ajoutée à la
  démarche enregistrée, qui s’ouvre d’elle-même.

Une fois la réponse terminée, la démarche reste dans le message sous la forme
d’un bandeau repliable **🔎 Démarche de l’Assistant · 8 étapes (1 refus) + réflexion**
(fermé par défaut, sauf après une erreur). Elle est enregistrée dans l’historique (et suit la variante
affichée après un « Régénérer »). Une étape ne garde que des **chemins et des
métadonnées** (nombre d’éléments, de caractères, indicateurs tronqué / mot par
mot / refus, jusqu’à 40 chemins par liste) : **jamais le contenu d’une note**.
Le raisonnement, lui, est conservé (6 000 caractères au plus) et part dans le
cloud avec la conversation.

### Ajouter un outil à l’Assistant

`registerAiTool({ def, run, promptHint, enabled })` (`lib/ai/aiChat.ts`) ajoute un
outil : sa définition pour le modèle, son exécution (renvoie `{ text, isError,
trace? }`), une ligne d’usage dans le prompt et, si besoin, une condition
`enabled` (case cochée…) : l’outil n’est proposé que si elle est vraie. Tâches,
calendrier et graphe s’enregistrent ainsi (`lib/ai/aiSources.ts`). `registerStepPresenter(nom, {
start, finish })` (`lib/ai/aiProcess.ts`) dit comment l’afficher dans la
démarche (libellé, chemin cliquable, liste dépliable). La déduplication, le
plafond d’appels, le budget de contexte et la réponse de secours s’appliquent
automatiquement à tout outil.

### Selon le modèle

- **Outils natifs** : `qwen2.5` (7b), `qwen3`, `glm-5.3-flash` (y compris
  `:cloud`) annoncent les *tools* dans Ollama ; `qwen3` et `glm-5.3-flash`
  annoncent aussi *thinking*. « Tester la connexion » affiche ce que le modèle
  annonce (« Outils : oui · Raisonnement : non »), via `/api/show` (Ollama ≥ 0.6.4).
- **Repli en texte** : si le serveur répond qu’un modèle « ne gère pas les
  outils », Assistant bascule (et s’en souvient) sur un protocole texte : elle écrit
  une ligne `[OUTIL] search {"query":"…"}` que l’appli détecte, exécute, puis lui
  renvoie le résultat. La ligne n’est jamais affichée. Moins fiable qu’un appel
  natif.
- **L’ampoule 💡** n’utilise ni outils, ni web, ni réflexion : l’analyse de la
  note ouverte reste rapide et locale.
- Un petit modèle (7 b) appelle parfois mal un outil, ou oublie d’en appeler :
  reformuler (« cherche dans mes notes … ») aide. Chaque tour avec outils
  ajoute des aller-retours : compter plus de temps.

### Formats d’appel d’outil acceptés

Assistant lit l’appel d’outil d’un modèle sous ces formes, dans cet ordre :

1. **Appels natifs** : Ollama `message.tool_calls` ; OpenAI / LM Studio / Open WebUI
   `choices[0].delta.tool_calls` (en fragments : les fragments suivants sont
   reliés au premier par leur `index`, même sans `id`) ou `choices[0].message.tool_calls`.
   Une réponse JSON non streamée (serveur qui ignore `stream`) est lue aussi.
2. **Appel écrit en texte** (le serveur ne l’a pas converti) : balises
   `<tool_call>{"name":"…","arguments":{…}}</tool_call>` (Qwen / Hermes), ligne
   `[OUTIL] nom {…}`, ou objet JSON `{"name":"…","arguments":{…}}` seul ou dans un
   bloc ```json. L’appel est exécuté, et un avertissement le signale.

Quand rien n’est exécuté, l’Assistant le dit plutôt que de s’arrêter en silence :
appel illisible (JSON tronqué), `finish_reason: tool_calls` sans appel reçu,
réponse vide, ou réponse qui semble annoncer une action (« … : ») alors que des
outils étaient proposés et qu’aucun appel n’est arrivé. Un refus (permission,
dossier hors liste, outil inconnu) apparaît toujours comme étape de la démarche.

### Avec Open WebUI

- **Endpoint** : Open WebUI sert l’API OpenAI sur `/api/chat/completions` (alias
  `/api/v1/chat/completions`), pas sur `/v1/…` à la racine. Pour le proxy Ollama,
  l’URL de base est `http://hôte:3000/ollama`. Vérifie l’URL de base si la liste des
  modèles ou le chat échouent.
- **Appel de fonction** : dans les réglages avancés du modèle, mets *Function
  Calling* sur **Natif**. En mode « Par défaut », le modèle écrit souvent son
  appel en texte, ou le serveur ne le transmet pas.
- **Outils attachés au modèle** : des outils serveur attachés au modèle (Espace de
  travail → Modèles → Outils) **remplacent** la liste d’outils envoyée par
  123Écriture : le modèle n’appelle plus que ceux du serveur, et l’Assistant les
  affiche comme « Outil inconnu ». Détache-les pour utiliser les outils de l’Assistant.
- **Modèle personnalisé** : un system prompt qui impose son propre format d’appel
  peut entrer en conflit avec les outils natifs ; le modèle de base doit gérer les
  outils (`ollama show <modèle>` annonce la capacité `tools`).
- **Test de contrôle** : le même message dans l’interface web d’Open WebUI. Si le
  modèle s’y arrête aussi sur « … : », le problème vient du serveur.
- **Ce que le serveur peut montrer à l’Assistant** (lu dans le code d’Open WebUI,
  `middleware.py` / `main.py`). 123Écriture est un client API : il n’envoie ni
  `chat_id` ni `session_id`, donc Open WebUI n’a pas d’émetteur d’événements
  (`get_event_emitter` exige `chat_id` **et** `message_id`) et répond par un simple
  flux de passage. Les événements `status`, `chat:completion`, `files`, `embeds`…
  ne partent que sur le **WebSocket** de l’interface web : ils ne sont **pas** dans
  `/api/chat/completions`. Seul passe, en tête de flux, un fragment
  `data: {"sources":[{"source":{"name":…},"document":[…],"metadata":[{"parameters":{…}}],"tool_result":true}]}`
  quand un outil serveur a répondu avant la génération (Function Calling **legacy** :
  l'outil est choisi et exécuté par un appel préalable, puis son résultat est injecté
  dans le prompt). L’Assistant le lit et l’affiche comme « 🛰 Outil serveur : nom »
  avec ses paramètres (jamais le contenu). Il lit aussi, si un proxy ou une version
  les envoie dans le flux, les fragments `{"type":"status","data":{…}}`,
  `{"event":{…}}` et les cadres `{"data":{"type":"status",…}}`.
- **Rien dans le flux ?** Pendant l’exécution d’un outil serveur en mode legacy
  (avant le premier mot), le serveur n’envoie rien : l’en-tête reste sur « attend la
  réponse du serveur… » avec le compteur de secondes. En mode **Natif**, Open WebUI
  exécute ses outils dans une tâche de fond liée à un chat : un client API sans
  `chat_id` reçoit les `tool_calls` tels que le modèle les écrit, sans résultat
  d’outil serveur. Pour voir les étapes internes de l’outil de Murphy, il faudrait
  que le serveur les renvoie dans le flux (fragments `sources`, ou `status` via un
  filtre / pipe), ou que l’outil écrive lui-même une ligne de progression dans sa
  réponse.

## 8. Sources : tâches, calendrier, vue graphique (façon « notebook »)

En plus du coffre et du web, Assistant peut interroger — **en lecture seule** — ce
que 123Écriture sait de ton travail, pour **raisonner sur l’ensemble, citer ses
sources et faire des liens** (l’esprit de NotebookLM, avec ton modèle local).
Ces outils s’ajoutent aux précédents, dans la même boucle (8 appels au plus par
réponse) et la même démarche visible.

| Source | Outil | Ce qu’il répond |
| --- | --- | --- |
| ✅ Tâches | `list_tasks` | les tâches de **toutes** tes listes, filtrables : `list` (nom de liste), `status` (à faire par défaut, `done`, `all`), `due` (`overdue` en retard, `today`, `tomorrow`, `week` = 7 prochains jours, `none`, ou une date), `note` (tâches qui citent une note en `[[lien]]` ou la joignent), `query` (mot). En retard d’abord, sans échéance en dernier ; sous-tâches `1/2`, notes citées, pièces jointes. |
| 📅 Calendrier | `list_events` | les évènements d’une période : `today`, `tomorrow`, `week` (lundi → dimanche), `next_week`, `month`, `next_7_days` (défaut), ou `from` / `to` (AAAA-MM-JJ ou JJ/MM/AAAA), `query`. Groupés par jour, triés par heure. |
| 🕸 Vue graphique | `graph_links` | les notes **que cite** une note (liens sortants), celles **qui la citent** (rétroliens) et son **groupe de couleur** |
| | `graph_neighbors` | les voisins à **profondeur 1 ou 2** (avec le sens du lien, et la note « par laquelle » on arrive à distance 2) |
| | `graph_top` | les notes les **plus connectées**, du coffre ou d’un dossier (nombre de voisins, sortants, rétroliens) |
| | `graph_orphans` | les notes **orphelines** (aucun lien entrant ni sortant), du coffre ou d’un dossier |
| | `graph_group` | le **groupe de couleur** d’une note (couleur et requête, #272), ou, sans note, la légende des groupes avec leur effectif |

Chaque réponse d’outil est **compacte** (une ligne par élément, 15 tâches /
25 évènements / 25 liens par défaut, « +N autres » au-delà) et commence par un
résumé chiffré. Les notes sont données sous la forme `[[Nom]] (chemin.md)` : le
nom pour la citer, le chemin pour la lire avec `read_file`.

### Consignes données au modèle

Ajoutées au prompt même si tu l’as personnalisé : quand appeler chaque outil
(« qu’ai-je à faire ? » → `list_tasks` ; « cette semaine ? » → `list_events` ;
« qu’est-ce qui est lié à… ? » → `graph_*`), ne jamais deviner l’agenda ou les
tâches, **`search` / `read_file` pour le CONTENU, `graph_*` pour la STRUCTURE**,
la démarche conseillée pour comprendre un sujet (`search` → `graph_neighbors` sur
la note centrale → `read_file` sur une ou deux voisines), **dire d’où vient
chaque information** (tâche, évènement, note), **citer chaque note en
`[[Nom]]`** avec le nom exact donné par l’outil, ne jamais inventer une tâche,
un évènement ou un lien. La date du jour y figure (pour « aujourd’hui », « demain »).

### Dans la démarche

Chaque appel apparaît comme une étape, avec son icône et un résumé (jamais le
détail des tâches ou des notes) :
`✅ Tâches : liste « Roman », en retard` → `Tâches : 3 à faire, sur 12 (dont 9 à faire).` ;
`📅 Calendrier : cette semaine` → `Calendrier : 4 évènement(s) cette semaine (…).` ;
`🕸 Voisins de « Aelis » (profondeur 2)` → `Voisinage de « Aelis » (Roman/Aelis.md), profondeur 2 : 3 voisin(s) direct(s), 7 à distance 2.`

### Permissions

Paramètres → 🤖 IA / Passerelle → carte de l’Assistant → **📚 Sources de l’Assistant dans
l’app** : une case par source (✅ Tâches, 📅 Calendrier, 🕸 Vue graphique).
**Activées par défaut** : comme la lecture du coffre, ces données restent sur ton
réseau (ton Ollama) — contrairement au web, désactivé par défaut. Décocher une
source retire ses outils et ses consignes, et un appel forcé est refusé. Seul ce
qui est décoché est enregistré (`aiChat.disabledSources`) ; il suit tes préférences.

Au-delà des cases, **les mêmes règles que le reste** s’appliquent à chaque appel
(réglages relus à chaque fois) :

- passerelle activée **et** permission « Lire » accordée (« Demander » = refus,
  comme partout) ;
- **🕸 graphe** : l’index n’est construit que sur les notes **visibles** pour
  l’IA. Une note verrouillée 🔒 ou hors des dossiers autorisés n’est ni lue,
  ni comptée, ni citée, et n’est jamais l’extrémité d’un lien ;
- **✅ tâches et 📅 calendrier** : une tâche ou un évènement n’appartient à aucun
  dossier. Dès que tu limites l’IA à des **dossiers autorisés**, ces deux sources
  lui restent **fermées** (refus expliqué). Sinon, un `[[lien]]` vers une note
  verrouillée ou non autorisée, dans le texte d’une tâche ou d’un évènement, est
  remplacé par « [note privée] » ;
- chaque appel est écrit dans le **journal IA** (`list_tasks : …`,
  `graph_links : …`), refus compris ;
- l’**ampoule 💡** n’utilise aucune de ces sources ; la **passerelle MCP**
  externe ne les expose pas (Assistant seulement).

### Comment le graphe est calculé

- Mêmes liens que la vue graphique : `[[Nom]]`, `[[dossier/Nom]]`, alias et ancres
  ignorés, extension tolérée. À homonymes, la note du **même dossier** gagne (comme
  au clic dans l’éditeur). Les liens sont **orientés** (sortants / rétroliens),
  alors que le dessin de la vue graphique fusionne A→B et B→A ; le nombre de
  « voisins » d’une note compte, comme dans la vue, chaque voisin une fois.
- **Plus de limite à 500 notes** : la vue graphique n’en lit que 500 (lecture lente
  sur Android) ; l’index de l’Assistant en lit jusqu’à **3 000** (notes markdown seulement),
  12 en parallèle. Au-delà, la réponse porte la mention « Index partiel : N notes
  sur M ».
- Mis en **cache** : une note est relue si sa date de modification change ; sur
  Android (la date n’y est pas fiable) elle est gardée **2 minutes**. Le premier
  appel d’un gros coffre peut donc être long (compter quelques secondes sur PC,
  davantage sur téléphone) ; les suivants sont immédiats. Un changement de groupes
  de couleur vide le cache.
- Les notes de type toile, graphique, dessin ou code ne portent pas de `[[liens]]` :
  elles ne sont pas dans l’index (la vue graphique, elle, les dessine).

### Ce qu’il faut savoir d’un petit modèle

Sept outils de plus : le modèle doit choisir parmi une dizaine. Un 7 b
(`qwen2.5:7b`) appelle correctement un outil quand la question est nette
(« mes tâches en retard », « qu’est-ce que j’ai demain ») ; il se trompe plus
souvent quand il faut **enchaîner** (chercher, ouvrir le graphe, lire des voisines,
recouper avec le calendrier) — avec 8 appels au plus par réponse, un raisonnement
long est coupé. Il peut oublier un paramètre, choisir `search` au lieu d’un
`graph_*`, ou citer une note sans le nom exact. Reformuler en nommant la source
(« regarde mes tâches », « quelles notes sont liées à Aelis ? ») aide. Un modèle
plus grand ou plus récent sera sensiblement meilleur sur ces enchaînements.

## 9. Outils, harnais et skills par conversation

Le bouton **＋** à gauche du 📎 ouvre une bulle : interrupteur par outil, skills
(notes Markdown d'un dossier du coffre), harnais (préréglages) et consignes, par
conversation ou par défaut. Voir `docs/ASSISTANT-OUTILS.md`.

## Limites actuelles

- Le panneau s’ouvre depuis l’éditeur (une note ouverte) ; la page Assistant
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
- Tâches, calendrier et graphe : lecture seule (§ 8). Assistant ne coche pas une
  tâche et ne crée pas d’évènement. Pas de rappel ni de recherche dans les
  pièces jointes des tâches (seulement leur nom).
- Au plus 8 appels d’outils par réponse (les doublons ne comptent pas, mais
  3 doublons terminent la réponse) ; la recherche web ne lit que des
  extraits (pas de page entière) et DuckDuckGo peut refuser si on l’interroge
  trop (message clair). La recherche de l’outil `search` ne couvre pas les
  tâches ni le calendrier, seulement les notes : pour eux, `list_tasks` et
  `list_events` (§ 8).
- Le texte d’une note lue par un outil est coupé à 8 000 caractères (suite avec
  `offset`)
  (limite du contexte d’un petit modèle) ; le gros du coffre ne tient pas en
  une fois : Assistant lit les notes qu’elle juge utiles.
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


## Supertags : guide et fiches

Les consignes « Guide pour l'Assistant » des supertags de la note courante sont jointes au prompt avec la note (jamais si elle est verrouillée 🔒). La note jointe contient sa fiche `123-fiche` ; la recherche (`search`) compte les valeurs des fiches comme des propriétés. L'Assistant ne lit pas l'index des liens directement. Voir docs/SUPERTAGS.md.
