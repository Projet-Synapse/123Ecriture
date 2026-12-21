import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  buildMonthGrid,
  compareTimes,
  dayLabel,
  monthLabel,
  normalizeTimeInput,
  shiftIsoDate,
  WEEKDAY_LABELS,
} from '../../lib/calendar/calendarDates';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { useVaults } from '../../lib/sync/VaultsContext';
import { usePreferences } from '../../preferences/PreferencesContext';
import { ConfirmDialog } from '../dialogs/ConfirmDialog';
import { errorMessage } from '../../lib/errorMessage';

// ✒️ 123ECRITURE — components/screens/CalendarScreen.tsx — l'écran Calendrier : grille mensuelle + panneau du jour
//////////////////////////////////////////////////////////////////////////////
//
// Réunit dans une même grille mensuelle les notes journalières (façon
// Obsidian, chemin `Journal/AAAA-MM-JJ.mdx`, voir vault:ensure-daily-note
// dans apps/desktop/electron/vault.js) et les évènements horodatés
// (stockage dédié calendar.json via window.calendar — voir
// apps/desktop/electron/calendar.js). Une cellule affiche sa note
// existante (📓), sa première tâche à échéance et ses deux premiers
// évènements ; le panneau du jour (Modal) liste tâches et évènements,
// édite un évènement en place (✎ : titre, heure, jour, toute-la-journée,
// notes, via calendar:update-event) et en ajoute de nouveaux.
//
// Invariants du fichier :
//   • Desktop, web et Android (window.vault / window.calendar, pont natif
//     nativeCalendarAdapter.ts sur Android) — les écrans
//     de repli couvrent l'absence de pont et l'absence de coffre actif.
//   • Les heures saisies sont normalisées (normalizeTimeInput) ou refusées
//     avec message — jamais de valeur libre entrée dans calendar.json.
//   • « Aujourd'hui » est un state rafraîchi chaque minute : la grille ne
//     fige jamais le jour courant.
//   • Les demandes venues d'un autre écran (pendingOpenDate,
//     pendingNewEventDate) naviguent vers le bon mois puis ouvrent le
//     panneau, et se consomment via callback au parent.
//
// SOMMAIRE :
//   1. Props et état du composant
//   2. Chargement, dérivés et navigation
//   3. Évènements : ajout, édition, suppression
//   4. Rendu (grille, panneau du jour) et styles
//
//////////////////////////////////////////////////////////////////////////////

//////// 1. Props et état du composant /////////////////////////////////////

// Écran Calendrier — desktop uniquement pour l'instant (window.vault/
// window.calendar, comme Notes/Tâches). Les évènements sont éditables en
// place dans le panneau du jour (✎) via calendar:update-event.
type Props = {
  onRequestOpenNote: (relPath: string) => void;
  // Ouvrir une TÂCHE depuis le panneau du jour (échéances) — même
  // mécanique que requestOpenTask dans App.tsx.
  onRequestOpenTask?: (taskListId: string, taskId: string) => void;
  // Révélation d'un jour demandée par un AUTRE écran (recherche globale,
  // palette de commandes — voir App.tsx, `requestOpenCalendarDate`, résultat
  // "évènement") : navigue vers le bon mois puis ouvre le panneau du jour.
  // Même mécanique que `pendingOpenRelPath` pour les notes.
  pendingOpenDate?: string | null;
  onOpenedPendingDate?: () => void;
  // « Nouvel évènement » demandé depuis la palette (App.tsx) : même
  // mécanique — navigue vers le mois de la date fournie (aujourd'hui)
  // et ouvre son panneau, dont le formulaire d'ajout auto-focus le
  // champ titre pour saisie immédiate.
  pendingNewEventDate?: string | null;
  onOpenedPendingNewEvent?: () => void;
};

