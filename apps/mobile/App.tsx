import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';
import type { Theme } from './theme';

import { AppShell, type NotesActions } from './components/AppShell';
import { CalendarScreen } from './components/screens/CalendarScreen';
import { AiScreen } from './components/screens/AiScreen';
import { GuideScreen } from './components/screens/GuideScreen';
import { GraphView } from './components/editors/GraphView';
import { TimelineScreen } from './components/timeline/TimelineScreen';
import { MapsScreen } from './components/maps/MapsScreen';
import { OccurrencesScreen } from './components/occurrences/OccurrencesScreen';
import { SupertagsScreen } from './components/supertags/SupertagsScreen';
import { FeatureBoundary } from './components/FeatureBoundary';
import { usePreferences , PreferencesProvider } from './preferences/PreferencesContext';
import { NotesScreen } from './components/screens/NotesScreen';
import { TablesScreen } from './components/screens/TablesScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { TasksScreen } from './components/screens/TasksScreen';
import { toIsoDate } from './lib/calendar/calendarDates';
import { SafeModeBanner } from './components/SafeModeBanner';
import { ToastHost } from './components/ToastHost';
import { UpdateGate } from './components/UpdateGate';
import { UpdatePrompt } from './components/UpdatePrompt';
import { WhatsNewBanner } from './components/WhatsNewBanner';
import { VaultLinkIndexLoader } from './components/vault/VaultLinkIndexLoader';
import { VaultTreeLoader } from './components/vault/VaultTreeLoader';
import { SafeModeProvider } from './lib/startup/SafeModeContext';
import { AuthProvider } from './lib/sync/AuthContext';
import { SyncStatusProvider } from './lib/sync/SyncStatusContext';
import { VaultsProvider } from './lib/sync/VaultsContext';
import { SECTIONS } from './navigation';
import { BACK_PRIORITY, shouldExitOnBack } from './lib/ui/backStack';
import { useBackHandler } from './lib/ui/useBackHandler';
import { notify } from './lib/notify/notify';

// ✒️ 123ECRITURE — App.tsx — la racine de l'application
//////////////////////////////////////////////////////////////////////////////
//
// Racine mobile : assemble les providers (coffres, auth, préférences,
// statut de synchro), la coquille AppShell et le routage entre écrans
// (Notes, Graph, Tables, Tâches, Calendrier, Paramètres).
//
// Invariants du fichier :
//   • VaultsProvider PUIS PreferencesProvider : la personnalisation est
//     PAR COFFRE — le résolveur de thème (PreferencesContext) lit le
//     coffre ACTIF pour charger `.123ecriture/appearance.json`. VaultsContext
//     ne consomme aucune préférence : l'inversion est sûre, pas l'inverse.
//   • SyncStatusProvider vient APRÈS Auth/Préférences : la sync a besoin
//     d'une session ET d'un coffre actif.
//   • Le mécanisme "ouvrir cet élément" (pending*) bascule sur le bon
//     onglet ET note QUOI ouvrir ; l'écran cible consomme la valeur dans
//     un effet puis prévient (callback onOpened*) pour remettre à null —
//     sinon rouvrir le même onglet redéclencherait l'ouverture à chaque
//     fois. Trois champs PARALLÈLES (note/tâche/évènement) ; les créations
//     "Nouvelle tâche"/"Nouvel évènement" passent par des COMPTEURS/tokens,
//     pour re-déclencher l'effet même quand on est déjà sur l'écran cible.
//   • VaultTreeLoader (monté sous SyncStatusProvider) charge l'arborescence
//     du coffre UNE fois pour toute l'app : NotesScreen est démonté à
//     chaque changement de section, l'arbre, lui, reste en mémoire.
//   • notesActionsRef est une REF (pas un state) : elle ne doit pas
//     déclencher de re-render de Root, seule CommandPalette la lit.
//   • RootErrorBoundary entoure tout : en release, une exception React ne
//     démonte plus l'app entière sans message.
//
// SOMMAIRE :
//   1. RootErrorBoundary — la barrière d'erreur de rendu
//   2. Root — le routage des écrans et le mécanisme pending*
//   3. App — l'assemblage des providers
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. RootErrorBoundary — la barrière d'erreur de rendu //////////////////////////////

// Barrière d'erreur de rendu : en release, une exception React démontait
// l'app entière sans message. Affiche le stack à l'écran.
class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('[diag] erreur de rendu :', error);
  }
  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, padding: 24, justifyContent: 'center', backgroundColor: '#fff' }}>
          <Text style={{ color: '#dc2626', fontWeight: '700', marginBottom: 12 }}>
            Erreur de rendu (diagnostic)
          </Text>
          <Text style={{ color: '#111', fontSize: 12 }} selectable>
            {String(this.state.error.stack || this.state.error).slice(0, 2000)}
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

