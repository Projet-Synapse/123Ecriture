import { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import Slider from '@react-native-community/slider';

import { describeEllieCapabilities, getEllieModelCapabilities, listEllieModels, resolveEllieHttp, testEllieConnection } from '../../lib/ai/ellieClient';
import { normalizeSearxngUrl } from '../../lib/ai/ellieWebSearch';
import {
  assistantOf,
  assistantSubject,
  assistantWithArticle,
  DEFAULT_AI_CHAT,
  ELLIE_REPEAT_PENALTY_MAX,
  ELLIE_REPEAT_PENALTY_MIN,
  ELLIE_REPEAT_PENALTY_SLIDER_PLACEHOLDER,
  ELLIE_REPEAT_PENALTY_STEP,
  ELLIE_TEMPERATURE_MAX,
  ELLIE_TEMPERATURE_MIN,
  ELLIE_TEMPERATURE_SLIDER_PLACEHOLDER,
  ELLIE_TEMPERATURE_STEP,
  normalizeAiChat,
  snapEllieSample,
  type AiChatProvider,
  type AiChatSettings,
} from '../../lib/ai/ellieSettings';
import { normalizeAiGateway } from '../../lib/ai/aiPolicy';
import { ELLIE_SOURCES } from '../../lib/ai/ellieSources';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';
import { SettingsToggle } from './SettingsToggle';
import { settingsStyles as s } from './settingsStyles';

// ✒️ 123ECRITURE — components/settings/EllieChatSection.tsx — réglages du chat Ellie
//////////////////////////////////////////////////////////////////////////////
//
// Carte « Connexion d'Ellie » dans Paramètres → 🤖 IA / Passerelle :
// fournisseur, URL, modèle, nom, prompt, température, pénalité de
// répétition, test de connexion. Le panneau de chat reste inerte tant
// que la passerelle n'est pas activée.
//
//////////////////////////////////////////////////////////////////////////////

export function EllieChatSection() {
  const { preferences, theme, setAiChat } = usePreferences();
  const gateway = useMemo(() => normalizeAiGateway(preferences.aiGateway), [preferences.aiGateway]);
  const chat = useMemo(() => normalizeAiChat(preferences.aiChat), [preferences.aiChat]);
  const save = (patch: Partial<AiChatSettings>) => void setAiChat({ ...chat, ...patch });
  const [models, setModels] = useState<string[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const test = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const http = resolveEllieHttp();
      const found = await testEllieConnection(chat, http);
      setModels(found);
      const capabilities = describeEllieCapabilities(await getEllieModelCapabilities(chat, http));
      setStatus(`Connexion réussie. ${found.length} modèle(s) : ${found.slice(0, 8).join(', ')}${found.length > 8 ? '…' : ''}. ${capabilities}`);
    } catch (error) {
      // Même en échec (ex. modèle mal orthographié), on charge la liste des
      // modèles installés pour permettre de choisir le bon d'un appui.
      let hint = '';
      try {
        const found = await listEllieModels(chat, resolveEllieHttp());
        setModels(found);
        if (found.length > 0) hint = ' Appuie sur le bon modèle ci-dessous pour le choisir.';
      } catch {
        setModels([]);
      }
      setStatus((error instanceof Error ? error.message : String(error)) + hint);
    } finally {
      setBusy(false);
    }
  };

  const refreshModels = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const found = await listEllieModels(chat, resolveEllieHttp());
      setModels(found);
      if (found.length === 0) setStatus('Aucun modèle listé. Vérifie que le serveur est lancé.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const providerBtn = (id: AiChatProvider, label: string) => (
    <Pressable
      onPress={() => save({ provider: id, baseUrl: id === 'ollama' ? DEFAULT_AI_CHAT.baseUrl : 'http://127.0.0.1:1234' })}
      style={[s.modeButton, { borderColor: chat.provider === id ? theme.accent : theme.border }]}
    >
      <Text style={{ color: chat.provider === id ? theme.accent : theme.text }}>{label}</Text>
    </Pressable>
  );

  const webBtn = (id: 'off' | 'duckduckgo' | 'searxng', label: string) => (
    <Pressable
      onPress={() => save({ webSearch: id === 'off' ? undefined : id })}
      style={[s.modeButton, { borderColor: (chat.webSearch ?? 'off') === id ? theme.accent : theme.border }]}
      accessibilityRole="button"
      accessibilityState={{ selected: (chat.webSearch ?? 'off') === id }}
    >
      <Text style={{ color: (chat.webSearch ?? 'off') === id ? theme.accent : theme.text }}>{label}</Text>
    </Pressable>
  );

  let searxngProblem: string | null = null;
  if (chat.webSearch === 'searxng') {
    if (!chat.searxngUrl) searxngProblem = 'Indique l’adresse de ton serveur pour activer la recherche.';
    else {
      try {
        normalizeSearxngUrl(chat.searxngUrl);
      } catch (error) {
        searxngProblem = error instanceof Error ? error.message : String(error);
      }
    }
  }

  const input = (value: string, onChange: (v: string) => void, extra?: { multiline?: boolean; placeholder?: string }) => (
    <TextInput
      value={value}
      onChangeText={onChange}
      placeholder={extra?.placeholder}
      placeholderTextColor={theme.textMuted}
      multiline={extra?.multiline}
      style={[
        s.input,
        { color: theme.text, borderColor: theme.border, flex: 0 },
        extra?.multiline ? { minHeight: 88, textAlignVertical: 'top' } : null,
      ]}
    />
  );

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>💬 Assistant (chat dans l’app)</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Parle avec ton IA locale directement dans 123Écriture (panneau latéral). L’Assistant reste en lecture
        seule : il propose, tu copies ou tu insères. Pour l’activer, coche « Activer la passerelle IA »
        ci-dessus. Mode d’emploi : docs/ellie.md.
        {gateway.enabled ? '' : ' (actuellement désactivée.)'}
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>Fournisseur</Text>
      <View style={s.row}>
        {providerBtn('ollama', 'Ollama')}
        {providerBtn('openai', 'OpenAI / LM Studio')}
      </View>

      <Text style={[s.label, { color: theme.textMuted }]}>URL</Text>
      {input(chat.baseUrl, (baseUrl) => save({ baseUrl }), {
        placeholder: chat.provider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234',
      })}
      <Text style={[s.hint, { color: theme.textMuted }]}>
        {chat.provider === 'ollama'
          ? 'Sur ce PC : http://127.0.0.1:11434. Sur un téléphone, mets l’IP du PC (ex. http://192.168.1.26:11434) et lance Ollama avec OLLAMA_HOST=0.0.0.0 et OLLAMA_ORIGINS=*.'
          : 'LM Studio : démarre le serveur local (souvent le port 1234) et active CORS si besoin. L’URL peut se terminer par /v1.'}
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>Modèle</Text>
      {input(chat.model, (model) => save({ model }), { placeholder: 'qwen3:8b' })}
      {models && models.length > 0 && (
        <View style={s.row}>
          {models.slice(0, 16).map((name) => (
            <Pressable
              key={name}
              onPress={() => save({ model: name })}
              style={[s.modeButton, { borderColor: chat.model === name ? theme.accent : theme.border }]}
            >
              <Text style={{ color: chat.model === name ? theme.accent : theme.text, fontSize: 12 }}>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <Text style={[s.label, { color: theme.textMuted }]}>Nom de l’IA</Text>
      {input(chat.name, (name) => save({ name }), { placeholder: 'Assistant' })}

      <Text style={[s.label, { color: theme.textMuted }]}>Prompt système / personnalité</Text>
      {input(chat.systemPrompt, (systemPrompt) => save({ systemPrompt }), { multiline: true })}

      {chat.provider === 'openai' ? (
        <>
          <Text style={[s.label, { color: theme.textMuted }]}>Clé API (optionnelle, LM Studio n’en a généralement pas besoin)</Text>
          {input(chat.apiKey ?? '', (apiKey) => save({ apiKey: apiKey || undefined }), { placeholder: 'sk-…' })}
        </>
      ) : null}

      <SettingsToggle
        label="Joindre la note ouverte par défaut"
        value={chat.includeCurrentNote}
        onChange={(includeCurrentNote) => save({ includeCurrentNote })}
        theme={theme}
      />

      <SampleSlider
        label="Température"
        value={chat.temperature}
        min={ELLIE_TEMPERATURE_MIN}
        max={ELLIE_TEMPERATURE_MAX}
        step={ELLIE_TEMPERATURE_STEP}
        placeholder={ELLIE_TEMPERATURE_SLIDER_PLACEHOLDER}
        hint="Plus haute = plus inventive. « Par défaut » laisse le réglage du serveur."
        onChange={(temperature) => save({ temperature })}
        theme={theme}
      />
      <SampleSlider
        label="Pénalité de répétition"
        value={chat.repeatPenalty}
        min={ELLIE_REPEAT_PENALTY_MIN}
        max={ELLIE_REPEAT_PENALTY_MAX}
        step={ELLIE_REPEAT_PENALTY_STEP}
        placeholder={ELLIE_REPEAT_PENALTY_SLIDER_PLACEHOLDER}
        hint={
          chat.provider === 'openai'
            ? 'Au-dessus de 1 = moins de répétitions. Côté OpenAI / LM Studio, envoyée comme frequency_penalty (valeur − 1) : l’API n’a pas de repeat_penalty. « Par défaut » laisse le réglage du serveur.'
            : 'Au-dessus de 1 = moins de répétitions. « Par défaut » laisse le réglage du serveur.'
        }
        onChange={(repeatPenalty) => save({ repeatPenalty })}
        theme={theme}
      />

      <SettingsToggle
        label="Raisonnement (réfléchir avant de répondre)"
        value={chat.reasoning === true}
        onChange={(reasoning) => save({ reasoning })}
        theme={theme}
      />
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Pour les modèles qui savent « penser » (Qwen3, GLM…). L’Assistant affiche sa réflexion dans un bloc repliable. Plus lent. Un modèle qui ne le
        gère pas est détecté et la réponse se fait sans réflexion (Ollama uniquement).
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>🌐 Recherche web de l’Assistant</Text>
      <View style={s.row}>
        {webBtn('off', 'Désactivée')}
        {webBtn('duckduckgo', 'DuckDuckGo')}
        {webBtn('searxng', 'SearXNG (le mien)')}
      </View>
      <Text style={[s.hint, { color: chat.webSearch === 'duckduckgo' ? theme.danger : theme.textMuted }]}>
        {chat.webSearch === 'duckduckgo'
          ? 'Activée : les mots que ' + assistantWithArticle(chat.name) + ' cherche sur le web sont envoyés à DuckDuckGo (adresse IP comprise). Jamais le contenu de tes notes… sauf s’ils sont recopiés dans la requête : évite d’activer ceci pour des notes confidentielles.'
          : chat.webSearch === 'searxng'
            ? 'Activée : les recherches partent vers ton serveur SearXNG (et de là vers les moteurs qu’il interroge). Il doit accepter le format JSON (search.formats : json).'
            : 'Désactivée par défaut : rien n’est envoyé sur Internet. Aucune clé d’API n’est utilisée ni stockée.'}
      </Text>
      {chat.webSearch === 'searxng' ? (
        <>
          <Text style={[s.label, { color: theme.textMuted }]}>Adresse de ton SearXNG</Text>
          {input(chat.searxngUrl ?? '', (searxngUrl) => save({ searxngUrl: searxngUrl || undefined }), { placeholder: 'http://192.168.1.26:8080' })}
          {searxngProblem ? <Text style={[s.hint, { color: theme.danger }]}>{searxngProblem}</Text> : null}
        </>
      ) : null}

      <Text style={[s.label, { color: theme.textMuted }]}>📚 Sources {assistantOf(chat.name)} dans l’app</Text>
      {ELLIE_SOURCES.map((source) => (
        <SettingsToggle
          key={source.id}
          label={`${source.icon} ${source.label}`}
          value={!(chat.disabledSources ?? []).includes(source.id)}
          onChange={(on) => {
            const off = new Set(chat.disabledSources ?? []);
            if (on) off.delete(source.id);
            else off.add(source.id);
            save({ disabledSources: off.size > 0 ? [...off] : undefined });
          }}
          theme={theme}
        />
      ))}
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Lecture seule, activées par défaut (comme la lecture du coffre, rien ne sort de ton réseau). {assistantSubject(chat.name)} peut alors lister tes tâches, consulter ton calendrier et
        interroger les liens entre tes notes (vue graphique) pour répondre en citant ses sources. Les notes verrouillées 🔒 et hors des dossiers autorisés restent invisibles,
        liens compris. Les tâches et le calendrier n’appartiennent à aucun dossier : dès que tu limites l’IA à des « dossiers autorisés », ils lui restent fermés.
      </Text>

      <View style={s.row}>
        <Pressable
          onPress={() => void test()}
          disabled={busy}
          style={[s.button, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}
        >
          <Text style={s.buttonText}>{busy ? 'Test…' : 'Tester la connexion'}</Text>
        </Pressable>
        <Pressable onPress={() => void refreshModels()} disabled={busy} style={[s.modeButton, { borderColor: theme.border }]}>
          <Text style={{ color: theme.text }}>Lister les modèles</Text>
        </Pressable>
      </View>
      {status ? <Text style={[s.hint, { color: theme.text }]}>{status}</Text> : null}
    </View>
  );
}

function SampleSlider({
  label,
  value,
  min,
  max,
  step,
  placeholder,
  hint,
  onChange,
  theme,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step: number;
  placeholder: number;
  hint: string;
  onChange: (value: number | undefined) => void;
  theme: Theme;
}) {
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={[s.label, { color: theme.textMuted, marginTop: 0, flex: 1 }]}>{label}</Text>
        <View style={s.row}>
          <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
            {value === undefined ? 'par défaut' : value.toFixed(2).replace('.', ',')}
          </Text>
          {value !== undefined ? (
            <Pressable
              onPress={() => onChange(undefined)}
              style={[s.modeButton, { borderColor: theme.border, paddingVertical: 2, paddingHorizontal: 8 }]}
              accessibilityLabel={`Remettre ${label} par défaut`}
            >
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Par défaut</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <Slider
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={value ?? placeholder}
        onValueChange={(next) => onChange(snapEllieSample(next, min, max, step))}
        minimumTrackTintColor={theme.accent}
        maximumTrackTintColor={theme.border}
        thumbTintColor={theme.accent}
      />
      <Text style={[s.hint, { color: theme.textMuted }]}>{hint}</Text>
    </View>
  );
}
