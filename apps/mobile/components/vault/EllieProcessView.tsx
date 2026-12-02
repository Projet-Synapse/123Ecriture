import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { processSummary, statusIcon, type EllieStep, type EllieStoredProcess } from '../../lib/ai/ellieProcess';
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
// Une étape ne montre qu'un libellé et un résumé — jamais le contenu lu.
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
};

function StepRow({ step, theme }: { step: EllieStep; theme: Theme }) {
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
        <Text style={{ color: theme.text, fontSize: 12, lineHeight: 17 }}>{step.label}</Text>
        {step.detail ? <Text style={{ color: theme.textMuted, fontSize: 11, lineHeight: 15 }}>{step.detail}</Text> : null}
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

export function EllieProcessView({ theme, steps, reasoning = '', live = false, reasoningLive = false, name }: Props) {
  const [open, setOpen] = useState(false);
  const hasReasoning = reasoning.trim().length > 0;
  if (steps.length === 0 && !hasReasoning && !reasoningLive) return null;

  const body = (
    <View style={styles.body}>
      {steps.map((step) => (
        <StepRow key={step.id} step={step} theme={theme} />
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
      <View style={[styles.box, { borderColor: theme.border, backgroundColor: theme.surface }]} accessibilityLabel={`Ce que fait ${name}`}>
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
          {open ? '▾' : '▸'} 🔎 Démarche de {name} · {summary}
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
  reasoning: { gap: 4 },
  reasoningText: { fontSize: 12, lineHeight: 17, paddingLeft: 8, borderLeftWidth: 2, fontStyle: 'italic' },
});