//////// 2. Root — le routage des écrans et le mécanisme pending* /////////////////////////

// Repli d'une section secondaire en échec (FeatureBoundary) : le reste de
// l'appli (Notes, synchro…) continue de fonctionner.
function SectionError({ theme, name }: { theme: Theme; name: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text style={{ color: theme.text, textAlign: 'center' }}>{'⚠️ « ' + name + ' » a rencontré une erreur et a été mise en pause. Le reste de l’appli fonctionne : change de section puis reviens pour réessayer.'}</Text>
    </View>
  );
}

function Root() {
  const { theme } = usePreferences();
  const [activeId, setActiveId] = useState(SECTIONS[0].id);

  // Bouton/geste retour Android (lib/ui/backStack.ts) — sections : retour à
  // la section précédente (paramètres, tâches… → Notes par défaut) ; à la
  // racine, « appuyez encore pour quitter ». Les étapes plus fines
  // (menus, fichier précédent, explorateur) vivent dans NotesScreen.
  const rootSectionId = SECTIONS[0].id;
  const sectionHistory = useRef<string[]>([]);
  const previousSection = useRef(activeId);
  const goingBack = useRef(false);
  useEffect(() => {
    if (previousSection.current !== activeId && !goingBack.current) {
      sectionHistory.current = [...sectionHistory.current.filter((id) => id !== previousSection.current), previousSection.current].slice(-10);
    }
    goingBack.current = false;
    previousSection.current = activeId;
  }, [activeId]);
  useBackHandler(
    BACK_PRIORITY.SECTION,
    () => {
      const history = sectionHistory.current.filter((id) => id !== activeId);
      const target = history.pop() ?? rootSectionId;
      sectionHistory.current = history;
      goingBack.current = true;
      setActiveId(target);
      return true;
    },
    activeId !== rootSectionId,
  );
  const lastRootBack = useRef<number | null>(null);
  useBackHandler(BACK_PRIORITY.ROOT, () => {
    const now = Date.now();
    if (shouldExitOnBack(now, lastRootBack.current)) return false;
    lastRootBack.current = now;
    notify({ type: 'info', message: 'Appuyez encore sur retour pour quitter', duration: 2000, key: 'back-exit' });
    return true;
  });

  // Mécanisme partagé "ouvrir cet élément" depuis un autre écran (recherche
  // globale, palette de commandes, "Ouvrir la note du jour" du Calendrier —
  // une carte-note de Canvas, elle, s'ouvre directement DANS NotesScreen
  // puisque Canvas y est maintenant embarqué en tant que type de fichier,
  // plus besoin de ce mécanisme pour ce cas) : on bascule sur le bon onglet
  // ET on note QUOI ouvrir ; l'écran cible le consomme dans un effet dès que
  // ça change, puis prévient qu'il l'a fait pour qu'on le remette à null —
  // sinon rouvrir le même onglet sans repasser par ailleurs redéclencherait
  // l'ouverture à chaque fois. Trois champs PARALLÈLES (note/tâche/
  // évènement) plutôt qu'un `pendingOpen` discriminé unique : garde le
  // mécanisme historique `pendingOpenRelPath` intact (aucune régression sur
  // "Ouvrir la note du jour", déjà en prod) tout en l'étendant proprement
  // aux deux nouvelles cibles.
  const [pendingOpenRelPath, setPendingOpenRelPath] = useState<string | null>(null);
  // Frise ouverte depuis l'onglet Supertags (bouton ⏳) : filtrée sur ce supertag.
  const [timelineFocus, setTimelineFocus] = useState<string | null>(null);
  const requestOpenNote = useCallback((relPath: string) => {
    setPendingOpenRelPath(relPath);
    setActiveId('notes');
  }, []);
  const clearPendingOpenNote = useCallback(() => setPendingOpenRelPath(null), []);
  // [[Lien]] à ouvrir depuis un autre écran (nom de pièce d'un plan de la
  // Cartographie) : NotesScreen le résout et crée la note si besoin, avec le
  // même mécanisme qu'un clic de lien dans l'éditeur (handleOpenWikilink).
  const [pendingOpenWikilink, setPendingOpenWikilink] = useState<string | null>(null);
  const requestOpenWikilink = useCallback((target: string) => {
    setPendingOpenWikilink(target);
    setActiveId('notes');
  }, []);
  const clearPendingOpenWikilink = useCallback(() => setPendingOpenWikilink(null), []);

  // Dossier à révéler dans l'explorateur (clic sur un chemin de la démarche
  // de l’Assistant) : même mécanique que pendingOpenRelPath, pour les dossiers.
  const [pendingOpenFolderRelPath, setPendingOpenFolderRelPath] = useState<string | null>(null);
  const requestOpenFolder = useCallback((relPath: string) => {
    setPendingOpenFolderRelPath(relPath);
    setActiveId('notes');
  }, []);
  const clearPendingOpenFolder = useCallback(() => setPendingOpenFolderRelPath(null), []);

  const [pendingOpenTask, setPendingOpenTask] = useState<{ taskListId: string; taskId: string } | null>(null);
  const requestOpenTask = useCallback((taskListId: string, taskId: string) => {
    setPendingOpenTask({ taskListId, taskId });
    setActiveId('tasks');
  }, []);
  const clearPendingOpenTask = useCallback(() => setPendingOpenTask(null), []);

  const [pendingOpenCalendarDate, setPendingOpenCalendarDate] = useState<string | null>(null);
  const requestOpenCalendarDate = useCallback((date: string) => {
    setPendingOpenCalendarDate(date);
    setActiveId('calendar');
  }, []);
  const clearPendingOpenCalendarDate = useCallback(() => setPendingOpenCalendarDate(null), []);

  // « Nouvelle tâche » (palette de commandes) : bascule sur l'écran Tâches
  // et lui signale de focusser son champ de création. Un COMPTEUR plutôt
  // qu'un booléen : redemander la création alors qu'on est déjà sur
  // Tâches doit re-déclencher l'effet de focus côté TasksScreen, ce
  // qu'un booléen déjà à true ne permettrait pas.
  const [pendingNewTaskToken, setPendingNewTaskToken] = useState(0);
  const requestNewTask = useCallback(() => {
    setPendingNewTaskToken((token) => token + 1);
    setActiveId('tasks');
  }, []);
  const clearPendingNewTask = useCallback(() => setPendingNewTaskToken(0), []);

  // « Nouvel évènement » (palette) : même mécanique côté Calendrier, la
  // date fournie est aujourd'hui (le panneau du jour s'ouvre directement
  // sur son formulaire d'ajout).
  const [pendingNewEventDate, setPendingNewEventDate] = useState<string | null>(null);
  const requestNewEvent = useCallback(() => {
    setPendingNewEventDate(toIsoDate(new Date()));
    setActiveId('calendar');
  }, []);
  const clearPendingNewEvent = useCallback(() => setPendingNewEventDate(null), []);

  // "Nouvelle note"/"Nouveau dossier" pour CommandPalette.tsx (montée dans
  // AppShell.tsx, HORS de NotesScreen) — voir NotesScreen.tsx,
  // `onRegisterActions`. Une ref (pas un state) : sa valeur ne doit pas
  // déclencher de re-render de Root, seule CommandPalette la lit, au moment
  // où elle s'ouvre/se filtre.
  const notesActionsRef = useRef<NotesActions | null>(null);
  const registerNotesActions = useCallback((actions: NotesActions) => {
    notesActionsRef.current = actions;
  }, []);

  let content;
  if (activeId === 'notes') {
    content = (
      <NotesScreen
        pendingOpenRelPath={pendingOpenRelPath}
        onOpenedPendingNote={clearPendingOpenNote}
        pendingOpenWikilink={pendingOpenWikilink}
        onOpenedPendingWikilink={clearPendingOpenWikilink}
        pendingOpenFolderRelPath={pendingOpenFolderRelPath}
        onOpenedPendingFolder={clearPendingOpenFolder}
        onRequestOpenTask={requestOpenTask}
        onRequestOpenCalendarDate={requestOpenCalendarDate}
        onRequestOpenGraph={() => setActiveId('graph')}
        onRequestOpenTimeline={(supertagId) => {
          setTimelineFocus(supertagId ?? null);
          setActiveId('timeline');
        }}
        onRegisterActions={registerNotesActions}
      />
    );
  } else if (activeId === 'graph') {
    content = (
      <GraphView
        theme={theme}
        onOpenNote={(relPath) => {
          setActiveId('notes');
          setPendingOpenRelPath(relPath);
        }}
      />
    );
  } else if (activeId === 'timeline') {
    content = (
      <TimelineScreen
        theme={theme}
        focusTagId={timelineFocus}
        onOpenNote={(relPath) => {
          setActiveId('notes');
          setPendingOpenRelPath(relPath);
        }}
      />
    );
  } else if (activeId === 'maps') {
    content = (
      <FeatureBoundary name="Cartographie" fallback={<SectionError theme={theme} name="Cartographie" />}>
        <MapsScreen theme={theme} onOpenNote={requestOpenNote} onOpenWikilink={requestOpenWikilink} />
      </FeatureBoundary>
    );
  } else if (activeId === 'occurrences') {
    content = (
      <FeatureBoundary name="Occurrences" fallback={<SectionError theme={theme} name="Occurrences" />}>
        <OccurrencesScreen theme={theme} onOpenNote={requestOpenNote} />
      </FeatureBoundary>
    );
  } else if (activeId === 'supertags') {
    content = (
      <FeatureBoundary name="Supertags" fallback={<SectionError theme={theme} name="Supertags" />}>
        <SupertagsScreen
          theme={theme}
          onOpenNote={requestOpenNote}
          onOpenTimeline={(supertagId) => {
            setTimelineFocus(supertagId ?? null);
            setActiveId('timeline');
          }}
        />
      </FeatureBoundary>
    );
  } else if (activeId === 'tables') {
    content = (
      <TablesScreen
        theme={theme}
        onOpenNote={(relPath) => {
          setActiveId('notes');
          setPendingOpenRelPath(relPath);
        }}
      />
    );
  } else if (activeId === 'tasks') {
    content = (
      <TasksScreen
        pendingOpenTask={pendingOpenTask}
        onOpenedPendingTask={clearPendingOpenTask}
        pendingNewTaskToken={pendingNewTaskToken}
        onConsumedPendingNewTask={clearPendingNewTask}
      />
    );
  } else if (activeId === 'calendar') {
    content = (
      <CalendarScreen
        onRequestOpenNote={requestOpenNote}
        onRequestOpenTask={requestOpenTask}
        pendingOpenDate={pendingOpenCalendarDate}
        onOpenedPendingDate={clearPendingOpenCalendarDate}
        pendingNewEventDate={pendingNewEventDate}
        onOpenedPendingNewEvent={clearPendingNewEvent}
      />
    );
  } else if (activeId === 'assistant') {
    content = <AiScreen onRequestOpenNote={requestOpenNote} onRequestOpenFolder={requestOpenFolder} onOpenSettings={() => setActiveId('settings')} />;
  } else if (activeId === 'guide') {
    content = <GuideScreen theme={theme} />;
  } else if (activeId === 'settings') {
    content = <SettingsScreen />;
  }

  return (
    <View style={{ flex: 1 }}>
      <SafeModeBanner theme={theme} onOpenSettings={() => setActiveId('settings')} />
      <AppShell
        sections={SECTIONS}
        activeId={activeId}
        onSelect={setActiveId}
        notesActionsRef={notesActionsRef}
        onRequestOpenNote={requestOpenNote}
        onRequestOpenTask={requestOpenTask}
        onRequestOpenCalendarDate={requestOpenCalendarDate}
        onRequestNewTask={requestNewTask}
        onRequestNewEvent={requestNewEvent}
      >
        {content}
      </AppShell>
      {/* Bulles de notification, par-dessus toute l'app (lib/notify). */}
      <ToastHost />
      <UpdatePrompt />
      <WhatsNewBanner />
      <StatusBar style="auto" />
    </View>
  );
}

