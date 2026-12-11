import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AuthSetupModal } from './src/components/AuthSetupModal';
import { AgentScreen } from './src/screens/AgentScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { SandboxScreen } from './src/screens/SandboxScreen';
import { VaultScreen } from './src/screens/VaultScreen';
import { WorkspaceScreen } from './src/screens/WorkspaceScreen';
import {
  loadVaultSettings,
  verifyBiometricGate,
  type VaultSettings,
} from './src/security/vault';
import { theme } from './src/theme';
import type { ProjectSummary, WorkspaceDriver, WorkspaceMode } from './src/types';
import {
  CloudWorkspaceDriver,
  createCloudProject,
  deleteCloudProject,
  listCloudProjects,
} from './src/workspace/cloudDriver';
import {
  createLocalProject,
  deleteLocalProject,
  listLocalProjects,
  LocalWorkspaceDriver,
} from './src/workspace/localDriver';

type TabKey = 'agent' | 'code' | 'sandbox' | 'vault';

export default function App() {
  const { width } = useWindowDimensions();
  const isWide = width >= 900;

  const [tab, setTab] = useState<TabKey>('agent');
  const [splitMode, setSplitMode] = useState(true);
  const [rightPane, setRightPane] = useState<'agent' | 'sandbox'>('agent');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [skippedAuth, setSkippedAuth] = useState(false);

  const [booting, setBooting] = useState(true);
  const [locked, setLocked] = useState(false);
  const [settings, setSettings] = useState<VaultSettings>({
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-flash',
    sandboxUrl: '',
    sandboxToken: '',
    sandboxUsername: '',
    allowInsecureDev: false,
    biometricLock: false,
    requireWriteApproval: true,
  });

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectSummary | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [requestedFilePath, setRequestedFilePath] = useState<string | null>(null);
  const [externalPrompt, setExternalPrompt] = useState<{ id: number; text: string } | null>(null);

  const reloadSettings = useCallback(async () => {
    const loaded = await loadVaultSettings();
    setSettings(loaded);
    return loaded;
  }, []);

  const refreshProjects = useCallback(
    async (currentSettings?: VaultSettings) => {
      const cfg = currentSettings ?? settings;
      let local = await listLocalProjects();
      if (local.length === 0) {
        const starter = await createLocalProject('Starter Mobile App', 'node-ts');
        local = [starter];
      }

      let cloud: ProjectSummary[] = [];
      if (cfg.sandboxUrl && cfg.sandboxToken) {
        try {
          cloud = await listCloudProjects(cfg.sandboxUrl, cfg.sandboxToken);
        } catch {
          cloud = [];
        }
      }

      const merged = [...cloud, ...local];
      setProjects(merged);
      setActiveProject((prev) => {
        if (prev) {
          const match = merged.find((p) => p.id === prev.id && p.mode === prev.mode);
          if (match) return match;
        }
        return merged[0] ?? null;
      });
    },
    [settings]
  );

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const loaded = await reloadSettings();
        if (loaded.biometricLock) {
          setLocked(true);
          const ok = await verifyBiometricGate('Unlock Antigravity Mobile');
          setLocked(!ok);
        }
        await refreshProjects(loaded);
      } finally {
        setBooting(false);
      }
    };
    void bootstrap();
  }, []);

  const activeDriver = useMemo<WorkspaceDriver | null>(() => {
    if (!activeProject) return null;
    if (activeProject.mode === 'cloud') {
      if (!settings.sandboxUrl || !settings.sandboxToken) return null;
      return new CloudWorkspaceDriver(
        settings.sandboxUrl,
        settings.sandboxToken,
        activeProject.id
      );
    }
    return new LocalWorkspaceDriver(activeProject.id);
  }, [activeProject, settings.sandboxUrl, settings.sandboxToken]);

  const handleCreateProject = async (
    name: string,
    template: 'node-ts' | 'python' | 'blank',
    mode: WorkspaceMode
  ) => {
    const created =
      mode === 'cloud'
        ? await createCloudProject(settings.sandboxUrl, settings.sandboxToken, name, template)
        : await createLocalProject(name, template);
    await refreshProjects();
    setActiveProject(created);
  };

  const handleDeleteProject = async (project: ProjectSummary) => {
    if (project.mode === 'cloud') {
      await deleteCloudProject(settings.sandboxUrl, settings.sandboxToken, project.id);
    } else {
      await deleteLocalProject(project.id);
    }
    await refreshProjects();
  };

  const handleOpenFileFromAgent = (relPath: string) => {
    setRequestedFilePath(relPath);
    if (!isWide || !splitMode) {
      setTab('code');
    }
  };

  const handleAskAgentAboutFile = (relPath: string) => {
    setExternalPrompt({
      id: Date.now(),
      text: `Inspect ${relPath}, explain what it does, and suggest improvements or tests.`,
    });
    if (isWide && splitMode) {
      setRightPane('agent');
    } else {
      setTab('agent');
    }
  };

  const handleAuthenticated = async () => {
    const updated = await reloadSettings();
    await refreshProjects(updated);
  };

  if (booting) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.centerScreen}>
          <StatusBar style="light" />
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={styles.bootText}>Initializing Encrypted Vault...</Text>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  if (locked) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.centerScreen}>
          <StatusBar style="light" />
          <Ionicons name="lock-closed" size={44} color={theme.accent} />
          <Text style={styles.lockTitle}>Antigravity Mobile Locked</Text>
          <Text style={styles.lockSub}>Verify biometrics or device passcode to unlock your vault.</Text>
          <TouchableOpacity
            style={styles.unlockBtn}
            onPress={async () => {
              const ok = await verifyBiometricGate('Unlock Antigravity Mobile');
              if (ok) setLocked(false);
            }}
          >
            <Text style={styles.unlockText}>Unlock</Text>
          </TouchableOpacity>
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  const cloudConnected = Boolean(settings.sandboxUrl && settings.sandboxToken);
  const showSplitWorkbench = isWide && splitMode && tab !== 'vault';

  if (!cloudConnected && !skippedAuth) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={styles.root}>
          <StatusBar style="light" />
          <AuthScreen
            settings={settings}
            onAuthenticated={handleAuthenticated}
            onContinueOffline={() => setSkippedAuth(true)}
          />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <StatusBar style="light" />
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <Ionicons name="rocket" size={18} color={theme.accent} />
            <Text style={styles.brandText}>Antigravity</Text>
          </View>

          <View style={styles.headerRight}>
            {isWide ? (
              <TouchableOpacity
                style={[styles.pillBtn, splitMode && styles.pillBtnActive]}
                onPress={() => {
                  setSplitMode((v) => !v);
                  if (tab === 'vault') setTab('agent');
                }}
              >
                <Ionicons
                  name="browsers-outline"
                  size={13}
                  color={splitMode ? '#06101D' : theme.text}
                />
                <Text style={[styles.pillText, splitMode && styles.pillTextActive]}>
                  {splitMode ? 'PC Split IDE' : 'Tabs'}
                </Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={[styles.authBtn, cloudConnected && styles.authBtnConnected]}
              onPress={() => setShowAuthModal(true)}
            >
              <Ionicons
                name={cloudConnected ? 'person-circle' : 'log-in-outline'}
                size={14}
                color={cloudConnected ? theme.success : theme.accent}
              />
              <Text
                style={[styles.authBtnText, cloudConnected && styles.authBtnTextConnected]}
                numberOfLines={1}
              >
                {cloudConnected ? settings.sandboxUsername || 'Signed In' : 'Sign In'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.body}>
          {showSplitWorkbench ? (
            <View style={styles.splitContainer}>
              <View style={styles.leftPane}>
                <WorkspaceScreen
                  projects={projects}
                  activeProject={activeProject}
                  driver={activeDriver}
                  cloudConnected={cloudConnected}
                  refreshSignal={refreshSignal}
                  requestedFilePath={requestedFilePath}
                  onSelectProject={setActiveProject}
                  onCreateProject={handleCreateProject}
                  onDeleteProject={handleDeleteProject}
                  onAskAgentAboutFile={handleAskAgentAboutFile}
                  onOpenAuthModal={() => setShowAuthModal(true)}
                />
              </View>
              <View style={styles.rightPane}>
                <View style={styles.rightSwitchBar}>
                  <TouchableOpacity
                    style={[styles.rightTab, rightPane === 'agent' && styles.rightTabActive]}
                    onPress={() => setRightPane('agent')}
                  >
                    <Text
                      style={[
                        styles.rightTabText,
                        rightPane === 'agent' && styles.rightTabTextActive,
                      ]}
                    >
                      Agent
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rightTab, rightPane === 'sandbox' && styles.rightTabActive]}
                    onPress={() => setRightPane('sandbox')}
                  >
                    <Text
                      style={[
                        styles.rightTabText,
                        rightPane === 'sandbox' && styles.rightTabTextActive,
                      ]}
                    >
                      Terminal
                    </Text>
                  </TouchableOpacity>
                </View>
                {rightPane === 'agent' ? (
                  <AgentScreen
                    project={activeProject}
                    driver={activeDriver}
                    apiKey={settings.geminiApiKey}
                    model={settings.geminiModel}
                    biometricLock={settings.biometricLock}
                    requireWriteApproval={settings.requireWriteApproval}
                    externalPrompt={externalPrompt}
                    onOpenVault={() => setTab('vault')}
                    onOpenProjects={() => undefined}
                    onOpenFile={handleOpenFileFromAgent}
                    onWorkspaceMutated={() => setRefreshSignal((n) => n + 1)}
                  />
                ) : (
                  <SandboxScreen
                    project={activeProject}
                    driver={activeDriver}
                    biometricLock={settings.biometricLock}
                    onOpenAuthModal={() => setShowAuthModal(true)}
                    onWorkspaceMutated={() => setRefreshSignal((n) => n + 1)}
                  />
                )}
              </View>
            </View>
          ) : (
            <>
              {tab === 'agent' ? (
                <AgentScreen
                  project={activeProject}
                  driver={activeDriver}
                  apiKey={settings.geminiApiKey}
                  model={settings.geminiModel}
                  biometricLock={settings.biometricLock}
                  requireWriteApproval={settings.requireWriteApproval}
                  externalPrompt={externalPrompt}
                  onOpenVault={() => setTab('vault')}
                  onOpenProjects={() => setTab('code')}
                  onOpenFile={handleOpenFileFromAgent}
                  onWorkspaceMutated={() => setRefreshSignal((n) => n + 1)}
                />
              ) : null}

              {tab === 'code' ? (
                <WorkspaceScreen
                  projects={projects}
                  activeProject={activeProject}
                  driver={activeDriver}
                  cloudConnected={cloudConnected}
                  refreshSignal={refreshSignal}
                  requestedFilePath={requestedFilePath}
                  onSelectProject={setActiveProject}
                  onCreateProject={handleCreateProject}
                  onDeleteProject={handleDeleteProject}
                  onAskAgentAboutFile={handleAskAgentAboutFile}
                  onOpenAuthModal={() => setShowAuthModal(true)}
                />
              ) : null}

              {tab === 'sandbox' ? (
                <SandboxScreen
                  project={activeProject}
                  driver={activeDriver}
                  biometricLock={settings.biometricLock}
                  onOpenAuthModal={() => setShowAuthModal(true)}
                  onWorkspaceMutated={() => setRefreshSignal((n) => n + 1)}
                />
              ) : null}

              {tab === 'vault' ? (
                <VaultScreen
                  settings={settings}
                  onReloadSettings={async () => {
                    await reloadSettings();
                  }}
                  onCloudAuthChanged={async () => {
                    const updated = await loadVaultSettings();
                    await refreshProjects(updated);
                  }}
                  onOpenAuthModal={() => setShowAuthModal(true)}
                />
              ) : null}
            </>
          )}
        </View>

        <SafeAreaView style={styles.tabBar} edges={['bottom']}>
          {(
            [
              { key: 'agent', label: 'Agent', icon: 'sparkles' },
              { key: 'code', label: 'Code', icon: 'code-slash' },
              { key: 'sandbox', label: 'Sandbox', icon: 'terminal' },
              { key: 'vault', label: 'Vault', icon: 'shield' },
            ] as const
          ).map((item) => {
            const active = tab === item.key;
            return (
              <TouchableOpacity
                key={item.key}
                style={styles.tabItem}
                onPress={() => setTab(item.key)}
              >
                <Ionicons
                  name={item.icon}
                  size={20}
                  color={active ? theme.accent : theme.textMuted}
                />
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </SafeAreaView>

        <AuthSetupModal
          visible={showAuthModal}
          settings={settings}
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={handleAuthenticated}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  centerScreen: {
    flex: 1,
    backgroundColor: theme.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  bootText: { color: theme.textMuted, fontSize: 13 },
  lockTitle: { color: theme.text, fontSize: 20, fontWeight: '700' },
  lockSub: { color: theme.textMuted, fontSize: 13, textAlign: 'center' },
  unlockBtn: {
    backgroundColor: theme.accent,
    paddingHorizontal: 26,
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: 8,
  },
  unlockText: { color: '#06101D', fontWeight: '700', fontSize: 14 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: theme.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandText: { color: theme.text, fontSize: 16, fontWeight: '700' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bg,
  },
  pillBtnActive: { backgroundColor: theme.accent, borderColor: theme.accent },
  pillText: { color: theme.text, fontSize: 11, fontWeight: '700' },
  pillTextActive: { color: '#06101D' },
  authBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    maxWidth: 180,
  },
  authBtnConnected: {
    backgroundColor: theme.successSoft,
    borderColor: theme.success,
  },
  authBtnText: { color: theme.accent, fontSize: 11, fontWeight: '700' },
  authBtnTextConnected: { color: theme.success },
  body: { flex: 1 },
  splitContainer: { flex: 1, flexDirection: 'row' },
  leftPane: { flex: 1, borderRightWidth: 1, borderRightColor: theme.border },
  rightPane: { flex: 1 },
  rightSwitchBar: {
    flexDirection: 'row',
    backgroundColor: theme.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  rightTab: { flex: 1, paddingVertical: 8, alignItems: 'center' },
  rightTabActive: { borderBottomWidth: 2, borderBottomColor: theme.accent },
  rightTabText: { color: theme.textMuted, fontSize: 12, fontWeight: '700' },
  rightTabTextActive: { color: theme.accent },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: theme.surface,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    gap: 3,
  },
  tabLabel: { color: theme.textMuted, fontSize: 11, fontWeight: '600' },
  tabLabelActive: { color: theme.accent },
});
