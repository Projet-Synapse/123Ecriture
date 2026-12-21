import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { lockingPath, normalizeLockedPaths } from '../../lib/ai/aiLock';
import {
  AI_ACTIONS,
  AI_JOURNAL_PATH,
  AI_PERMISSION_LABELS,
  generateAiToken,
  isVaultAllowedForAi,
  normalizeAiGateway,
  normalizeIpAddress,
  removeAlwaysAllowedFile,
  parseAiJournal,
  shouldBindLan,
  type AiGatewaySettings,
  type AiJournalEntry,
  type AiPermission,
} from '../../lib/ai/aiPolicy';
import type { AiPendingWriteRequest } from '../../lib/ai/aiWriteQueue';
import {
  AI_ACTIVITY_FILTERS,
  computeAiActivityStats,
  filterAiActivity,
  formatActivityDateTime,
  formatActivityTime,
  formatJournalProof,
  formatJournalToolLabel,
  inferJournalSource,
  type AiActivityFilter,
} from '../../lib/ai/aiActivity';
import { appendAiJournal } from '../../lib/ai/aiPolicy';
import { executeRendererWrite, rendererWriteQueue, subscribeAiJournal } from '../../lib/ai/aiVault';
import { getSharedVaultTree } from '../../lib/notes/useVaultTree';
import { sha256HexOfText } from '../../lib/sync/nativeSha256';
import { usePreferences } from '../../preferences/PreferencesContext';
import { SettingsToggle } from './SettingsToggle';
import { settingsStyles as s } from './settingsStyles';
import { VaultPicker, type Choice } from './TemplatesSection';

// ✒️ 123ECRITURE — components/settings/AiSection.tsx — 🤖 IA : passerelle multi-coffres & verrous
//////////////////////////////////////////////////////////////////////////////
//
// Section « 🤖 IA / Passerelle » :
//   • Verrouillage par dossier / fichier (lib/ai/aiLock.ts).
//   • Activation de la passerelle IA + autorisation coffre par coffre.
//   • Permissions fines par action (Interdit / Demander / Toujours autoriser).
//   • File d'attente de confirmation des écritures (Accepter / Refuser).
//   • Jeton Bearer (SHA-256) + pont réseau local sécurisé (ex. Murphy :
//     IP autorisées + URL à copier).
//   • Journal local des actions de l'IA.
//
//////////////////////////////////////////////////////////////////////////////

