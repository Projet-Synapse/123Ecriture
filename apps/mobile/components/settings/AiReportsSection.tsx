// ✒️ 123ECRITURE — components/settings/AiReportsSection.tsx — rapports de signalement de l'Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Paramètres → 🤖 IA / Passerelle, à côté du journal d'activité de l'IA :
// liste des rapports écrits après un signalement (⚑ Signaler sous une
// réponse). Rapports rangés dans le stockage privé de l'appli, propres à
// cet appareil. Consultation, suppression d'un rapport ou de tous.
//
//////////////////////////////////////////////////////////////////////////////

import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { aiReportKindLabel, sortAiReportsNewestFirst, type AiReport } from '../../lib/ai/aiReports';
import { clearAiReports, deleteAiReport, loadAiReports, subscribeAiReports } from '../../lib/ai/aiReportStorage';
import { usePreferences } from '../../preferences/PreferencesContext';
import { settingsStyles as s } from './settingsStyles';

function formatDate(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

export function AiReportsSection() {
  const { theme } = usePreferences();
  const [reports, setReports] = useState<AiReport[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadAiReports().then((list) => {
      if (!cancelled) setReports(list);
    });
    const unsubscribe = subscribeAiReports((list) => setReports(list));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const button = (label: string, onPress: () => void, a11y?: string) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y ?? label} style={[s.modeButton, { borderColor: theme.border, paddingHorizontal: 10 }]}>
      <Text style={{ color: theme.text, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );

  const sorted = sortAiReportsNewestFirst(reports);

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.label, { color: theme.textMuted }]}>Rapports de signalement de l’Assistant</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Écrits par l’Assistant après un signalement (⚑ Signaler sous sa dernière réponse). Rangés dans l’application, sur cet appareil uniquement :
        jamais dans le coffre, jamais synchronisés. Leurs leçons sont rappelées à l’Assistant dans les réponses suivantes.
      </Text>
      <View style={[s.row, { gap: 6, flexWrap: 'wrap', alignItems: 'center' }]}>
        {button('↻ Rafraîchir', () => void loadAiReports().then(setReports))}
        {reports.length > 0 && !confirmClear ? button('🗑 Effacer tous les rapports', () => setConfirmClear(true)) : null}
        {confirmClear ? (
          <>
            <Text style={{ color: theme.text, fontSize: 12 }}>Effacer les {reports.length} rapport{reports.length > 1 ? 's' : ''} ?</Text>
            {button('Confirmer', () => {
              setConfirmClear(false);
              void clearAiReports().then(setReports);
            })}
            {button('Annuler', () => setConfirmClear(false))}
          </>
        ) : null}
      </View>
      {sorted.length === 0 ? <Text style={[s.hint, { color: theme.textMuted }]}>Aucun rapport pour l’instant.</Text> : null}
      {sorted.map((report) => {
        const open = openId === report.id;
        return (
          <View key={report.id} style={{ gap: 4, borderWidth: 1, borderColor: theme.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 }}>
            <Pressable
              onPress={() => setOpenId(open ? null : report.id)}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={`${open ? 'Replier' : 'Déplier'} le rapport du ${formatDate(report.at)}`}
            >
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
                {open ? '▾' : '▸'} ⚑ {formatDate(report.at)} · {report.kinds.map(aiReportKindLabel).join(', ')}
                {report.status === 'review_failed' ? ' · examen non abouti' : ''}
              </Text>
              {!open && report.lesson ? (
                <Text style={{ color: theme.textMuted, fontSize: 11 }} numberOfLines={2}>
                  {report.lesson}
                </Text>
              ) : null}
            </Pressable>
            {open ? (
              <View style={{ gap: 4 }}>
                {report.detail ? <Text style={{ color: theme.text, fontSize: 12 }}>Précision : {report.detail}</Text> : null}
                <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Demande</Text>
                <Text selectable style={{ color: theme.text, fontSize: 12 }}>{report.userRequest || '(notes jointes seulement)'}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Réponse signalée</Text>
                <Text selectable style={{ color: theme.text, fontSize: 12 }}>{report.faultyAnswer}</Text>
                {report.sources.length > 0 ? (
                  <>
                    <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Sources consultées</Text>
                    <Text selectable style={{ color: theme.text, fontSize: 12 }}>{report.sources.join(', ')}</Text>
                  </>
                ) : null}
                {report.review ? (
                  <>
                    <Text style={{ color: theme.textMuted, fontSize: 11, fontWeight: '600' }}>Rapport de l’Assistant</Text>
                    {report.review.constat ? <Text selectable style={{ color: theme.text, fontSize: 12 }}>Constat : {report.review.constat}</Text> : null}
                    {report.review.cause ? <Text selectable style={{ color: theme.text, fontSize: 12 }}>Cause : {report.review.cause}</Text> : null}
                    {report.review.correction ? <Text selectable style={{ color: theme.text, fontSize: 12 }}>Correction : {report.review.correction}</Text> : null}
                  </>
                ) : (
                  <Text style={{ color: theme.textMuted, fontSize: 12, fontStyle: 'italic' }}>
                    L’examen automatique n’a pas abouti : seul le signalement a été conservé et utilisé pour régénérer.
                  </Text>
                )}
                {report.lesson ? <Text selectable style={{ color: theme.text, fontSize: 12 }}>Leçon rappelée : {report.lesson}</Text> : null}
                <View style={[s.row, { gap: 6 }]}>{button('🗑 Supprimer ce rapport', () => void deleteAiReport(report.id).then(setReports))}</View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
