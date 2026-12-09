import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { processSummary, statusIcon, type EllieStep, type EllieStoredProcess } from '../../lib/ai/ellieProcess';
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
  const at = step.path ? step.label.indexOf(step.path) : -1;
  const style = { color: theme.text, fontSize: 12, lineHeight: 17 } as const;
  if (!step.path || at === -1) return <Text style={style}>{step.label}</Text>;
  return (
    <Text style={style}>
      {step.label.slice(0, at)}
      <PathLink path={step.path} folder={step.folder === true} theme={theme} onOpenPath={onOpenPath} />
      {step.label.slice(at + step.path.length)}
    </Text>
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
          <Text style={{ color: step.status === 'done' ? theme.accent : theme.textMuted, fontSize: 12 }}>{statusIcon(step.status)}</Text>
        )}
      </View>
      <View style={styles.stepText}>
        <StepLabel step={step} theme={theme} onOpenPath={onOpenPath} />
        {step.detail ? <Text style={{ color: theme.textMuted, fontSize: 11, lineHeight: 15 }}>{step.detail}</Text> : null}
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

export function EllieProcessView({ theme, steps, reasoning = '', live = false, reasoningLive = false, name, onOpenPath }: Props) {
  const [open, setOpen] = useState(false);
  const hasReasoning = reasoning.trim().length > 0;
  if (steps.length === 0 && !hasReasoning && !reasoningLive) return null;

  const body = (
    <View style={styles.body}>
      {steps.map((step) => (
        <StepRow key={step.id} step={step} theme={theme} onOpenPath={onOpenPath} />
      ))}
      {reasoningLive ? (
        <View style={styles.stepRow}>
          <View style={styles.icon}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
          <Text style={{ color: theme.text, fontSize: 12, lineHeight: 17 }}>🧠 Réflexion…</Text>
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
  return (
    <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={open ? 'Masquer la démarche' : 'Voir la démarche'}
        hitSlop={6}
      >
        <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '600' }}>
          {open ? '▾' : '▸'} 🔎 Démarche {assistantOf(name)} · {summary}
        </Text>
      </Pressable>
      {open ? body : null}
    </View>
  );
}

const styles = StyleSheet.create({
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