//////// 3. App — l'assemblage des providers ///////////////////////////////////////////////

export default function App() {
  return (
    // VaultsProvider PUIS PreferencesProvider : la personnalisation est
    // PAR COFFRE (« la personnalisation de l'interface sur un Coffre A
    // ne sera pas impactée sur un Coffre B ») — le résolveur de thème
    // (PreferencesContext) lit le coffre ACTIF pour charger
    // `.123ecriture/appearance.json` du coffre. VaultsContext ne consomme
    // aucune préférence (vérifié) — l'inversion est sûre.
    <UpdateGate>
    <SafeModeProvider>
    <VaultsProvider>
      <AuthProvider>
        <PreferencesProvider>
          {/* Après Auth/Préférences : la sync a besoin d'une session ET
              d'un coffre actif pour savoir s'il y a quoi que ce soit à
              synchroniser (voir SyncStatusContext.tsx). */}
          <SyncStatusProvider>
            {/* Arborescence du coffre : chargée une fois et tenue à jour au
                niveau de l'app, quel que soit l'écran affiché (voir
                VaultTreeLoader.tsx). */}
            <VaultTreeLoader />
            {/* Index des liens internes (lib/linkIndex) : construit et tenu
                à jour en arrière-plan, sans dépendre du graphe. */}
            <VaultLinkIndexLoader />
            <RootErrorBoundary>
              <Root />
            </RootErrorBoundary>
          </SyncStatusProvider>
        </PreferencesProvider>
      </AuthProvider>
    </VaultsProvider>
    </SafeModeProvider>
    </UpdateGate>
  );
}
