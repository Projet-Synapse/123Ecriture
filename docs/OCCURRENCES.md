# Occurrences

Dictionnaire personnel de mots (personnages, lieux, notions…) stocké dans `.123ecriture/occurrences.json` (synchronisé, fusion par `id`).
Code : `apps/mobile/lib/occurrences/`, `lib/editor/occurrence*.ts`, `lib/mentions/`, `components/OccurrencesPanel.tsx`.

## Où les consulter

- Section **🔤 Occurrences** du menu principal (gauche sur PC, barre de sections sur mobile) : recherche, liste, fiche, mentions non liées.
- Aussi l'onglet 🔤 de la barre latérale droite de Notes (bouton ◀), à côté de ＃ Supertags.

## Écrire une occurrence dans une note

Syntaxe : `{{mot}}` (rendue en pastille en Live Preview). La commande slash « Occurrence » insère `{{}}`.

- Taper `{{` ouvre les suggestions : **« ➕ Créer « mot » » en tête** quand le texte tapé n'est pas déjà un mot connu, puis les mots existants qui le contiennent.
- **Entrée** (ou clic) remplace le texte tapé par `{{mot}}`, en absorbant les `}}` déjà posés par la fermeture automatique des accolades : jamais de `}}}}` ni de texte en double. L'écriture dans la note est immédiate, la création dans le dictionnaire part en arrière-plan.
- **Fermer soi-même les accolades** (`{{méta-humain}}`, ou taper `}` par-dessus celles ajoutées automatiquement) crée aussi l'occurrence si elle n'existe pas (comparaison insensible à la casse et à la forme Unicode).
- Choisir un mot existant dans la liste (flèches + Entrée, ou clic) relie sans rien créer.

## Aperçu de la définition

Le curseur posé ~1,5 s sur un mot-clé (ou le survol souris sur PC) ouvre la définition sous le mot (`lib/editor/occurrencePreview.ts`, réglages dans Paramètres › Éditeur).

## Suggestion de lien sous le mot

Quand la bulle d'aperçu s'ouvre sur un mot (nom ou mot-clé d'une occurrence) écrit en **texte brut** — pas déjà dans \`{{…}}\`, \`[[…]]\`, un lien, un tag ou du code — elle propose en plus :

- **🔗 Lier** : remplace ce mot par \`{{Nom}}\` (la casse est gardée si c'est le nom lui-même, sinon le nom de l'occurrence est utilisé, comme « Lier » de #330) ;
- **Tout lier (N)** : lie toutes les mentions non liées de cette occurrence dans la note ouverte (hors code, frontmatter et liens) ;
- **Ignorer** : ne plus proposer ce lien pour cette occurrence dans cette note (mémorisé sur l'appareil, \`lib/occurrences/linkSuggestIgnore.ts\`).

Choix d'ergonomie : une seule bulle, celle de l'aperçu, au même rythme (curseur immobile ~1,5 s, ou survol souris sur PC) — rien ne surgit pendant la frappe. La note n'est modifiée que sur clic (annulable avec Ctrl+Z). Fonctionne aussi dans la WebView Android (boutons tactiles).

## Mentions non liées

Fiche d'une occurrence › « Mentions dans les notes » (Lier, Lier ces N, Tout lier) et section « 🔗 Mentions » pour la note ouverte (`lib/mentions/`, index des mots par empreintes).
