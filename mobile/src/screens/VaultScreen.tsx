import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { verifyGeminiApiKey } from '../agent/geminiClient';
import { resolveBackendApiUrl } from '../config/env';
import { maskKeyPreview } from '../security/redaction';
import { validateSandboxUrl } from '../security/urlValidator';
import {
  clearAllVaultSecrets,
  isBiometricSupported,
  saveVaultField,
  type VaultSettings,
} from '../security/vault';
import { theme } from '../theme';
import { deleteCloudAccount } from '../workspace/cloudDriver';

interface Props {
  settings: VaultSettings;
  onReloadSettings: () => Promise<void>;
  onCloudAuthChanged: () => Promise<void>;
  onOpenAuthModal: () => void;
}

const MODEL_PRESETS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];

export function VaultScreen({
  settings,
  onReloadSettings,
  onCloudAuthChanged,
  onOpenAuthModal,
}: Props) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelInput, setModelInput] = useState(settings.geminiModel);
  const [customUrlInput, setCustomUrlInput] = useState(settings.sandboxUrl);
  const [showAdvancedServer, setShowAdvancedServer] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);

  const handleSaveApiKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setNotice({ kind: 'error', text: 'Paste a valid Gemini API key first.' });
      return;
    }
    try {
      await saveVaultField('geminiApiKey', trimmed);
      setApiKeyInput('');
      await onReloadSettings();
      setNotice({
        kind: 'success',
        text:
          Platform.OS === 'web'
            ? 'Gemini API key stored in session memory (Android/iOS uses Keystore/Keychain).'
            : 'Gemini API key stored in hardware Keystore / Keychain.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save key',
      });
    }
  };

  const handleVerifyKey = async () => {
    const keyToTest = apiKeyInput.trim() || settings.geminiApiKey;
    if (!keyToTest) {
      setNotice({ kind: 'error', text: 'Enter or save a Gemini API key to verify.' });
      return;
    }
    setTestingKey(true);
    setNotice(null);
    const res = await verifyGeminiApiKey(keyToTest);
    setTestingKey(false);
    if (res.ok) {
      setNotice({
        kind: 'success',
        text: `Gemini key verified successfully (${res.modelCount}+ models reachable).`,
      });
    } else {
      setNotice({ kind: 'error', text: `Key check failed: ${res.error ?? 'Unknown error'}` });
    }
  };

  const handleSaveModel = async (modelName: string) => {
    const trimmed = modelName.trim();
    if (!trimmed) return;
    setModelInput(trimmed);
    await saveVaultField('geminiModel', trimmed);
    await onReloadSettings();
  };

  const handleToggleAllowInsecure = async (val: boolean) => {
    await saveVaultField('allowInsecureDev', val ? 'true' : 'false');
    await onReloadSettings();
  };

  const handleToggleBiometric = async (val: boolean) => {
    if (val) {
      const supported = await isBiometricSupported();
      if (!supported) {
        setNotice({
          kind: 'error',
          text: 'Biometrics unavailable: enroll Face ID, Touch ID, or Fingerprint in device settings.',
        });
        return;
      }
    }
    await saveVaultField('biometricLock', val ? 'true' : 'false');
    await onReloadSettings();
  };

  const handleToggleWriteApproval = async (val: boolean) => {
    await saveVaultField('requireWriteApproval', val ? 'true' : 'false');
    await onReloadSettings();
  };

  const handleSaveCustomServer = async () => {
    const trimmed = customUrlInput.trim();
    if (!trimmed) {
      await saveVaultField('sandboxUrl', '');
      await onReloadSettings();
      setNotice({ kind: 'success', text: 'Reverted to default Antigravity cloud server.' });
      return;
    }
    const check = validateSandboxUrl(trimmed, settings.allowInsecureDev);
    if (!check.valid || !check.normalized) {
      setNotice({ kind: 'error', text: check.error || 'Invalid server URL' });
      return;
    }
    await saveVaultField('sandboxUrl', check.normalized);
    await onReloadSettings();
    setNotice({ kind: 'success', text: `Custom server saved: ${check.normalized}` });
  };

  const handleSignOutCloud = async () => {
    await saveVaultField('sandboxToken', '');
    await onReloadSettings();
    await onCloudAuthChanged();
    setNotice({ kind: 'success', text: 'Signed out.' });
  };

  const handleDeleteCloudAccount = async () => {
    if (!settings.sandboxUrl || !settings.sandboxToken) return;
    setDeletingAccount(true);
    setNotice(null);
    try {
      await deleteCloudAccount(settings.sandboxUrl, settings.sandboxToken);
      await clearAllVaultSecrets();
      await onReloadSettings();
      await onCloudAuthChanged();
      setConfirmDeleteAccount(false);
      setNotice({
        kind: 'success',
        text: 'Account, cloud projects, and stored credentials permanently deleted.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete cloud account',
      });
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleWipeVault = async () => {
    await clearAllVaultSecrets();
    await onReloadSettings();
    await onCloudAuthChanged();
    setConfirmWipe(false);
    setNotice({ kind: 'success', text: 'All stored secrets wiped from vault.' });
  };

  const resolvedEndpoint = resolveBackendApiUrl(settings.sandboxUrl);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {notice ? (
        <View
          style={[
            styles.noticeBox,
            notice.kind === 'error' ? styles.noticeError : styles.noticeSuccess,
          ]}
        >
          <Text style={notice.kind === 'error' ? styles.noticeErrorText : styles.noticeSuccessText}>
            {notice.text}
          </Text>
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="person-circle-outline" size={19} color={theme.success} />
          <Text style={styles.cardTitle}>Account</Text>
        </View>
        {settings.sandboxToken ? (
          <View style={{ gap: 8 }}>
            <View style={styles.connectedBox}>
              <Text style={styles.connectedText}>
                Signed in as {settings.sandboxUsername || 'User'}
              </Text>
              <TouchableOpacity style={styles.dangerOutlineBtn} onPress={() => void handleSignOutCloud()}>
                <Text style={styles.dangerOutlineText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
            {confirmDeleteAccount ? (
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { flex: 1, alignItems: 'center' }]}
                  onPress={() => setConfirmDeleteAccount(false)}
                  disabled={deletingAccount}
                >
                  <Text style={styles.secondaryBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.wipeBtn, { flex: 1, marginTop: 0 }]}
                  onPress={() => void handleDeleteCloudAccount()}
                  disabled={deletingAccount}
                >
                  <Text style={styles.wipeBtnText}>
                    {deletingAccount ? 'Deleting...' : 'Confirm Delete Account'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.wipeBtn}
                onPress={() => setConfirmDeleteAccount(true)}
              >
                <Text style={styles.wipeBtnText}>Delete Account & All Cloud Data</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
            <Text style={styles.cardDesc}>
              Sign in with your Gmail or Mobile Number to sync projects and run code in isolated cloud sandboxes.
            </Text>
            <TouchableOpacity style={[styles.saveBtn, { alignItems: 'center' }]} onPress={onOpenAuthModal}>
              <Text style={styles.saveBtnText}>Sign Up / Log In with Gmail or Mobile</Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="key" size={18} color={theme.accent} />
          <Text style={styles.cardTitle}>Gemini BYOK Key Vault</Text>
        </View>
        <Text style={styles.cardDesc}>
          {Platform.OS === 'web'
            ? 'Web Preview stores keys in session memory only. Android & iOS builds store keys in hardware Keystore / Keychain.'
            : 'Stored strictly in Android Keystore / iOS Keychain (never synced to backups, never sent to the sandbox server).'}
        </Text>
        <Text style={styles.statusLine}>
          Status:{' '}
          {settings.geminiApiKey
            ? `Saved (${maskKeyPreview(settings.geminiApiKey)})`
            : 'Not configured'}
        </Text>
        <View style={styles.row}>
          <TextInput
            style={styles.input}
            value={apiKeyInput}
            onChangeText={setApiKeyInput}
            placeholder="Paste Gemini API key (AIza...)"
            placeholderTextColor={theme.textMuted}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity style={styles.saveBtn} onPress={() => void handleSaveApiKey()}>
            <Text style={styles.saveBtnText}>Save</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => void handleVerifyKey()}
            disabled={testingKey}
          >
            {testingKey ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Text style={styles.secondaryBtnText}>Verify</Text>
            )}
          </TouchableOpacity>
        </View>

        <Text style={styles.subLabel}>Model</Text>
        <View style={styles.presetRow}>
          {MODEL_PRESETS.map((m) => (
            <TouchableOpacity
              key={m}
              style={[styles.presetChip, settings.geminiModel === m && styles.presetActive]}
              onPress={() => void handleSaveModel(m)}
            >
              <Text style={styles.presetText}>{m}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.row}>
          <TextInput
            style={styles.input}
            value={modelInput}
            onChangeText={setModelInput}
            placeholder="Custom model id"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => void handleSaveModel(modelInput)}>
            <Text style={styles.secondaryBtnText}>Set</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="shield-checkmark" size={18} color={theme.warning} />
          <Text style={styles.cardTitle}>Security Controls</Text>
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchInfo}>
            <Text style={styles.switchTitle}>Biometric App & Action Lock</Text>
            <Text style={styles.switchSub}>Require Face ID / Fingerprint on launch and sensitive actions</Text>
          </View>
          <Switch value={settings.biometricLock} onValueChange={(v) => void handleToggleBiometric(v)} />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchInfo}>
            <Text style={styles.switchTitle}>Confirm AI File Writes</Text>
            <Text style={styles.switchSub}>Prompt before the agent writes or patches any file</Text>
          </View>
          <Switch
            value={settings.requireWriteApproval}
            onValueChange={(v) => void handleToggleWriteApproval(v)}
          />
        </View>

        {confirmWipe ? (
          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.secondaryBtn, { flex: 1, alignItems: 'center' }]}
              onPress={() => setConfirmWipe(false)}
            >
              <Text style={styles.secondaryBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.wipeBtn, { flex: 1, marginTop: 0 }]}
              onPress={() => void handleWipeVault()}
            >
              <Text style={styles.wipeBtnText}>Confirm Wipe</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={styles.wipeBtn} onPress={() => setConfirmWipe(true)}>
            <Text style={styles.wipeBtnText}>Wipe All Stored Credentials</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Ionicons name="lock-closed-outline" size={18} color={theme.success} />
          <Text style={styles.cardTitle}>Privacy Guarantee</Text>
        </View>
        <Text style={styles.cardDesc}>
          • Zero third-party analytics, ads, or crash trackers.{'\n'}
          • Your Gemini API key stays in hardware Keystore/Keychain and is sent only to Google Gemini over HTTPS.{'\n'}
          • Android backups (`allowBackup`) and external storage permissions are disabled.{'\n'}
          • You can permanently delete your cloud account and all workspace files above at any time.
        </Text>
      </View>

      <View style={styles.card}>
        <TouchableOpacity
          style={styles.advancedToggle}
          onPress={() => setShowAdvancedServer((v) => !v)}
        >
          <View style={styles.cardHeader}>
            <Ionicons name="server-outline" size={16} color={theme.textMuted} />
            <Text style={styles.advancedTitle}>Advanced: Self-Hosted Server</Text>
          </View>
          <Ionicons
            name={showAdvancedServer ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={theme.textMuted}
          />
        </TouchableOpacity>

        {showAdvancedServer ? (
          <View style={{ gap: 10, marginTop: 4 }}>
            <Text style={styles.cardDesc}>
              Active endpoint: {resolvedEndpoint.url ?? 'Not set (On-Device mode)'}
            </Text>
            <View style={styles.row}>
              <TextInput
                style={styles.input}
                value={customUrlInput}
                onChangeText={setCustomUrlInput}
                placeholder="https://sandbox.yourdomain.com"
                placeholderTextColor={theme.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => void handleSaveCustomServer()}
              >
                <Text style={styles.secondaryBtnText}>Apply</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.switchRow}>
              <View style={styles.switchInfo}>
                <Text style={styles.switchTitle}>Allow Local Dev HTTP</Text>
                <Text style={styles.switchSub}>Permits plain HTTP only for localhost / 10.0.2.2 / LAN IPs</Text>
              </View>
              <Switch
                value={settings.allowInsecureDev}
                onValueChange={(v) => void handleToggleAllowInsecure(v)}
              />
            </View>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 14, gap: 14, paddingBottom: 32 },
  noticeBox: { borderRadius: 10, padding: 12, borderWidth: 1 },
  noticeError: { backgroundColor: theme.dangerSoft, borderColor: theme.danger },
  noticeSuccess: { backgroundColor: theme.successSoft, borderColor: theme.success },
  noticeErrorText: { color: theme.danger, fontSize: 12, fontWeight: '600' },
  noticeSuccessText: { color: theme.success, fontSize: 12, fontWeight: '600' },
  card: {
    backgroundColor: theme.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 14,
    gap: 10,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { color: theme.text, fontSize: 15, fontWeight: '700' },
  cardDesc: { color: theme.textMuted, fontSize: 12, lineHeight: 18 },
  statusLine: { color: theme.success, fontSize: 12, fontWeight: '600' },
  subLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '600', marginTop: 4 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.text,
    fontSize: 13,
  },
  saveBtn: {
    backgroundColor: theme.accent,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
  },
  saveBtnText: { color: '#06101D', fontWeight: '700', fontSize: 13 },
  secondaryBtn: {
    backgroundColor: theme.surfaceElevated,
    borderWidth: 1,
    borderColor: theme.accent,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
  },
  secondaryBtnText: { color: theme.accent, fontWeight: '700', fontSize: 13 },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  presetActive: { borderColor: theme.accent, backgroundColor: theme.accentSoft },
  presetText: { color: theme.text, fontSize: 12, fontFamily: 'monospace' },
  connectedBox: {
    backgroundColor: theme.successSoft,
    borderWidth: 1,
    borderColor: theme.success,
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  connectedText: { color: theme.text, fontSize: 13, fontWeight: '600', flex: 1 },
  dangerOutlineBtn: {
    borderWidth: 1,
    borderColor: theme.danger,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  dangerOutlineText: { color: theme.danger, fontSize: 12, fontWeight: '700' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
  },
  switchInfo: { flex: 1 },
  switchTitle: { color: theme.text, fontSize: 13, fontWeight: '600' },
  switchSub: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  wipeBtn: {
    marginTop: 6,
    backgroundColor: theme.dangerSoft,
    borderWidth: 1,
    borderColor: theme.danger,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  wipeBtnText: { color: theme.danger, fontWeight: '700', fontSize: 13 },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  advancedTitle: { color: theme.textMuted, fontSize: 13, fontWeight: '600' },
});
