# Assistant — la bulle « + » : outils, harnais et skills

Sous le champ de saisie de l'Assistant (page **💬 Assistant** et panneau 💬 de
l'éditeur), le bouton **＋** — à gauche du 📎 — ouvre une bulle (popover sur
PC, feuille du bas sur téléphone) qui règle **cette conversation** :
🧰 harnais, 🛠 outils, 📘 skills, 📝 consignes.

Tout ce qui est dans la bulle est **réellement branché** (voir « Ce qui est
branché » plus bas). Le bouton est grisé pendant qu'une réponse s'écrit : on
règle entre deux messages.

## 1. Ce que l'Assistant sait déjà faire (inventaire)

| Capacité | Où elle se règle |
| --- | --- |
| Outils du coffre `search`, `list_files`, `read_file` (lecture seule) | permissions / verrous 🔒 / dossiers autorisés : Paramètres → 🤖 IA / Passerelle |
| `web_search` (DuckDuckGo ou SearXNG) | Paramètres → 🤖 IA / Passerelle (désactivée par défaut) |
| Sources : ✅ tâches (`list_tasks`), 📅 calendrier (`list_events`), 🕸 graphe (`graph_*`) | Paramètres → 🤖 IA / Passerelle (une case chacune) |
| Fournisseur (Ollama, OpenAI / LM Studio / Open WebUI), URL, **modèle**, température, raisonnement | Paramètres → 🤖 IA / Passerelle ; le **modèle** se change aussi depuis le sélecteur à droite du champ |
| Nom et **prompt système** global | Paramètres → 🤖 IA / Passerelle |
| Note ouverte, notes jointes 📎 / `[[` | sous le champ |
| Historique des conversations (synchronisé) | `.123ecriture/ellie-conversations.json` |

