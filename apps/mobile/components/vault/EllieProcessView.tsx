import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { liveHeadline, processSummary, statusIcon, type EllieLiveProcess, type EllieStep, type EllieStoredProcess } from '../../lib/ai/ellieProcess';
import { assistantOf, assistantWithArticle } from '../../lib/ai/ellieSettings';
import type { Theme } from '../../theme';

// ✒️ 123ECRITURE — components/vault/EllieProcessView.tsx — la démarche d'Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Deux présentations, même composant :
//   • `live` : sous « Ellie écrit… », les étapes arrivent en direct
//     (🔎 recherche dans le coffre, 📄 lecture, 🌐 recherche web) avec le
//     résumé de chaque résultat, et « 🧠 Réflexion… » tant que le modèle
//     raisonne ;
//   • enregistrée : dans le message final, un bandeau repliable « 🔎 Démarche
//     d'Ellie · 2 étapes + réflexion » qui déplie les mêmes étapes et le
//     raisonnement (lui-même repliable).
// Chaque étape montre le CHEMIN EXACT consulté (dossier listé, note lue),
// cliquable pour l'ouvrir ; une liste dépliable donne les éléments listés ou
// les résultats d'une recherche ; les refus disent pourquoi (🔒 verrouillé,
// hors dossiers autorisés). Jamais le contenu lu.
//
//////////////////////////////////////////////////////////////////////////////

// En direct, au-delà de ce nombre d'étapes les plus anciennes se replient en une ligne
// (écran étroit : la bulle ne doit pas grandir sans fin).
export const LIVE_STEPS_VISIBLE = 4;

type Props = {
  theme: Theme;
  steps: readonly EllieStep[];
  reasoning?: string;
  // Génération en cours : étapes toujours visibles.
  live?: boolean;
  // Le raisonnement du modèle est en train d'arriver.
  reasoningLive?: boolean;
  name: string;
  // Clic sur un chemin : ouvre la note, ou révèle le dossier dans l'explorateur.
  onOpenPath?: (path: string, isFolder: boolean) => void;
};

// Chemin cliquable (note ou dossier) ; simple texte si l'ouverture n'est pas branchée.
function PathLink({ path, folder, theme, onOpenPath, children }: { path: string; folder: boolean; theme: Theme; onOpenPath?: Props['onOpenPath']; children?: string }) {
  const text = children ?? path;
  if (!onOpenPath) return <Text>{text}</Text>;
  return (
    <Text
      onPress={() => onOpenPath(path, folder)}
      accessibilityRole="link"
      accessibilityLabel={`${folder ? 'Ouvrir le dossier' : 'Ouvrir la note'} ${path}`}
      style={{ color: theme.accent, textDecorationLine: 'underline' }}
    >
      {text}
    </Text>
  );
}

// Libellé de l'étape, avec son chemin principal cliquable au milieu du texte.
function StepLabel({ step, theme, onOpenPath }: { step: EllieStep; theme: Theme; onOpenPath?: Props['onOpenPath'] }) {
  // En cours : « 📄 Lit la note A/B.md » ; terminée : « 📄 Lecture : A/B.md (… caractères) ».
  const text = step.status === 'running' && step.liveLabel ? step.liveLabel : step.label;
  const at = step.path ? text.indexOf(step.path) : -1;
  const style = { color: step.status === 'error' ? theme.danger : theme.text, fontSize: 12, lineHeight: 17 } as const;
  if (!step.path || at === -1) return <Text style={style}>{text}</Text>;
  return (
    <Text style={style}>
      {text.slice(0, at)}
      <PathLink path={step.path} folder={step.folder === true} theme={theme} onOpenPath={onOpenPath} />
      {text.slice(at + step.path.length)}
    </Text>
  );
}