function useVaultEntries(): Choice[] | null {
  const [entries, setEntries] = useState<Choice[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (typeof window === 'undefined' || !window.vault?.listTree) {
        setEntries([]);
        return;
      }
      try {
        const tree = await getSharedVaultTree();
        const out: Choice[] = [];
        const walk = (items: VaultTreeNode[]) => {
          for (const item of items) {
            out.push({ value: item.relPath, label: item.type === 'folder' ? `📁 ${item.relPath}` : item.relPath });
            if (item.type === 'folder') walk(item.children ?? []);
          }
        };
        walk(tree);
        if (!cancelled) setEntries(out);
      } catch {
        if (!cancelled) setEntries([]);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);
  return entries;
}

function useRegisteredVaults(): { vaults: VaultRegistryEntry[]; activeId: string | null } {
  const [vaults, setVaults] = useState<VaultRegistryEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const bridge = typeof window !== 'undefined' ? window.vaults : undefined;
    if (!bridge?.list) return;
    const load = async () => {
      try {
        const [list, active] = await Promise.all([bridge.list(), bridge.getActive()]);
        if (!cancelled) {
          setVaults(Array.isArray(list) ? list : []);
          setActiveId(active ?? null);
        }
      } catch {
        if (!cancelled) {
          setVaults([]);
          setActiveId(null);
        }
      }
    };
    void load();
    const unsub = bridge.onChanged?.((list) => {
      if (!cancelled && Array.isArray(list)) setVaults(list);
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);
  return { vaults, activeId };
}

function usePendingWrites(): {
  pending: AiPendingWriteRequest[];
  feedback: string | null;
  approve: (id: string) => Promise<void>;
  reject: (id: string) => Promise<void>;
} {
  const [pending, setPending] = useState<AiPendingWriteRequest[]>(() => (typeof window !== 'undefined' && window.aiGateway ? [] : rendererWriteQueue.listPending()));
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (bridge) {
      bridge
        .listPending()
        .then((items) => !cancelled && setPending(items))
        .catch(() => !cancelled && setPending([]));
      const unsub = bridge.onPendingChanged((items) => {
        if (!cancelled) setPending(items);
      });
      return () => {
        cancelled = true;
        unsub();
      };
    }
    const unsub = rendererWriteQueue.subscribe((items) => {
      if (!cancelled) setPending(items);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const approve = async (id: string) => {
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (bridge) {
      const res = await bridge.approve(id);
      setFeedback(res.ok ? `✅ ${res.message}` : `⛔ ${res.message}`);
      return;
    }
    const res = await rendererWriteQueue.approve(id, (req) => executeRendererWrite(req.operation));
    setFeedback(res.ok ? `✅ ${res.message}` : `⛔ ${res.message}`);
  };

  const reject = async (id: string) => {
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (bridge) {
      const res = await bridge.reject(id);
      setFeedback(res.ok ? `✕ ${res.message}` : `⛔ ${res.message}`);
      return;
    }
    const res = rendererWriteQueue.reject(id);
    setFeedback(res.ok ? `✕ ${res.message}` : `⛔ ${res.message}`);
  };

  return { pending, feedback, approve, reject };
}

export function AiLockSection() {
  const { preferences, theme, setAiLockedPaths } = usePreferences();
  const locked = useMemo(() => normalizeLockedPaths(preferences.aiLockedPaths), [preferences.aiLockedPaths]);
  const entries = useVaultEntries();
  const addable = useMemo(() => (entries ?? []).filter((e) => !lockingPath(e.value, locked)), [entries, locked]);
  const known = useMemo(() => new Set((entries ?? []).map((e) => e.value.toLowerCase())), [entries]);

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>🔒 Verrouillé pour l’IA</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        L’IA ne peut ni voir, ni lire, ni chercher, ni modifier ces dossiers et fichiers. Un dossier verrouillé
        verrouille tout ce qu’il contient. Le verrou suit les renommages et déplacements, et se synchronise avec tes
        autres appareils. Raccourci : clic droit (ou appui long) sur un élément de l’explorateur.
      </Text>
      {locked.length === 0 && <Text style={[s.hint, { color: theme.textMuted }]}>Rien n’est verrouillé.</Text>}
      {locked.map((path) => (
        <View key={path} style={[s.row, { alignItems: 'center' }]}>
          <Text style={{ color: theme.text, flex: 1 }} numberOfLines={1}>
            🔒 {path}
            {entries && !known.has(path.toLowerCase()) ? (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}> (introuvable)</Text>
            ) : null}
          </Text>
          <Pressable
            onPress={() => void setAiLockedPaths(locked.filter((p) => p !== path))}
            accessibilityRole="button"
            accessibilityLabel={`Déverrouiller ${path}`}
            style={[s.modeButton, { borderColor: theme.border, paddingHorizontal: 10 }]}
          >
            <Text style={{ color: theme.text }}>🔓 Déverrouiller</Text>
          </Pressable>
        </View>
      ))}
      <Text style={[s.label, { color: theme.textMuted }]}>Verrouiller un dossier ou un fichier</Text>
      <View style={s.row}>
        <VaultPicker
          value=""
          choices={addable}
          placeholder={entries ? 'Choisir dans le coffre…' : 'Chargement…'}
          onSelect={(path) => {
            if (path) void setAiLockedPaths([...locked, path]);
          }}
        />
      </View>
    </View>
  );
}

//////// Passerelle : coffres, permissions, confirmations, LAN, jeton, journal ////////

function TriState({ value, onChange }: { value: AiPermission; onChange: (v: AiPermission) => void }) {
  const { theme } = usePreferences();
  return (
    <View style={[s.row, { gap: 4 }]}>
      {(['deny', 'ask', 'allow'] as AiPermission[]).map((p) => (
        <Pressable
          key={p}
          onPress={() => onChange(p)}
          accessibilityRole="button"
          accessibilityState={{ selected: value === p }}
          style={[
            s.modeButton,
            {
              borderColor: value === p ? theme.accent : theme.border,
              backgroundColor: value === p ? theme.accent : 'transparent',
              paddingHorizontal: 8,
            },
          ]}
        >
          <Text style={{ color: value === p ? '#fff' : theme.text, fontSize: 12 }}>{AI_PERMISSION_LABELS[p]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function useAiJournal(): { entries: AiJournalEntry[]; reload: () => void; clear: () => void } {
  const [entries, setEntries] = useState<AiJournalEntry[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (bridge?.listJournal) {
      bridge
        .listJournal()
        .then((list) => !cancelled && setEntries(Array.isArray(list) ? list : []))
        .catch(() => !cancelled && setEntries([]));
      return () => {
        cancelled = true;
      };
    }
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.readNote) return;
    vault
      .readNote(AI_JOURNAL_PATH)
      .then((text) => !cancelled && setEntries(parseAiJournal(text)))
      .catch(() => !cancelled && setEntries([]));
    return () => {
      cancelled = true;
    };
  }, [tick]);

  // Mise à jour en direct (IPC Desktop + abonnés Mobile/Web) sans recharger la page.
  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    const unsubs: (() => void)[] = [];
    if (bridge?.onJournalEntry) {
      unsubs.push(
        bridge.onJournalEntry((entry) => {
          setEntries((prev) => appendAiJournal(prev, entry));
        }),
      );
    } else {
      unsubs.push(
        subscribeAiJournal((entry) => {
          setEntries((prev) => appendAiJournal(prev, entry));
        }),
      );
    }
    if (bridge?.onJournalCleared) {
      unsubs.push(
        bridge.onJournalCleared(() => {
          setEntries([]);
        }),
      );
    }
    return () => {
      for (const fn of unsubs) fn();
    };
  }, []);

  const clear = () => {
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (bridge?.clearJournal) {
      void bridge.clearJournal().then(() => setEntries([]));
      return;
    }
    const vault = typeof window !== 'undefined' ? window.vault : undefined;
    if (!vault?.writeNote) return;
    void vault.writeNote(AI_JOURNAL_PATH, '[]').then(() => setEntries([]));
  };
  return { entries, reload: () => setTick((t) => t + 1), clear };
}

const WRITE_ACTION_LABELS: Record<AiPendingWriteRequest['action'], string> = {
  create: 'Créer',
  edit: 'Modifier',
  move: 'Déplacer / renommer',
  delete: 'Supprimer (corbeille)',
};

export function AiGatewaySection() {
  const { preferences, theme, setAiGateway } = usePreferences();
  const gateway = useMemo(() => normalizeAiGateway(preferences.aiGateway), [preferences.aiGateway]);
  const save = (patch: Partial<AiGatewaySettings>) => void setAiGateway({ ...gateway, ...patch });
  const entries = useVaultEntries();
  const { vaults, activeId } = useRegisteredVaults();
  const pendingWrites = usePendingWrites();
  const folderChoices = useMemo(
    () =>
      (entries ?? []).filter(
        (e) => e.label.startsWith('📁') && !gateway.allowedFolders.some((f) => f.toLowerCase() === e.value.toLowerCase()),
      ),
    [entries, gateway.allowedFolders],
  );

  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [ipInput, setIpInput] = useState('');
  const [ipError, setIpError] = useState<string | null>(null);
  const [gatewayUrls, setGatewayUrls] = useState<string[]>(['http://127.0.0.1:37123/mcp']);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const journal = useAiJournal();
  const [activityFilter, setActivityFilter] = useState<AiActivityFilter>('all');
  const activityStats = useMemo(() => computeAiActivityStats(journal.entries), [journal.entries]);
  const filteredActivity = useMemo(
    () => filterAiActivity(journal.entries, activityFilter),
    [journal.entries, activityFilter],
  );
  const lastActivity = journal.entries[0] ?? null;
  const isDesktop = typeof window !== 'undefined' && !!window.preferences;
  const lanActive = shouldBindLan(gateway);

  useEffect(() => {
    let cancelled = false;
    const bridge = typeof window !== 'undefined' ? window.aiGateway : undefined;
    if (!bridge?.status) return;
    bridge
      .status()
      .then((st) => {
        if (!cancelled && Array.isArray(st.localUrls) && st.localUrls.length > 0) {
          setGatewayUrls(st.localUrls);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gateway.enabled, gateway.lanEnabled, gateway.lanAllowedIps, gateway.tokenHash]);

  const createToken = () => {
    const token = generateAiToken();
    if (!token) {
      setTokenError('Pas de générateur aléatoire sûr ici : crée le jeton depuis l’app PC.');
      return;
    }
    setTokenError(null);
    setFreshToken(token);
    save({ tokenHash: sha256HexOfText(token), tokenHint: token.slice(-4), tokenCreatedAt: new Date().toISOString() });
  };
  const revokeToken = () => {
    setFreshToken(null);
    save({ tokenHash: undefined, tokenHint: undefined, tokenCreatedAt: undefined });
  };

  const toggleVaultAllowed = (vaultId: string) => {
    const wasAllowed = isVaultAllowedForAi(vaultId, activeId, gateway);
    const prevAllowed = gateway.allowedVaultIds ?? [];
    const prevExcluded = gateway.excludedVaultIds ?? [];
    if (wasAllowed) {
      const nextAllowed = prevAllowed.filter((id) => id !== vaultId);
      const nextExcluded = vaultId === activeId
        ? [...new Set([...prevExcluded, vaultId])]
        : prevExcluded;
      save({
        allowedVaultIds: nextAllowed,
        excludedVaultIds: nextExcluded.length > 0 ? nextExcluded : undefined,
      });
    } else {
      const nextExcluded = prevExcluded.filter((id) => id !== vaultId);
      const nextAllowed = vaultId === activeId
        ? prevAllowed
        : [...new Set([...prevAllowed, vaultId])];
      save({
        allowedVaultIds: nextAllowed,
        excludedVaultIds: nextExcluded.length > 0 ? nextExcluded : undefined,
      });
    }
  };

  const alwaysAllowedEntries = useMemo(() => {
    const map = gateway.alwaysAllowedFiles ?? {};
    const out: { vaultId: string; vaultLabel: string; path: string }[] = [];
    for (const [vId, paths] of Object.entries(map)) {
      const found = vaults.find((v) => v.id === vId);
      const vaultLabel = found?.name ?? (vId === 'default' ? 'Coffre actif' : vId);
      for (const p of paths) out.push({ vaultId: vId, vaultLabel, path: p });
    }
    return out;
  }, [gateway.alwaysAllowedFiles, vaults]);

  const addLanIp = () => {
    const norm = normalizeIpAddress(ipInput);
    if (!norm) {
      setIpError('Adresse IP invalide (ex. 192.168.1.45).');
      return;
    }
    const existing = gateway.lanAllowedIps ?? [];
    if (existing.includes(norm)) {
      setIpError('Cette adresse IP est déjà dans la liste.');
      return;
    }
    setIpError(null);
    setIpInput('');
    save({ lanAllowedIps: [...existing, norm] });
  };

  const copyText = (value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value);
      setCopiedUrl(value);
      setTimeout(() => setCopiedUrl((cur) => (cur === value ? null : cur)), 2000);
    }
  };

  const button = (label: string, onPress: () => void, a11y?: string) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={[s.modeButton, { borderColor: theme.border, paddingHorizontal: 10 }]}
    >
      <Text style={{ color: theme.text }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[s.cardTitle, { color: theme.text }]}>🤖 Passerelle IA (multi-coffres)</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Permet à ton Assistant intégré et aux IA configurées (ex. Murphy via MCP) d’accéder aux coffres autorisés
        ci-dessous. Les éléments verrouillés restent toujours inaccessibles.
        {isDesktop
          ? ' Serveur MCP actif tant que l’app PC est ouverte (jeton obligatoire).'
          : ' La passerelle réseau tourne sur l’app PC ; ces réglages sont partagés par la synchronisation.'}
      </Text>
      <SettingsToggle
        label="Activer la passerelle IA"
        value={gateway.enabled}
        onChange={(enabled) => save({ enabled })}
        theme={theme}
      />

      {/* Autorisation coffre par coffre */}
      <Text style={[s.label, { color: theme.textMuted }]}>Coffres autorisés pour l’IA</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Ton coffre actif est accessible par défaut à l’IA. Tu peux cocher d’autres coffres ou retirer le coffre actif si besoin.
      </Text>
      {vaults.length === 0 ? (
        <Text style={[s.hint, { color: theme.textMuted }]}>
          {isDesktop ? 'Aucun coffre enregistré.' : 'Sur mobile, seul le coffre ouvert est géré localement.'}
        </Text>
      ) : (
        vaults.map((v) => {
          const allowed = isVaultAllowedForAi(v.id, activeId, gateway);
          return (
            <SettingsToggle
              key={v.id}
              label={`${v.name}${v.id === activeId ? ' (actif)' : ''}`}
              value={allowed}
              onChange={() => toggleVaultAllowed(v.id)}
              theme={theme}
            />
          );
        })
      )}

      {alwaysAllowedEntries.length > 0 && (
        <>
          <Text style={[s.label, { color: theme.textMuted }]}>
            Fichiers toujours autorisés ({alwaysAllowedEntries.length})
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {alwaysAllowedEntries.map((item) => (
              <View key={`${item.vaultId}::${item.path}`} style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, borderColor: theme.border, backgroundColor: theme.background }}>
                <Text style={{ color: theme.text, fontSize: 12 }}>
                  ✅ {item.vaultLabel} / {item.path}
                </Text>
                <Pressable
                  onPress={() => void setAiGateway(removeAlwaysAllowedFile(gateway, item.vaultId, item.path))}
                  accessibilityRole="button"
                  accessibilityLabel={`Révoquer l’autorisation permanente pour ${item.path}`}
                  hitSlop={8}
                  style={{ marginLeft: 6 }}
                >
                  <Text style={{ color: theme.textMuted }}>✕</Text>
                </Pressable>
              </View>
            ))}
          </View>
        </>
      )}

      {/* File de confirmation des écritures */}
      <Text style={[s.label, { color: theme.textMuted }]}>
        Demandes d’écriture en attente ({pendingWrites.pending.length})
      </Text>
      {pendingWrites.feedback && (
        <Text style={[s.hint, { color: theme.text }]}>{pendingWrites.feedback}</Text>
      )}
      {pendingWrites.pending.length === 0 ? (
        <Text style={[s.hint, { color: theme.textMuted }]}>
          Aucune modification en attente. Lorsque les écritures sont sur « Demander », elles apparaissent ici pour validation.
        </Text>
      ) : (
        pendingWrites.pending.map((req) => (
          <View
            key={req.id}
            style={{
              borderWidth: 1,
              borderColor: theme.accent,
              borderRadius: 8,
              padding: 10,
              gap: 6,
            }}
          >
            <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
              ⏳ {WRITE_ACTION_LABELS[req.action]} · {req.vaultName} · {req.operation.path}
            </Text>
            {req.client ? (
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>Demandé par : {req.client}</Text>
            ) : null}
            <Text style={{ color: theme.text, fontFamily: 'monospace', fontSize: 12 }}>{req.preview}</Text>
            <View style={[s.row, { gap: 8 }]}>
              {button('✅ Accepter', () => void pendingWrites.approve(req.id), `Accepter ${req.operation.path}`)}
              {button('✕ Refuser', () => void pendingWrites.reject(req.id), `Refuser ${req.operation.path}`)}
            </View>
          </View>
        ))
      )}

      <Text style={[s.label, { color: theme.textMuted }]}>Autorisations</Text>
      {AI_ACTIONS.map((a) => (
        <View key={a.id} style={[s.row, { alignItems: 'center', flexWrap: 'wrap' }]}>
          <Text style={{ color: theme.text, flex: 1, minWidth: 180 }}>{a.label}</Text>
          <TriState
            value={gateway.permissions[a.id]}
            onChange={(v) => save({ permissions: { ...gateway.permissions, [a.id]: v } })}
          />
        </View>
      ))}

      <Text style={[s.label, { color: theme.textMuted }]}>Dossiers autorisés (coffre actif)</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        {gateway.allowedFolders.length === 0
          ? 'Aucun : tout le coffre (sauf le verrouillé). Ajoute un dossier pour limiter l’IA à ces dossiers.'
          : 'L’IA ne voit que ces dossiers (et leurs sous-dossiers), moins le verrouillé.'}
      </Text>
      {gateway.allowedFolders.map((f) => (
        <View key={f} style={[s.row, { alignItems: 'center' }]}>
          <Text style={{ color: theme.text, flex: 1 }} numberOfLines={1}>
            📁 {f}
          </Text>
          {button('✕ Retirer', () => save({ allowedFolders: gateway.allowedFolders.filter((x) => x !== f) }), `Retirer ${f}`)}
        </View>
      ))}
      <View style={s.row}>
        <VaultPicker
          value=""
          choices={folderChoices}
          placeholder={entries ? 'Ajouter un dossier autorisé…' : 'Chargement…'}
          onSelect={(path) => {
            if (path) save({ allowedFolders: [...gateway.allowedFolders, path] });
          }}
        />
      </View>

      {/* Pont réseau local sécurisé (Murphy) */}
      <Text style={[s.label, { color: theme.textMuted }]}>Réseau local sécurisé (ex. Murphy)</Text>
      <SettingsToggle
        label="Autoriser l’accès réseau local (ex. Murphy)"
        value={gateway.lanEnabled === true}
        onChange={(lanEnabled) => save({ lanEnabled })}
        theme={theme}
      />
      <Text style={[s.hint, { color: theme.textMuted }]}>
        Désactivé par défaut (écoute uniquement sur 127.0.0.1). Pour ouvrir le pont sur le réseau local, un jeton actif
        ET au moins une adresse IP autorisée (ex. 192.168.1.45) sont obligatoires. 127.0.0.1 et ::1 restent toujours autorisées.
      </Text>
      {gateway.lanEnabled && !gateway.tokenHash && (
        <Text style={[s.hint, { color: theme.danger }]}>
          ⚠️ Génère un jeton d’accès ci-dessous pour activer l’écoute réseau local.
        </Text>
      )}
      {gateway.lanEnabled && (gateway.lanAllowedIps?.length ?? 0) === 0 && (
        <Text style={[s.hint, { color: theme.danger }]}>
          ⚠️ Ajoute au moins une adresse IP autorisée (ex. 192.168.1.45) pour ouvrir l’accès réseau local.
        </Text>
      )}
      {(gateway.lanAllowedIps ?? []).map((ip) => (
        <View key={ip} style={[s.row, { alignItems: 'center' }]}>
          <Text style={{ color: theme.text, flex: 1, fontFamily: 'monospace', fontSize: 13 }}>🌐 {ip}</Text>
          {button(
            '✕ Retirer',
            () => save({ lanAllowedIps: (gateway.lanAllowedIps ?? []).filter((x) => x !== ip) }),
            `Retirer ${ip}`,
          )}
        </View>
      ))}
      <View style={[s.row, { alignItems: 'center', gap: 8 }]}>
        <TextInput
          value={ipInput}
          onChangeText={(t) => {
            setIpInput(t);
            if (ipError) setIpError(null);
          }}
          placeholder="Ajouter une IP (ex. 192.168.1.45)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            color: theme.text,
            fontSize: 13,
          }}
        />
        {button('+ Ajouter IP', addLanIp)}
      </View>
      {ipError && <Text style={[s.hint, { color: theme.danger }]}>{ipError}</Text>}

      {isDesktop && (
        <View style={{ gap: 4, borderWidth: 1, borderColor: theme.border, borderRadius: 8, padding: 8 }}>
          <Text style={[s.hint, { color: theme.textMuted }]}>
            {lanActive
              ? 'URL(s) MCP à copier dans Open WebUI / Murphy (Header Authorization: Bearer <jeton>) :'
              : 'URL MCP locale (ce PC uniquement) :'}
          </Text>
          {gatewayUrls.map((url) => (
            <View key={url} style={[s.row, { alignItems: 'center', gap: 8 }]}>
              <Text selectable style={{ color: theme.text, fontFamily: 'monospace', fontSize: 12, flex: 1 }}>
                {url}
              </Text>
              {typeof navigator !== 'undefined' && navigator.clipboard
                ? button(copiedUrl === url ? '✅ Copié' : '📋 Copier', () => copyText(url), `Copier ${url}`)
                : null}
            </View>
          ))}
        </View>
      )}

      <Text style={[s.label, { color: theme.textMuted }]}>Jeton d’accès</Text>
      <Text style={[s.hint, { color: theme.textMuted }]}>
        {gateway.tokenHash
          ? `Jeton actif (…${gateway.tokenHint ?? ''}${gateway.tokenCreatedAt ? `, créé le ${new Date(gateway.tokenCreatedAt).toLocaleString('fr-FR')}` : ''}). Le révoquer coupe immédiatement l’accès.`
          : 'Aucun jeton : aucune IA externe ne peut se connecter.'}
      </Text>
      {freshToken && (
        <View style={{ gap: 4, borderWidth: 1, borderColor: theme.accent, borderRadius: 8, padding: 8 }}>
          <Text style={[s.hint, { color: theme.text }]}>
            Copie ce jeton maintenant, il ne sera plus affiché (seule son empreinte est enregistrée) :
          </Text>
          <Text selectable style={{ color: theme.text, fontFamily: 'monospace', fontSize: 12 }}>
            {freshToken}
          </Text>
          {typeof navigator !== 'undefined' && navigator.clipboard
            ? button('📋 Copier', () => copyText(freshToken))
            : null}
        </View>
      )}
      {tokenError && <Text style={[s.hint, { color: theme.danger }]}>{tokenError}</Text>}
      <View style={s.row}>
        {button(gateway.tokenHash ? '🔁 Générer un nouveau jeton' : '🔑 Générer un jeton', createToken)}
        {gateway.tokenHash ? button('⛔ Révoquer', revokeToken) : null}
      </View>

      <Text style={[s.label, { color: theme.textMuted }]}>Vérification d’activité réelle de l’IA</Text>

      {/* Bandeau d'état en direct */}
      <View
        style={{
          gap: 4,
          borderWidth: 1,
          borderColor: lastActivity ? theme.accent : theme.border,
          borderRadius: 8,
          padding: 10,
          backgroundColor: theme.surface,
        }}
      >
        {lastActivity ? (
          <>
            <Text style={{ color: theme.text, fontSize: 12, fontWeight: '600' }}>
              {lastActivity.decision === 'allow' ? '✅' : lastActivity.decision === 'ask' ? '⏳' : '⛔'} Dernière action vérifiée ·{' '}
              {formatActivityDateTime(lastActivity.at)}
            </Text>
            <Text style={{ color: theme.text, fontSize: 12 }}>
              {formatJournalToolLabel(lastActivity)}
              {lastActivity.vault ? ` · [${lastActivity.vault}]` : ''}
              {lastActivity.path ? ` · ${lastActivity.path}` : ''}
            </Text>
            <Text style={[s.hint, { color: theme.textMuted }]}>
              {formatJournalProof(lastActivity)}
              {typeof lastActivity.durationMs === 'number' ? ` (${lastActivity.durationMs} ms)` : ''}
            </Text>
          </>
        ) : (
          <Text style={[s.hint, { color: theme.textMuted }]}>
            Aucune activité réelle enregistrée — si une IA prétend avoir lu ou modifié tes coffres, elle n’a exécuté aucun outil.
          </Text>
        )}
      </View>

      {/* Compteurs synthétiques */}
      <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
        {[
          { label: 'Total vérifié', value: activityStats.total },
          { label: 'Lectures / rech.', value: activityStats.reads },
          { label: 'Écritures', value: activityStats.writes },
          { label: 'En attente', value: activityStats.pending },
          { label: 'Refus / erreurs', value: activityStats.issues },
        ].map((stat) => (
          <View
            key={stat.label}
            style={{
              borderWidth: 1,
              borderColor: theme.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
              minWidth: 92,
              backgroundColor: theme.surface,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>{stat.value}</Text>
            <Text style={{ color: theme.textMuted, fontSize: 11 }}>{stat.label}</Text>
          </View>
        ))}
      </View>

      {/* Filtres rapides + actions */}
      <View style={[s.row, { gap: 6, flexWrap: 'wrap', alignItems: 'center' }]}>
        {AI_ACTIVITY_FILTERS.map((f) => {
          const selected = activityFilter === f.id;
          return (
            <Pressable
              key={f.id}
              onPress={() => setActivityFilter(f.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={[
                s.modeButton,
                {
                  borderColor: selected ? theme.accent : theme.border,
                  backgroundColor: selected ? theme.accent : 'transparent',
                  paddingHorizontal: 10,
                },
              ]}
            >
              <Text style={{ color: selected ? '#fff' : theme.text, fontSize: 12 }}>{f.label}</Text>
            </Pressable>
          );
        })}
        {button('↻ Rafraîchir', journal.reload)}
        {journal.entries.length > 0 ? button('🗑 Effacer le journal', journal.clear) : null}
      </View>

      {/* Chronologie détaillée */}
      {filteredActivity.length === 0 && journal.entries.length > 0 ? (
        <Text style={[s.hint, { color: theme.textMuted }]}>Aucune entrée pour ce filtre.</Text>
      ) : null}
      {filteredActivity.slice(0, 100).map((e, i) => {
        const src = inferJournalSource(e);
        const sourceLabel = src === 'mcp' ? `MCP${e.client ? ` · ${e.client}` : ''}` : `Assistant${e.client ? ` · ${e.client}` : ''}`;
        const statusIcon = e.decision === 'allow' ? '✅' : e.decision === 'ask' ? '⏳' : '⛔';
        const proof = formatJournalProof(e);
        return (
          <View
            key={`${e.at}-${i}`}
            style={{
              gap: 2,
              borderWidth: 1,
              borderColor: theme.border,
              borderRadius: 6,
              paddingHorizontal: 8,
              paddingVertical: 6,
            }}
          >
            <Text style={{ color: theme.text, fontSize: 12 }} numberOfLines={2}>
              {statusIcon} {formatActivityTime(e.at)} · [{sourceLabel}] · {formatJournalToolLabel(e)}
              {e.vault ? ` · [${e.vault}]` : ''} · {e.path || '/'}
            </Text>
            {proof ? (
              <Text style={{ color: e.decision === 'deny' || e.decision === 'error' ? theme.danger : theme.textMuted, fontSize: 11 }} numberOfLines={2}>
                {proof}
                {typeof e.durationMs === 'number' ? ` · ${e.durationMs} ms` : ''}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
