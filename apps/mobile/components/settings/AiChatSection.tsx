import { useMemo, useState, type ReactElement } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import Slider from '@react-native-community/slider';

import { describeAiCapabilities, getAiModelCapabilities, listAiModels, resolveAiHttp, testAiConnection } from '../../lib/ai/aiClient';
import { normalizeSearxngUrl } from '../../lib/ai/aiWebSearch';
import {
  assistantOf,
  assistantSubject,
  assistantWithArticle,
  AI_MAX_TOOL_CALLS_MAX,
  AI_MAX_TOOL_CALLS_MIN,
  AI_MAX_TOOL_CALLS_PRESETS,
  DEFAULT_AI_CHAT,
  AI_REPEAT_PENALTY_MAX,
  AI_REPEAT_PENALTY_MIN,
  AI_REPEAT_PENALTY_SLIDER_PLACEHOLDER,
  AI_REPEAT_PENALTY_STEP,
  AI_TEMPERATURE_MAX,
  AI_TEMPERATURE_MIN,
  AI_TEMPERATURE_SLIDER_PLACEHOLDER,
  AI_TEMPERATURE_STEP,
  normalizeAiChat,
  normalizeAiMaxToolCalls,
  resolveAiMaxToolCalls,
  snapAiSample,
  type AiChatProvider,
  type AiChatSettings,
} from '../../lib/ai/aiSettings';
import { normalizeAiGateway } from '../../lib/ai/aiPolicy';
import { resolveActiveAiChat, type AiGeminiProfile } from '../../lib/ai/aiGeminiProfile';
import { useGeminiProfile } from '../../lib/ai/aiGeminiStorage';
import { AI_SOURCES } from '../../lib/ai/aiSources';
import { usePreferences } from '../../preferences/PreferencesContext';
import type { Theme } from '../../theme';
import { SettingsToggle } from './SettingsToggle';
import { settingsStyles as s } from './settingsStyles';

// ✒️ 123ECRITURE — components/settings/AiChatSection.tsx — réglages du chat Assistant
//////////////////////////////////////////////////////////////////////////////
//
// Carte « Connexion de l’Assistant » dans Paramètres → 🤖 IA / Passerelle :
// fournisseur, URL, modèle, nom, prompt, température, pénalité de
// répétition, test de connexion. Le panneau de chat reste inerte tant
// que la passerelle n'est pas activée.
//
//////////////////////////////////////////////////////////////////////////////