export function CalendarScreen({
  onRequestOpenNote,
  onRequestOpenTask,
  pendingOpenDate,
  onOpenedPendingDate,
  pendingNewEventDate,
  onOpenedPendingNewEvent,
}: Props) {
  const { theme } = usePreferences();
  const vault = typeof window !== 'undefined' ? window.vault : undefined;
  const calendarBridge = typeof window !== 'undefined' ? window.calendar : undefined;
  const { activeVaultPath: vaultPath } = useVaults();

  // "Aujourd'hui" en state, rafraîchi toutes les minutes : un simple
  // useMemo([ mounting ]) figeait le jour courant au lancement — une app
  // laissée ouverte passait minuit sans jamais encadrer le nouveau jour
  // ni recaler le bouton "Aujourd'hui".
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [tree, setTree] = useState<VaultTreeNode[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventTime, setNewEventTime] = useState('');
  const [newEventAllDay, setNewEventAllDay] = useState(false);
  const [newEventNotes, setNewEventNotes] = useState('');
  const [dayActionError, setDayActionError] = useState<string | null>(null);
  // Édition d'un évènement existant (✎ dans le panneau du jour) — un seul
  // évènement édité à la fois, même idée que `renamingRelPath` de
  // NotesScreen.tsx : les champs portent l'état brouillon, la mutation
  // bridge ne part qu'au "Enregistrer".
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editDate, setEditDate] = useState('');
  // `allDay` est éditable AUSSI en édition : basculer un évènement
  // horodaté en "toute la journée" (et inversement) fait partie du patch.
  const [editAllDay, setEditAllDay] = useState(false);
  const [editNotes, setEditNotes] = useState('');
  // Suppression d'un évènement — confirmée (ConfirmDialog) : un ✕ mal visé
  // ne doit pas faire disparaître sans retour un évènement planifié, qui
  // peut porter heure/notes non re-tapables.
  const [eventToDelete, setEventToDelete] = useState<CalendarEvent | null>(null);

//////// 2. Chargement, dérivés et navigation //////////////////////////////

  const refresh = useCallback(async () => {
    if (!vault || !calendarBridge) return;
    const [freshTree, freshEvents] = await Promise.all([getSharedVaultTree(vaultPath), calendarBridge.listEvents()]);
    setTree(freshTree);
    setEvents(freshEvents);
  }, [vault, vaultPath, calendarBridge]);

  useEffect(() => {
    if (!vault || !vaultPath || !calendarBridge) return;
    void (async () => {
      try {
        await refresh();
      } catch (error) {
        console.error('[calendar] échec du chargement initial :', error);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, vaultPath, calendarBridge]);

  const handleChooseFolder = async () => {
    if (!vault) return;
    try {
      await vault.chooseFolder();
    } catch (error) {
      console.error('[vault] échec du choix de dossier :', error);
    }
  };

  // Dates AAAA-MM-JJ pour lesquelles une note journalière existe déjà —
  // dérivé de l'arborescence déjà chargée (dossier "Journal"), pas d'appel
  // dédié : `child.name` d'une note EST déjà la date (walkTree retire déjà
  // l'extension .mdx).
  const journalDates = useMemo(() => {
    const journalFolder = tree.find((node) => node.type === 'folder' && node.name === 'Journal');
    if (!journalFolder || journalFolder.type !== 'folder') return new Set<string>();
    return new Set(
      journalFolder.children.filter((child) => child.type === 'note').map((child) => child.name),
    );
  }, [tree]);

  // Tâches à ÉCHÉANCE du coffre — lues directement dans
  // .123ecriture/tasks.json (liste plate avec dueDate AAAA-MM-JJ).
  const [dueTasks, setDueTasks] = useState<Task[]>([]);
  useEffect(() => {
    if (!vaultPath) return;
    let cancelled = false;
    const load = async () => {
      if (typeof window === 'undefined' || !window.vault?.readNote) return;
      try {
        const raw = await window.vault.readNote('.123ecriture/tasks.json');
        const all = JSON.parse(raw) as Task[];
        if (!cancelled) setDueTasks((Array.isArray(all) ? all : []).filter((t) => t.dueDate));
      } catch {
        if (!cancelled) setDueTasks([]);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [vaultPath, tree]);

  const dueTasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of dueTasks) {
      if (!t.dueDate) continue;
      const list = map.get(t.dueDate) ?? [];
      list.push(t);
      map.set(t.dueDate, list);
    }
    return map;
  }, [dueTasks]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return compareTimes(a.time, b.time);
      });
    }
    return map;
  }, [events]);

  const grid = useMemo(() => buildMonthGrid(viewYear, viewMonth, today), [viewYear, viewMonth, today]);

  const goToPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
  };

  const openDay = (dateIso: string) => {
    setSelectedDate(dateIso);
    setNewEventTitle('');
    setNewEventTime('');
    setNewEventAllDay(false);
    setNewEventNotes('');
    setDayActionError(null);
    setEditingEventId(null);
  };

  const closeDay = () => setSelectedDate(null);

  // Révèle le jour demandé par un AUTRE écran (voir Props ci-dessus) —
  // navigue d'abord vers le bon mois (le jour demandé peut être hors du mois
  // actuellement affiché), puis ouvre son panneau comme un clic normal sur
  // la cellule (`openDay`).
  useEffect(() => {
    if (!pendingOpenDate) return;
    const [year, month] = pendingOpenDate.split('-').map(Number);
    if (year && month) {
      // Réagit à une demande d'ouverture EXTERNE (prop `pendingOpenDate`,
      // voir App.tsx), pas un état dérivable pendant le rendu — même
      // exception que NotesScreen.tsx pour sa révélation de note active.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setViewYear(year);
      setViewMonth(month - 1);
    }
    openDay(pendingOpenDate);
    onOpenedPendingDate?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpenDate]);

  // « Nouvel évènement » depuis la palette — même mécanique que
  // `pendingOpenDate` ci-dessus : le panneau du jour s'ouvre directement
  // (son formulaire d'ajout en est le principal contenu), le champ titre
  // y est auto-focus.
  useEffect(() => {
    if (!pendingNewEventDate) return;
    const [year, month] = pendingNewEventDate.split('-').map(Number);
    if (year && month) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setViewYear(year);
      setViewMonth(month - 1);
    }
    openDay(pendingNewEventDate);
    onOpenedPendingNewEvent?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingNewEventDate]);

