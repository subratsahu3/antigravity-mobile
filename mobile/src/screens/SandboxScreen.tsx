import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { verifyBiometricGate } from '../security/vault';
import { theme } from '../theme';
import type { ExecResult, ProjectSummary, WorkspaceDriver } from '../types';

interface Props {
  project: ProjectSummary | null;
  driver: WorkspaceDriver | null;
  biometricLock: boolean;
  onOpenAuthModal: () => void;
  onWorkspaceMutated: () => void;
}

export function SandboxScreen({
  project,
  driver,
  biometricLock,
  onOpenAuthModal,
  onWorkspaceMutated,
}: Props) {
  const [command, setCommand] = useState('node index.js');
  const [repoUrl, setRepoUrl] = useState('');
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<ExecResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    detail: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const canRun = Boolean(driver && typeof driver.runCommand === 'function');

  const executeWithGate = async (action: () => Promise<ExecResult>, label: string) => {
    if (biometricLock) {
      const ok = await verifyBiometricGate(label);
      if (!ok) {
        setErrorMsg('Biometric verification canceled.');
        return;
      }
    }
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await action();
      setOutput(res);
      onWorkspaceMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution failed');
    } finally {
      setRunning(false);
    }
  };

  const handleRunCommand = () => {
    if (!driver?.runCommand || !command.trim()) return;
    const cmd = command.trim();
    setPendingConfirm({
      title: 'Approve Sandbox Command',
      detail: cmd,
      onConfirm: () =>
        executeWithGate(
          () => driver.runCommand!(cmd, true),
          'Approve sandbox command execution'
        ),
    });
  };

  const handleGitClone = () => {
    if (!driver?.gitClone || !repoUrl.trim()) return;
    const url = repoUrl.trim();
    setPendingConfirm({
      title: 'Approve HTTPS Git Clone',
      detail: url,
      onConfirm: () =>
        executeWithGate(
          () => driver.gitClone!(url, undefined, true),
          'Approve HTTPS git clone'
        ),
    });
  };

  if (!canRun) {
    return (
      <View style={styles.emptyContainer}>
        <Ionicons name="terminal-outline" size={38} color={theme.accent} />
        <Text style={styles.emptyTitle}>Cloud Sandbox Required for Terminal</Text>
        <Text style={styles.emptyBody}>
          {project
            ? `"${project.name}" is an On-Device workspace (AI Agent + file editing work offline). Sign in with Gmail or Mobile Number to create a Cloud Sandbox project with Node.js, Python, tests, and Git.`
            : 'Sign in with Gmail or Mobile Number and select a Cloud Sandbox project to run builds, tests, and Git commands.'}
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={onOpenAuthModal}>
          <Text style={styles.primaryBtnText}>Sign In with Gmail / Mobile</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Isolated Sandbox Terminal</Text>
      <Text style={styles.sub}>
        Commands execute inside "{project?.name}" with host secrets stripped and explicit approval.
      </Text>

      <View style={styles.quickRow}>
        {['node index.js', 'npm test', 'python main.py', 'git status'].map((cmd) => (
          <TouchableOpacity key={cmd} style={styles.quickChip} onPress={() => setCommand(cmd)}>
            <Text style={styles.quickText}>{cmd}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={command}
          onChangeText={setCommand}
          placeholder="Command (e.g. node index.js)"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity style={styles.runBtn} onPress={handleRunCommand} disabled={running}>
          {running ? (
            <ActivityIndicator size="small" color="#06101D" />
          ) : (
            <Text style={styles.runBtnText}>Run</Text>
          )}
        </TouchableOpacity>
      </View>

      <Text style={[styles.heading, { marginTop: 14 }]}>SSRF-Protected Git Clone (HTTPS only)</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={repoUrl}
          onChangeText={setRepoUrl}
          placeholder="https://github.com/org/repo.git"
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity style={styles.cloneBtn} onPress={handleGitClone} disabled={running}>
          <Text style={styles.cloneBtnText}>Clone</Text>
        </TouchableOpacity>
      </View>

      {errorMsg ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      {output ? (
        <View style={styles.consoleBox}>
          <Text style={styles.consoleMeta}>
            exitCode={String(output.exitCode)} · driver={output.driver}
            {output.timedOut ? ' · TIMED OUT' : ''}
            {output.truncated ? ' · TRUNCATED' : ''}
          </Text>
          {output.stdout ? <Text style={styles.stdout}>{output.stdout}</Text> : null}
          {output.stderr ? <Text style={styles.stderr}>{output.stderr}</Text> : null}
        </View>
      ) : null}

      <Modal visible={Boolean(pendingConfirm)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{pendingConfirm?.title}</Text>
            <Text style={styles.modalDetail}>{pendingConfirm?.detail}</Text>
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setPendingConfirm(null)}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmBtn}
                onPress={() => {
                  const fn = pendingConfirm?.onConfirm;
                  setPendingConfirm(null);
                  if (fn) void fn();
                }}
              >
                <Text style={styles.confirmText}>Approve & Run</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 14, gap: 10 },
  emptyContainer: {
    flex: 1,
    backgroundColor: theme.bg,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 12,
  },
  emptyTitle: { color: theme.text, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  emptyBody: { color: theme.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  primaryBtn: {
    backgroundColor: theme.accent,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: 6,
  },
  primaryBtnText: { color: '#06101D', fontWeight: '700' },
  heading: { color: theme.text, fontSize: 15, fontWeight: '700' },
  sub: { color: theme.textMuted, fontSize: 12 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickChip: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  quickText: { color: theme.accent, fontFamily: 'monospace', fontSize: 12 },
  inputRow: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.text,
    fontFamily: 'monospace',
    fontSize: 13,
  },
  runBtn: {
    backgroundColor: theme.accent,
    paddingHorizontal: 18,
    justifyContent: 'center',
    borderRadius: 10,
  },
  runBtnText: { color: '#06101D', fontWeight: '700' },
  cloneBtn: {
    backgroundColor: theme.surfaceElevated,
    borderWidth: 1,
    borderColor: theme.accent,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 10,
  },
  cloneBtnText: { color: theme.accent, fontWeight: '700' },
  errorBox: {
    backgroundColor: theme.dangerSoft,
    borderWidth: 1,
    borderColor: theme.danger,
    borderRadius: 10,
    padding: 12,
  },
  errorText: { color: theme.danger, fontSize: 12 },
  consoleBox: {
    backgroundColor: '#05080F',
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    padding: 12,
    gap: 8,
    marginTop: 6,
  },
  consoleMeta: { color: theme.textMuted, fontFamily: 'monospace', fontSize: 11 },
  stdout: { color: theme.success, fontFamily: 'monospace', fontSize: 12 },
  stderr: { color: theme.danger, fontFamily: 'monospace', fontSize: 12 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: theme.surfaceElevated,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.warning,
    gap: 12,
  },
  modalTitle: { color: theme.text, fontSize: 16, fontWeight: '700' },
  modalDetail: {
    color: theme.accent,
    fontFamily: 'monospace',
    fontSize: 13,
    backgroundColor: theme.bg,
    padding: 10,
    borderRadius: 8,
  },
  modalActions: { flexDirection: 'row', gap: 10 },
  cancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: theme.bg,
  },
  cancelText: { color: theme.textMuted, fontWeight: '600' },
  confirmBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: theme.accent,
  },
  confirmText: { color: '#06101D', fontWeight: '700' },
});