// En-tête du message en cours : ce que fait l'assistant MAINTENANT (« Murphy réfléchit… »,
// « Murphy consulte le coffre… », « Murphy écrit… ») et depuis combien de temps.
export function EllieLiveHeader({ theme, subject, live, startedAt }: { theme: Theme; subject: string; live: Pick<EllieLiveProcess, 'phase' | 'steps'>; startedAt?: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  const seconds = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  return (
    <View style={styles.headerRow} accessibilityRole="text" accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color={theme.accent} />
      <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600', flexShrink: 1 }}>
        {liveHeadline(subject, live)}
        {seconds >= 4 ? ` · ${seconds} s` : ''}
      </Text>
    </View>
  );
}

function EntriesList({ step, theme, onOpenPath }: { step: EllieStep; theme: Theme; onOpenPath?: Props['onOpenPath'] }) {
  const [open, setOpen] = useState(false);
  const entries = step.entries ?? [];
  if (entries.length === 0) return null;
  const total = entries.length + (step.more ?? 0);
  const noun = step.kind === 'vault_search' ? 'résultat' : step.kind === 'vault_list' ? 'élément' : 'chemin';
  return (
    <View style={styles.entries}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${open ? 'Masquer' : 'Voir'} la liste : ${total} ${noun}${total > 1 ? 's' : ''}`}
        hitSlop={6}
      >
        <Text style={{ color: theme.textMuted, fontSize: 11 }}>
          {open ? '▾' : '▸'} {total} {noun}
          {total > 1 ? 's' : ''}
        </Text>
      </Pressable>
      {open ? (
        <View style={[styles.entryList, { borderLeftColor: theme.border }]}>
          {entries.map((entry, i) => (
            <Text key={`${entry.path}-${i}`} style={{ color: theme.textMuted, fontSize: 11, lineHeight: 15 }}>
              {entry.folder ? '📁 ' : '📄 '}
              <PathLink path={entry.path} folder={entry.folder === true} theme={theme} onOpenPath={onOpenPath} />
              {entry.info ? ` (${entry.info})` : ''}
            </Text>
          ))}
          {step.more ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>… et {step.more} de plus</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function StepRow({ step, theme, onOpenPath }: { step: EllieStep; theme: Theme; onOpenPath?: Props['onOpenPath'] }) {
  return (
    <View style={styles.stepRow} accessibilityLabel={`${step.label}${step.detail ? ` — ${step.detail}` : ''}`}>
      <View style={styles.icon}>
        {step.status === 'running' ? (
          <ActivityIndicator size="small" color={theme.accent} />
        ) : (
          <Text style={{ color: step.status === 'done' ? theme.accent : step.status === 'error' ? theme.danger : theme.textMuted, fontSize: 12 }}>
            {statusIcon(step.status, step.denial)}
          </Text>
        )}
      </View>
      <View style={styles.stepText}>
        <StepLabel step={step} theme={theme} onOpenPath={onOpenPath} />
        {step.detail ? <Text style={{ color: step.status === 'error' ? theme.danger : theme.textMuted, fontSize: 11, lineHeight: 15 }}>{step.detail}</Text> : null}
        <EntriesList step={step} theme={theme} onOpenPath={onOpenPath} />
      </View>
    </View>
  );
}

function ReasoningBlock({ text, theme, defaultOpen }: { text: string; theme: Theme; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={styles.reasoning}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={open ? 'Masquer la réflexion' : 'Voir la réflexion'}
        hitSlop={6}
      >
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          {open ? '▾' : '▸'} 🧠 Réflexion
        </Text>
      </Pressable>
      {open ? (
        <Text selectable style={[styles.reasoningText, { color: theme.textMuted, borderLeftColor: theme.border }]}>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

// Fin du raisonnement en cours (aperçu sur 2 lignes, le détail reste repliable).
function reasoningTail(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `…${flat.slice(flat.length - max).trimStart()}` : flat;
}

export function EllieProcessView({ theme, steps, reasoning = '', live = false, reasoningLive = false, name, onOpenPath }: Props) {
  // Une démarche qui s'est terminée sur une erreur s'ouvre d'elle-même : l'erreur doit se voir.
  const failed = steps.some((s) => s.status === 'error' && s.id.startsWith('err'));
  const [open, setOpen] = useState(failed);
  const [showEarlier, setShowEarlier] = useState(false);
  const hasReasoning = reasoning.trim().length > 0;
  if (steps.length === 0 && !hasReasoning && !reasoningLive) return null;

  const folded = live && !showEarlier && steps.length > LIVE_STEPS_VISIBLE ? steps.length - LIVE_STEPS_VISIBLE : 0;
  const shownSteps = folded > 0 ? steps.slice(folded) : steps;
  const body = (
    <View style={styles.body}>
      {live && steps.length > LIVE_STEPS_VISIBLE ? (
        <Pressable
          onPress={() => setShowEarlier(!showEarlier)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showEarlier }}
          accessibilityLabel={showEarlier ? 'Replier les étapes précédentes' : `Voir les ${steps.length - LIVE_STEPS_VISIBLE} étapes précédentes`}
          hitSlop={6}
        >
          <Text style={{ color: theme.textMuted, fontSize: 11 }}>
            {showEarlier ? '▾ Replier les étapes précédentes' : `▸ ${folded} étape${folded > 1 ? 's' : ''} précédente${folded > 1 ? 's' : ''}`}
          </Text>
        </Pressable>
      ) : null}
      {shownSteps.map((step) => (
        <StepRow key={step.id} step={step} theme={theme} onOpenPath={onOpenPath} />
      ))}
      {reasoningLive ? (
        <View style={styles.stepRow}>
          <View style={styles.icon}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
          <View style={styles.stepText}>
            <Text style={{ color: theme.text, fontSize: 12, lineHeight: 17 }}>🧠 Réflexion…</Text>
            {hasReasoning ? (
              <Text numberOfLines={2} style={{ color: theme.textMuted, fontSize: 11, lineHeight: 15, fontStyle: 'italic' }}>
                {reasoningTail(reasoning)}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
      {hasReasoning ? <ReasoningBlock text={reasoning} theme={theme} defaultOpen={false} /> : null}
    </View>
  );

  if (live) {
    return (
      <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]} accessibilityLabel={`Ce que fait ${assistantWithArticle(name)}`}>
        {body}
      </View>
    );
  }

  const summary = processSummary({ steps: [...steps], reasoning: hasReasoning ? reasoning : undefined } as EllieStoredProcess);
  const hasError = steps.some((s) => s.status === 'error' && s.detail !== 'interrompu');
  return (
    <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={open ? 'Masquer la démarche' : 'Voir la démarche'}
        hitSlop={6}
      >
        <Text style={{ color: hasError ? theme.danger : theme.textMuted, fontSize: 12, fontWeight: '600' }}>
          {open ? '▾' : '▸'} 🔎 Démarche {assistantOf(name)} · {summary}
        </Text>
      </Pressable>
      {open ? body : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  box: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, gap: 6 },
  body: { gap: 5 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  icon: { width: 18, minHeight: 17, alignItems: 'center', justifyContent: 'center' },
  stepText: { flex: 1, minWidth: 0, gap: 1 },
  entries: { gap: 3, marginTop: 1 },
  entryList: { gap: 2, paddingLeft: 8, borderLeftWidth: 1 },
  reasoning: { gap: 4 },
  reasoningText: { fontSize: 12, lineHeight: 17, paddingLeft: 8, borderLeftWidth: 2, fontStyle: 'italic' },
});