//////// 3. Évènements : ajout, édition, suppression ///////////////////////

  const handleOpenDailyNote = useCallback(async () => {
    if (!vault || !selectedDate) return;
    try {
      const entry = await vault.ensureDailyNote(selectedDate);
      onRequestOpenNote(entry.relPath);
      closeDay();
    } catch (error) {
      console.error('[calendar] échec d’ouverture de la note du jour :', error);
      setDayActionError(errorMessage(error));
    }
  }, [vault, selectedDate, onRequestOpenNote]);

  const handleAddEvent = useCallback(async () => {
    if (!calendarBridge || !selectedDate) return;
    const title = newEventTitle.trim();
    if (!title) return;
    // L'heure est un champ libre : normalisée avant d'entrer dans
    // calendar.json ("9:00" → "09:00", "9h05" → "09:05") — refusée avec
    // message si ça ne ressemble à aucune heure (voir normalizeTimeInput).
    let time: string | null = null;
    if (!newEventAllDay && newEventTime.trim()) {
      const normalized = normalizeTimeInput(newEventTime);
      if (!normalized) {
        setDayActionError('Heure invalide — format attendu HH:MM (ex. 09:30).');
        return;
      }
      time = normalized;
    }
    try {
      setEvents(
        await calendarBridge.addEvent({
          title,
          date: selectedDate,
          allDay: newEventAllDay,
          time,
          notes: newEventNotes.trim(),
        }),
      );
      setNewEventTitle('');
      setNewEventTime('');
      setNewEventAllDay(false);
      setNewEventNotes('');
      setDayActionError(null);
    } catch (error) {
      console.error('[calendar] échec de l’ajout de l’évènement :', error);
      setDayActionError(errorMessage(error));
    }
  }, [calendarBridge, selectedDate, newEventTitle, newEventTime, newEventAllDay, newEventNotes]);

  const startEditEvent = useCallback((event: CalendarEvent) => {
    setEditingEventId(event.id);
    setEditTitle(event.title);
    setEditTime(event.time ?? '');
    setEditDate(event.date);
    setEditAllDay(event.allDay);
    setEditNotes(event.notes ?? '');
    setDayActionError(null);
  }, []);

  const cancelEditEvent = useCallback(() => setEditingEventId(null), []);

  // Échap ferme le panneau du jour (web/desktop — cohérent avec
  // SearchDialog/CommandPalette) : priorité à l'édition en cours
  // (Échap = annuler l'édition, le panneau reste), et RIEN quand une
  // confirmation de suppression est affichée au-dessus (sa propre
  // fermeture n'est pas au clavier, on ne veut pas fermer les deux).
  // Déclaré APRÈS `cancelEditEvent` (le linter react-hooks refuse
  // d'utiliser une variable avant sa déclaration, même dans un effet).
  useEffect(() => {
    // Échap = desktop/web uniquement (window.addEventListener n'existe pas
    // sur Hermes natif — garde Platform.OS, cf. lib/nativeShims.ts).
    if (selectedDate === null || Platform.OS !== 'web') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (editingEventId) cancelEditEvent();
      else if (!eventToDelete) setSelectedDate(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedDate, editingEventId, eventToDelete, cancelEditEvent]);

  // "Enregistrer" de l'édition (✎) — titre/heure/date/allDay/notes d'un
  // coup via calendar:update-event. Titre vide : garde l'ancien plutôt que
  // de créer un évènement sans nom (le champ part prérempli, un effacement
  // accidentel ne doit pas détruire l'information). Basculer "toute la
  // journée" écrase l'heure (null), conformément au modèle (time = null si
  // allDay).
  const submitEditEvent = useCallback(
    async (event: CalendarEvent) => {
      if (!calendarBridge) return;
      let time: string | null = null;
      if (!editAllDay && editTime.trim()) {
        const normalized = normalizeTimeInput(editTime);
        if (!normalized) {
          setDayActionError('Heure invalide — format attendu HH:MM (ex. 09:30).');
          return;
        }
        time = normalized;
      }
      try {
        setEvents(
          await calendarBridge.updateEvent(event.id, {
            title: editTitle.trim() || event.title,
            date: editDate,
            allDay: editAllDay,
            time: editAllDay ? null : time,
            notes: editNotes,
          }),
        );
        setEditingEventId(null);
        setDayActionError(null);
      } catch (error) {
        console.error('[calendar] échec de l’édition de l’évènement :', error);
        setDayActionError(errorMessage(error));
      }
    },
    [calendarBridge, editTitle, editTime, editDate, editAllDay, editNotes],
  );

  const handleRemoveEvent = useCallback(
    async (id: string) => {
      if (!calendarBridge) return;
      try {
        setEvents(await calendarBridge.removeEvent(id));
        if (editingEventId === id) setEditingEventId(null);
      } catch (error) {
        // Affiché dans le panneau du jour (dayActionError) : un échec de
        // suppression n'est jamais silencieux.
        console.error('[calendar] échec de la suppression de l’évènement :', error);
        setDayActionError(errorMessage(error));
      }
    },
    [calendarBridge, editingEventId],
  );

//////// 4. Rendu (grille, panneau du jour) et styles //////////////////////

  if (!vault || !calendarBridge) {
    return (
      <View style={styles.centered}>
        <Text style={[styles.title, { color: theme.text }]}>📅 Calendrier</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Aucun coffre disponible pour l’instant sur cet appareil.
        </Text>
      </View>
    );
  }

  if (!vaultPath) {
    return (
      <View style={styles.centered}>
        <Text style={[styles.title, { color: theme.text }]}>📅 Calendrier</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Choisis un dossier local pour en faire ton vault.
        </Text>
        <Pressable
          onPress={() => void handleChooseFolder()}
          style={[styles.button, { backgroundColor: theme.accent }]}
        >
          <Text style={styles.buttonText}>Choisir un dossier</Text>
        </Pressable>
      </View>
    );
  }

  const selectedDayEvents = selectedDate ? (eventsByDate.get(selectedDate) ?? []) : [];
  const selectedDayTasks = selectedDate ? (dueTasksByDate.get(selectedDate) ?? []) : [];
  // Titre localisé du panneau du jour — calculé ici (et non en JSX) parce
  // que `selectedDate` n'y est pas narrow-able malgré le `visible` du Modal.
  const selectedDayLabel = selectedDate ? dayLabel(selectedDate) : '';

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={goToPrevMonth} style={styles.navButton}>
          <Text style={[styles.navButtonText, { color: theme.text }]}>‹</Text>
        </Pressable>
        <Text style={[styles.monthLabel, { color: theme.text }]}>{monthLabel(viewYear, viewMonth)}</Text>
        <Pressable onPress={goToNextMonth} style={styles.navButton}>
          <Text style={[styles.navButtonText, { color: theme.text }]}>›</Text>
        </Pressable>
        <Pressable
          onPress={goToToday}
          style={[styles.todayButton, { borderColor: theme.border }]}
        >
          <Text style={{ color: theme.textMuted }}>Aujourd’hui</Text>
        </Pressable>
      </View>

      <View style={styles.weekdaysRow}>
        {WEEKDAY_LABELS.map((label) => (
          <Text key={label} style={[styles.weekdayLabel, { color: theme.textMuted }]}>
            {label}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {grid.map((day) => {
          const dayEvents = eventsByDate.get(day.dateIso) ?? [];
          const hasNote = journalDates.has(day.dateIso);
          return (
            <Pressable
              key={day.dateIso}
              onPress={() => openDay(day.dateIso)}
              accessibilityLabel={`${dayLabel(day.dateIso)}${
                dayEvents.length > 0
                  ? `, ${dayEvents.length} évènement${dayEvents.length > 1 ? 's' : ''}`
                  : ''
              }${hasNote ? ', note journalière existante' : ''}`}
              style={[
                styles.dayCell,
                { borderColor: theme.border },
                day.isToday && { borderColor: theme.accent, borderWidth: 2 },
              ]}
            >
              <View style={styles.dayCellHeader}>
                <Text style={[styles.dayNumber, { color: day.inCurrentMonth ? theme.text : theme.textMuted }]}>
                  {day.day}
                </Text>
                {hasNote && <Text style={styles.dayNoteDot}>📓</Text>}
              </View>
              {(dueTasksByDate.get(day.dateIso) ?? []).slice(0, 1).map((t) => (
                <Text
                  key={t.id}
                  numberOfLines={1}
                  style={[styles.eventChip, { backgroundColor: `${theme.danger}22`, color: theme.text }]}
                >
                  ☑ {t.text}
                </Text>
              ))}
              {dayEvents.slice(0, 2).map((ev) => (
                <Text
                  key={ev.id}
                  numberOfLines={1}
                  style={[styles.eventChip, { backgroundColor: `${theme.accent}22`, color: theme.text }]}
                >
                  {ev.allDay ? '' : ev.time ? `${ev.time} ` : ''}
                  {ev.title}
                </Text>
              ))}
              {dayEvents.length + (dueTasksByDate.get(day.dateIso)?.length ?? 0) > 2 && (
                <Text style={[styles.moreEvents, { color: theme.textMuted }]}>
                  +{dayEvents.length + (dueTasksByDate.get(day.dateIso)?.length ?? 0) - 2}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>

      <Modal visible={selectedDate !== null} transparent animationType="fade" onRequestClose={closeDay}>
        <Pressable style={styles.backdrop} onPress={closeDay}>
          <Pressable
            style={[styles.dayPanel, { backgroundColor: theme.surface }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[styles.dayPanelTitle, { color: theme.text }]}>{selectedDayLabel}</Text>

            <Pressable
              onPress={() => void handleOpenDailyNote()}
              style={[styles.button, { backgroundColor: theme.accent }]}
            >
              <Text style={styles.buttonText}>📓 Ouvrir la note du jour</Text>
            </Pressable>

            {dayActionError && <Text style={[styles.error, { color: theme.danger }]}>⚠️ {dayActionError}</Text>}

            <ScrollView style={styles.dayEventsList}>
              {selectedDayTasks.length > 0 && (
                <>
                  <Text style={[styles.dayPanelTitle, { color: theme.textMuted, fontSize: 12, marginBottom: 4 }]}>
                    Tâches à échéance
                  </Text>
                  {selectedDayTasks.map((t) => (
                    <Pressable
                      key={t.id}
                      onPress={() => onRequestOpenTask?.(t.listId, t.id)}
                      accessibilityRole="button"
                      style={[styles.dayEventEdit, { borderColor: theme.danger, flexDirection: 'row', alignItems: 'center', gap: 8 }]}
                    >
                      <Text style={{ color: theme.text, flex: 1, fontSize: 13 }} numberOfLines={1}>
                        ☑ {t.text}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 11 }}>Ouvrir ›</Text>
                    </Pressable>
                  ))}
                </>
              )}
              {selectedDayEvents.map((ev) =>
                editingEventId === ev.id ? (
                  <View key={ev.id} style={[styles.dayEventEdit, { borderColor: theme.accent }]}>
                    <TextInput
                      autoFocus
                      value={editTitle}
                      onChangeText={setEditTitle}
                      placeholder="Titre…"
                      placeholderTextColor={theme.textMuted}
                      style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                    />
                    <View style={styles.formRow}>
                      {!editAllDay && (
                        <TextInput
                          value={editTime}
                          onChangeText={setEditTime}
                          placeholder="HH:MM"
                          placeholderTextColor={theme.textMuted}
                          style={[styles.input, styles.timeInput, { color: theme.text, borderColor: theme.border }]}
                        />
                      )}
                      <Pressable
                        onPress={() => setEditAllDay((prev) => !prev)}
                        style={[
                          styles.allDayToggle,
                          { borderColor: theme.border },
                          editAllDay && { backgroundColor: theme.accent, borderColor: theme.accent },
                        ]}
                      >
                        <Text style={{ color: editAllDay ? '#fff' : theme.textMuted }}>Toute la journée</Text>
                      </Pressable>
                    </View>
                    <View style={styles.editDateRow}>
                      <Text style={[styles.editDateLabel, { color: theme.textMuted }]}>Jour</Text>
                      <Pressable onPress={() => setEditDate((d) => shiftIsoDate(d, -1))} style={styles.navButton}>
                        <Text style={{ color: theme.text }}>◀</Text>
                      </Pressable>
                      <Text style={{ color: theme.text }}>{editDate}</Text>
                      <Pressable onPress={() => setEditDate((d) => shiftIsoDate(d, 1))} style={styles.navButton}>
                        <Text style={{ color: theme.text }}>▶</Text>
                      </Pressable>
                    </View>
                    <TextInput
                      value={editNotes}
                      onChangeText={setEditNotes}
                      placeholder="Notes (optionnel)…"
                      placeholderTextColor={theme.textMuted}
                      multiline
                      style={[styles.input, styles.notesInput, { color: theme.text, borderColor: theme.border }]}
                    />
                    <View style={styles.editActionsRow}>
                      <Pressable onPress={cancelEditEvent} style={styles.editCancelButton}>
                        <Text style={{ color: theme.textMuted }}>Annuler</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void submitEditEvent(ev)}
                        style={[styles.button, styles.editSaveButton, { backgroundColor: theme.accent }]}
                      >
                        <Text style={styles.buttonText}>Enregistrer</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View key={ev.id} style={[styles.dayEventRow, { borderColor: theme.border }]}>
                    <View style={styles.dayEventMain}>
                      <Text style={[styles.dayEventText, { color: theme.text }]}>
                        {ev.allDay ? 'Toute la journée' : ev.time || '—'} · {ev.title}
                      </Text>
                      {Boolean(ev.notes) && (
                        <Text style={[styles.dayEventNotes, { color: theme.textMuted }]} numberOfLines={2}>
                          {ev.notes}
                        </Text>
                      )}
                    </View>
                    <Pressable
                      onPress={() => startEditEvent(ev)}
                      style={styles.removeButton}
                      accessibilityLabel={`Modifier ${ev.title}`}
                    >
                      <Text style={{ color: theme.textMuted }}>✎</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setEventToDelete(ev)}
                      style={styles.removeButton}
                      accessibilityLabel={`Supprimer ${ev.title}`}
                    >
                      <Text style={{ color: theme.textMuted }}>✕</Text>
                    </Pressable>
                  </View>
                ),
              )}
              {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 && (
                <Text style={[styles.muted, { color: theme.textMuted }]}>Aucun évènement ce jour-là.</Text>
              )}
            </ScrollView>

            <Text style={[styles.formLabel, { color: theme.textMuted }]}>Ajouter un évènement</Text>
            <TextInput
              autoFocus
              value={newEventTitle}
              onChangeText={setNewEventTitle}
              placeholder="Titre…"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, { color: theme.text, borderColor: theme.border }]}
            />
            <View style={styles.formRow}>
              {!newEventAllDay && (
                <TextInput
                  value={newEventTime}
                  onChangeText={setNewEventTime}
                  placeholder="HH:MM"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, styles.timeInput, { color: theme.text, borderColor: theme.border }]}
                />
              )}
              <Pressable
                onPress={() => setNewEventAllDay((prev) => !prev)}
                style={[
                  styles.allDayToggle,
                  { borderColor: theme.border },
                  newEventAllDay && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                <Text style={{ color: newEventAllDay ? '#fff' : theme.textMuted }}>Toute la journée</Text>
              </Pressable>
            </View>
            <TextInput
              value={newEventNotes}
              onChangeText={setNewEventNotes}
              placeholder="Notes (optionnel)…"
              placeholderTextColor={theme.textMuted}
              multiline
              style={[styles.input, styles.notesInput, { color: theme.text, borderColor: theme.border }]}
            />
            <Pressable
              onPress={() => void handleAddEvent()}
              style={[styles.button, { backgroundColor: theme.accent }]}
            >
              <Text style={styles.buttonText}>Ajouter</Text>
            </Pressable>

            <Pressable onPress={closeDay} style={styles.cancelButton}>
              <Text style={{ color: theme.textMuted }}>Fermer</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Confirmation de suppression — rendue APRÈS le Modal du jour pour se
          superposer à lui (dernier Modal monté = au-dessus) ; `onSettled`
          referme dans tous les cas, l'échec éventuel restant visible via
          dayActionError dans le panneau du jour derrière. */}
      {eventToDelete && (
        <ConfirmDialog
          theme={theme}
          title={`Supprimer « ${eventToDelete.title} » ?`}
          message={`L'évènement du ${dayLabel(eventToDelete.date)}${
            eventToDelete.time ? ` (${eventToDelete.time})` : ''
          } sera supprimé définitivement.`}
          onConfirm={() => handleRemoveEvent(eventToDelete.id)}
          onCancel={() => setEventToDelete(null)}
          onSettled={() => setEventToDelete(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
    gap: 12,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  muted: {
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 360,
  },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  navButtonText: {
    fontSize: 20,
    fontWeight: '600',
  },
  monthLabel: {
    fontSize: 18,
    fontWeight: '600',
    flex: 1,
  },
  todayButton: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  weekdaysRow: {
    flexDirection: 'row',
  },
  weekdayLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.28%',
    minHeight: 84,
    borderWidth: 1,
    padding: 4,
    gap: 2,
  },
  dayCellHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dayNumber: {
    fontSize: 13,
    fontWeight: '600',
  },
  dayNoteDot: {
    fontSize: 10,
  },
  eventChip: {
    fontSize: 10,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  moreEvents: {
    fontSize: 10,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayPanel: {
    width: 360,
    maxHeight: '80%',
    borderRadius: 12,
    padding: 16,
    gap: 10,
  },
  dayPanelTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  dayEventsList: {
    maxHeight: 160,
  },
  dayEventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  // Colonne titre + notes éventuelle — les boutons ✎/✕ restent alignés en
  // haut de la ligne même quand la note prend deux lignes.
  dayEventMain: {
    flex: 1,
    gap: 2,
  },
  dayEventText: {
    fontSize: 13,
  },
  dayEventNotes: {
    fontSize: 12,
  },
  // Formulaire d'édition d'un évènement (✎) — remplace la ligne le temps
  // de l'édition ; bordure accent pour le distinguer d'une ligne de
  // lecture, même idiome que la ligne de renommage de l'explorateur.
  dayEventEdit: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginVertical: 6,
    gap: 8,
  },
  editDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  editDateLabel: {
    fontSize: 12,
    marginRight: 4,
  },
  editActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    alignItems: 'center',
  },
  editCancelButton: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  editSaveButton: {
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  removeButton: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  formLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
  },
  formRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  timeInput: {
    width: 90,
  },
  // Notes d'évènement multilignes — hauteur bornée pour qu'une note longue
  // ne fasse pas déborder le panneau du jour.
  notesInput: {
    minHeight: 40,
    maxHeight: 100,
  },
  allDayToggle: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  cancelButton: {
    alignSelf: 'flex-end',
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  error: {
    fontSize: 13,
  },
});