export function AiChatSection() {
  const { preferences, theme, setAiChat } = usePreferences();
  const gateway = useMemo(() => normalizeAiGateway(preferences.aiGateway), [preferences.aiGateway]);
  const localChat = useMemo(() => normalizeAiChat(preferences.aiChat), [preferences.aiChat]);
  const [gemini, saveGemini] = useGeminiProfile();
  const geminiActive = gemini.active;
  // `chat` = réglages de l'IA réellement utilisée (Gemini actif → profil Gemini).
  const chat = useMemo(() => resolveActiveAiChat(localChat, gemini), [localChat, gemini]);
  const save = (patch: Partial<AiChatSettings>) => void setAiChat({ ...localChat, ...patch });
  const [models, setModels] = useState<string[] | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const activeMaxToolCalls = resolveAiMaxToolCalls(chat.maxToolCalls);
  const [maxToolCallsDraft, setMaxToolCallsDraft] = useState<string | null>(null);

  const test = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const http = resolveAiHttp();
      const found = await testAiConnection(chat, http);
      setModels(found);
      const capabilities = describeAiCapabilities(await getAiModelCapabilities(chat, http));
      setStatus(`Connexion réussie. ${found.length} modèle(s) : ${found.slice(0, 8).join(', ')}${found.length > 8 ? '…' : ''}. ${capabilities}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const refreshModels = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const found = await listAiModels(chat, resolveAiHttp());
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
      style={[s.modeButton, { borderColor: localChat.provider === id ? theme.accent : theme.border }]}
    >
      <Text style={{ color: localChat.provider === id ? theme.accent : theme.text }}>{label}</Text>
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

  const input = (value: string, onChange: (v: string) => void, extra?: { multiline?: boolean; placeholder?: string; secret?: boolean }) => (
    <TextInput
      value={value}
      onChangeText={onChange}
      secureTextEntry={extra?.secret === true}
      autoCapitalize={extra?.secret ? 'none' : undefined}
      autoCorrect={extra?.secret ? false : undefined}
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
        ci-dessus. Mode d’emploi : docs/assistant-ia.md.
        {gateway.enabled ? '' : ' (actuellement désactivée.)'}
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>IA utilisée par l’Assistant</Text>
      <View style={s.row}>
        {(
          [
            [false, 'IA locale (Murphy)'],
            [true, 'Gemini (clé API)'],
          ] as [boolean, string][]
        ).map(([active, label]) => (
          <Pressable
            key={label}
            onPress={() => {
              setModels(null);
              setStatus(null);
              void saveGemini({ active });
            }}
            style={[s.modeButton, { borderColor: geminiActive === active ? theme.accent : theme.border }]}
            accessibilityRole="button"
            accessibilityState={{ selected: geminiActive === active }}
          >
            <Text style={{ color: geminiActive === active ? theme.accent : theme.text }}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Les réglages de l’IA locale et ceux de Gemini sont mémorisés séparément : tu peux passer de l’un à l’autre sans retaper l’URL de Murphy.
        La clé Gemini reste sur cet appareil (jamais dans le coffre, donc jamais synchronisée) ; à saisir une fois par appareil.
      </Text>

      {geminiActive ? (
        <GeminiFields gemini={gemini} save={(patch) => void saveGemini(patch)} theme={theme} input={input} models={models} />
      ) : (
        <>
      <Text style={[s.label, { color: theme.textMuted }]}>Fournisseur</Text>
      <View style={s.row}>
        {providerBtn('ollama', 'Ollama')}
        {providerBtn('openai', 'OpenAI / LM Studio')}
      </View>

      <Text style={[s.label, { color: theme.textMuted }]}>URL</Text>
      {input(localChat.baseUrl, (baseUrl) => save({ baseUrl }), {
        placeholder: localChat.provider === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234',
      })}
      <Text style={[s.hint, { color: theme.textMuted }]}>
        {localChat.provider === 'ollama'
          ? 'Sur ce PC : http://127.0.0.1:11434. Sur un téléphone, mets l’IP du PC (ex. http://192.168.1.26:11434) et lance Ollama avec OLLAMA_HOST=0.0.0.0 et OLLAMA_ORIGINS=*.'
          : 'LM Studio : démarre le serveur local (souvent le port 1234) et active CORS si besoin. L’URL peut se terminer par /v1.'}
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>Modèle</Text>
      {input(localChat.model, (model) => save({ model }), { placeholder: 'qwen3:8b' })}
      {models && models.length > 0 && (
        <View style={s.row}>
          {models.slice(0, 16).map((name) => (
            <Pressable
              key={name}
              onPress={() => save({ model: name })}
              style={[s.modeButton, { borderColor: localChat.model === name ? theme.accent : theme.border }]}
            >
              <Text style={{ color: localChat.model === name ? theme.accent : theme.text, fontSize: 12 }}>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {localChat.provider === 'openai' ? (
        <>
          <Text style={[s.label, { color: theme.textMuted }]}>Clé API (optionnelle, LM Studio n’en a généralement pas besoin)</Text>
          {input(localChat.apiKey ?? '', (apiKey) => save({ apiKey: apiKey || undefined }), { placeholder: 'sk-…' })}
        </>
      ) : null}
        </>
      )}

      <Text style={[s.label, { color: theme.textMuted }]}>Nom de l’IA</Text>
      {input(chat.name, (name) => save({ name }), { placeholder: 'Assistant' })}

      <Text style={[s.label, { color: theme.textMuted }]}>Prompt système / personnalité</Text>
      {input(chat.systemPrompt, (systemPrompt) => save({ systemPrompt }), { multiline: true })}

      <SettingsToggle
        label="Joindre la note ouverte par défaut"
        value={chat.includeCurrentNote}
        onChange={(includeCurrentNote) => save({ includeCurrentNote })}
        theme={theme}
      />

      <SampleSlider
        label="Température"
        value={chat.temperature}
        min={AI_TEMPERATURE_MIN}
        max={AI_TEMPERATURE_MAX}
        step={AI_TEMPERATURE_STEP}
        placeholder={AI_TEMPERATURE_SLIDER_PLACEHOLDER}
        hint="Plus haute = plus inventive. « Par défaut » laisse le réglage du serveur."
        onChange={(temperature) => save({ temperature })}
        theme={theme}
      />
      <SampleSlider
        label="Pénalité de répétition"
        value={chat.repeatPenalty}
        min={AI_REPEAT_PENALTY_MIN}
        max={AI_REPEAT_PENALTY_MAX}
        step={AI_REPEAT_PENALTY_STEP}
        placeholder={AI_REPEAT_PENALTY_SLIDER_PLACEHOLDER}
        hint={
          localChat.provider === 'openai'
            ? 'Au-dessus de 1 = moins de répétitions. Côté OpenAI / LM Studio, envoyée comme frequency_penalty (valeur − 1) : l’API n’a pas de repeat_penalty. « Par défaut » laisse le réglage du serveur.'
            : 'Au-dessus de 1 = moins de répétitions. « Par défaut » laisse le réglage du serveur.'
        }
        onChange={(repeatPenalty) => save({ repeatPenalty })}
        theme={theme}
      />

      <Text style={[s.label, { color: theme.textMuted }]}>Limite d’appels d’outils par message</Text>
      <View style={[s.row, { alignItems: 'center' }]}>
        {AI_MAX_TOOL_CALLS_PRESETS.map((preset) => {
          const selected = activeMaxToolCalls === preset;
          return (
            <Pressable
              key={preset}
              onPress={() => {
                setMaxToolCallsDraft(null);
                save({ maxToolCalls: preset });
              }}
              style={[s.modeButton, { borderColor: selected ? theme.accent : theme.border }]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text style={{ color: selected ? theme.accent : theme.text }}>{preset}</Text>
            </Pressable>
          );
        })}
        <TextInput
          value={maxToolCallsDraft ?? String(activeMaxToolCalls)}
          onChangeText={(raw) => {
            const digits = raw.replace(/[^0-9]/g, '');
            setMaxToolCallsDraft(digits);
            const parsed = Number(digits);
            if (digits && parsed >= AI_MAX_TOOL_CALLS_MIN && parsed <= AI_MAX_TOOL_CALLS_MAX) {
              save({ maxToolCalls: parsed });
            }
          }}
          onBlur={() => {
            if (maxToolCallsDraft !== null) {
              const clamped = normalizeAiMaxToolCalls(Number(maxToolCallsDraft));
              if (clamped !== undefined) save({ maxToolCalls: clamped });
              setMaxToolCallsDraft(null);
            }
          }}
          keyboardType="number-pad"
          placeholder={String(activeMaxToolCalls)}
          placeholderTextColor={theme.textMuted}
          accessibilityLabel="Limite d’appels d’outils par message (4 à 50)"
          style={[s.input, { color: theme.text, borderColor: theme.border, width: 64, flex: 0, textAlign: 'center' }]}
        />
      </View>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Plus élevé = l’IA peut lire davantage de notes en un seul message (recommandé pour les modèles puissants). Valeur entre {AI_MAX_TOOL_CALLS_MIN} et {AI_MAX_TOOL_CALLS_MAX}.
      </Text>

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
      {AI_SOURCES.map((source) => (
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
        interroger les liens entre tes notes (vue graphique) pour répondre en citant ses sources. Les notes et dossiers verrouillés 🔒 restent invisibles,
        liens compris.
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
        onValueChange={(next) => onChange(snapAiSample(next, min, max, step))}
        minimumTrackTintColor={theme.accent}
        maximumTrackTintColor={theme.border}
        thumbTintColor={theme.accent}
      />
      <Text style={[s.hint, { color: theme.textMuted }]}>{hint}</Text>
    </View>
  );
}

// Champs propres à Gemini (clé, modèle). Le profil est stocké à part, sur l’appareil.
function GeminiFields({
  gemini,
  save,
  theme,
  input,
  models,
}: {
  gemini: AiGeminiProfile;
  save: (patch: Partial<AiGeminiProfile>) => void;
  theme: Theme;
  input: (value: string, onChange: (v: string) => void, extra?: { multiline?: boolean; placeholder?: string; secret?: boolean }) => ReactElement;
  models: string[] | null;
}) {
  return (
    <>
      <Text style={[s.label, { color: theme.textMuted }]}>Clé API Gemini (Google AI Studio)</Text>
      {input(gemini.apiKey, (apiKey) => save({ apiKey }), { placeholder: 'Clé API Google AI Studio', secret: true })}
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Crée une clé sur aistudio.google.com (Get API key). Elle est masquée et conservée uniquement sur cet appareil.
        {gemini.apiKey ? '' : ' Aucune clé enregistrée pour l’instant.'}
      </Text>

      <Text style={[s.label, { color: theme.textMuted }]}>Modèle Gemini</Text>
      {input(gemini.model, (model) => save({ model }), { placeholder: 'gemini-3.8-flash' })}
      {models && models.length > 0 && (
        <View style={s.row}>
          {models.slice(0, 24).map((name) => (
            <Pressable
              key={name}
              onPress={() => save({ model: name })}
              style={[s.modeButton, { borderColor: gemini.model === name ? theme.accent : theme.border }]}
            >
              <Text style={{ color: gemini.model === name ? theme.accent : theme.text, fontSize: 12 }}>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Text style={[s.hint, { color: theme.textMuted }]}>
        « Lister les modèles » affiche ceux que ta clé peut utiliser. Gemini peut appeler les outils du coffre, comme l’IA locale, et lire les images jointes.
      </Text>
    </>
  );
}