Il n'existait **pas** de skills, de harnais ni d'interrupteur d'outil par
conversation : la bulle les ajoute. (`liens_entrants()` est une fonction de
*propriété* — formules —, pas un outil de l'Assistant.)

## 2. Les outils (interrupteur par outil)

Une ligne par outil, avec son nom technique : 🔎 `search`, 📂 `list_files`,
📄 `read_file`, 🌐 `web_search`, ✅ `list_tasks`, 📅 `list_events`, 🕸 les cinq
`graph_*` (un seul interrupteur).

Couper un outil pour la conversation, c'est :

1. ne plus le **proposer** au modèle (définitions envoyées au serveur) ;
2. ne plus le **décrire** dans le prompt (et lui dire qu'il est coupé) ;
3. le **refuser** s'il l'appelle quand même (y compris avec le repli texte
   `[OUTIL]`) : étape « refusée » dans la démarche, rien n'est lu ni journalisé ;
4. si tous les outils sont coupés, le tour se fait **sans outils** (discussion pure).

Un interrupteur ne peut que **retirer** : il n'accorde jamais un droit refusé
ailleurs. Un outil que les réglages bloquent est **grisé avec la raison** (IA
désactivée, permission « Lire » / « Chercher » non accordée, recherche web ou
source désactivée dans les Paramètres, tâches / calendrier fermés par les
dossiers autorisés).

## 3. Les skills

Une **skill** = une **note Markdown** du dossier des skills (par défaut
**`Skills/`**, réglable dans la bulle ; sous-dossiers compris). Écrite comme
des consignes — une « fiche méthode » :

```markdown
---
description: Relire un texte sans le réécrire à ma place   # optionnel : phrase d'aide
---
Quand je te donne un texte à relire : 1. dis d'abord ce qui fonctionne…
```

- Le **libellé** est le nom du fichier ; le frontmatter n'est pas envoyé au modèle.
- **Interrupteur** : la skill est ajoutée au prompt système **à chaque message**
  de la conversation, **relue dans la note au moment de l'envoi** (modifier la
  note change l'Assistant tout de suite). Au plus 8 skills actives ; 6 000
  caractères par skill et 12 000 au total (au-delà : tronquée, avec un avis).
- **Insérer** : colle le texte de la note dans le champ de saisie (rien n'est
  envoyé).
- Mêmes garde-fous qu'une note jointe 📎 : une skill **verrouillée 🔒**, hors des
  dossiers autorisés, ou sans permission « Lire » n'est **jamais lue** (🔒 et
  raison affichées ; si elle le devient après activation, un avis l'indique).
- Le dossier doit être **visible** (un dossier caché comme `.123ecriture/` n'est pas
  listé par l'explorateur). Dossier absent : « Créer le dossier avec un exemple »
  crée `Skills/Relecture.md` (un seul niveau, jamais un dossier existant).
- Les skills sont des notes normales : elles se **synchronisent** avec le coffre
  et se modifient dans l'éditeur.

## 4. Les harnais

Un **harnais** est un préréglage : **outils + skills + consignes** (+ **modèle**,
optionnel). Trois sont intégrés :

| Harnais | Effet |
| --- | --- |
| ⚙️ Standard | tous les outils permis par les réglages, aucune skill |
| 📚 Coffre seul | cherche / liste / lit les notes ; ni web, ni tâches, ni calendrier, ni graphe |
| 💭 Sans outils | aucun outil |

**＋ Enregistrer cette configuration** crée le sien (nom, case « Retenir aussi le
modèle »). Appliquer un harnais **remplace** les outils, skills et consignes de
la conversation ; si le harnais retient un modèle, il est appliqué comme un
choix dans le sélecteur de modèle (réglage global `aiChat.model`, pas par
conversation). Modifier ensuite quoi que ce soit retire l'étiquette du harnais.
Un harnais personnel se supprime depuis la bulle.

## 5. Pastilles

Près du champ, de petites pastilles montrent ce qui s'écarte du réglage « tout
permis » : 🧰 harnais, 🛠 `n/7 outils` (ou « Aucun outil »), 📘 une par skill,
📝 consignes. Un appui rouvre la bulle. Rien d'actif : aucune pastille.

## 6. Persistance

- **Par conversation** : champ `setup` de la conversation dans
  `.123ecriture/ellie-conversations.json` (déjà synchronisé, fusion par
  conversation). Enregistré dès que la conversation a des messages ; avant, avec
  le premier message. Une conversation **sans** `setup` suit le défaut du coffre.
- **Par défaut** : fichier caché **synchronisé** `.123ecriture/ellie-setup.json`,
  créé seulement quand on change quelque chose :

  ```json
  { "version": 1, "skillsFolder": "Skills",
    "defaults": { "disabledTools": ["web_search"], "skills": [], "instructions": "" },
    "harnesses": [ { "id": "h-…", "name": "…", "disabledTools": [], "skills": [], "instructions": "", "model": "…", "updatedAt": "…" } ] }
  ```

  « Utiliser pour les nouvelles conversations » écrit `defaults`. Au **premier
  message**, le réglage en vigueur est **figé** dans la conversation : changer
  le défaut plus tard ne modifie pas une conversation commencée. « Revenir au
  défaut » retire le `setup` propre de la conversation.
- Synchro (modèle `.123ecriture/*.json`) : liste blanche (`syncRules.ts`,
  `nativeVaultAdapter.ts`, `cloudVaultCore.ts`), fusion structurée par `id`
  de harnais (`configMerge.ts`) et, sans base, union des harnais (le plus récent
  par harnais) ; `configGuard.ts` refuse un fichier mal formé ; relecture après
  une synchro (`SyncStatusContext`). Fichier illisible : copie `.corrupt-*` avant
  toute réécriture.

## 7. Ce qui est branché — et ce qui ne l'est pas

Branché, testé (tests unitaires + navigateur) : interrupteurs d'outils (définitions,
prompt, refus à l'exécution, régénération), skills (lecture à l'envoi, garde-fous,
troncature), consignes, harnais (intégrés et personnels), pastilles, défaut des
nouvelles conversations, persistance et synchro.

Limites :

- Les outils sont **ceux qui existent** (lecture seule). Aucun outil d'écriture,
  ni de MCP externe, ni de « mémoire » persistante de l'Assistant : ils
  n'apparaissent donc pas dans la bulle.
- Le **modèle** d'un harnais passe par le réglage global, pas par conversation.
- Les skills sont des **instructions** ajoutées au prompt, pas du code : un petit
  modèle local peut les suivre imparfaitement, et elles consomment du contexte
  (12 000 caractères au plus).
- Une skill est référencée par son **chemin** : renommer ou déplacer la note la
  rend « introuvable » (avis, bouton « Retirer »).
- Dossier de skills : un seul niveau pour la création automatique de l'exemple.
- L'ampoule 💡 n'utilise pas ces réglages (analyse de note rapide et locale).
- Sur Android, la bulle est une feuille du bas ; le clavier peut en recouvrir le
  bas quand on tape les consignes (à faire défiler). **Non testé sur un vrai téléphone.**
