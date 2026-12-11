import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { runAntigravityAgent } from '../agent/agentRunner';
import type { GeminiContent } from '../agent/geminiClient';
import { ApprovalModal } from '../components/ApprovalModal';
import { redactSecrets } from '../security/redaction';
import { verifyBiometricGate } from '../security/vault';
import { theme } from '../theme';
import type {
  AgentStepLog,
  ChatMessage,
  PendingApproval,
  ProjectSummary,
  WorkspaceDriver,
} from '../types';

interface Props {
  project: ProjectSummary | null;
  driver: WorkspaceDriver | null;
  apiKey: string;
  model: string;
  biometricLock: boolean;
  requireWriteApproval: boolean;
  externalPrompt?: { id: number; text: string } | null;
  onOpenVault: () => void;
  onOpenProjects: () => void;
  onOpenFile?: (relPath: string) => void;
  onWorkspaceMutated: () => void;
}

export function AgentScreen({
  project,
  driver,
  apiKey,
  model,
  biometricLock,
  requireWriteApproval,
  externalPrompt,
  onOpenVault,
  onOpenProjects,
  onOpenFile,
  onWorkspaceMutated,
}: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [history, setHistory] = useState<GeminiContent[]>([]);
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AgentStepLog[]>([]);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);

  const approvalResolverRef = useRef<((approved: boolean) => void) | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (externalPrompt?.text) {
      setPrompt(externalPrompt.text);
    }
  }, [externalPrompt?.id]);

  const handleApprovalDecision = async (approved: boolean) => {
    const resolver = approvalResolverRef.current;
    approvalResolverRef.current = null;
    setPendingApproval(null);
    if (!resolver) return;

    if (approved && biometricLock) {
      const ok = await verifyBiometricGate('Confirm sensitive Antigravity action');
      resolver(ok);
      return;
    }
    resolver(approved);
  };

  const requestApproval = (approval: PendingApproval): Promise<boolean> => {
    return new Promise((resolve) => {
      approvalResolverRef.current = resolve;
      setPendingApproval(approval);
    });
  };

  const handleSend = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || running) return;
    if (!apiKey) {
      onOpenVault();
      return;
    }
    if (!driver || !project) {
      onOpenProjects();
      return;
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setPrompt('');
    setRunning(true);
    setLiveSteps([]);

    const capturedSteps: AgentStepLog[] = [];

    try {
      const result = await runAntigravityAgent({
        apiKey,
        model,
        projectName: project.name,
        driver,
        history,
        userPrompt: trimmed,
        requireWriteApproval,
        callbacks: {
          onStep: (step) => {
            capturedSteps.push(step);
            setLiveSteps([...capturedSteps]);
          },
          requestApproval,
        },
      });

      setHistory(result.updatedHistory);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: result.replyText,
          steps: capturedSteps,
          modifiedFiles: result.modifiedFiles,
          timestamp: new Date().toISOString(),
        },
      ]);
      onWorkspaceMutated();
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : 'Agent request failed');
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'system',
          text: `Error: ${message}`,
          steps: capturedSteps,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setRunning(false);
      setLiveSteps([]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const clearConversation = () => {
    if (running) return;
    setMessages([]);
    setHistory([]);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      <View style={styles.statusStrip}>
        <View style={styles.statusLeft}>
          <Ionicons
            name={project?.mode === 'cloud' ? 'cloud-done' : 'phone-portrait'}
            size={15}
            color={project?.mode === 'cloud' ? theme.success : theme.accent}
          />
          <Text style={styles.statusText} numberOfLines={1}>
            {project ? `${project.name} (${project.mode === 'cloud' ? 'Cloud Sandbox' : 'On-Device'})` : 'No active project'}
          </Text>
        </View>
        {messages.length > 0 ? (
          <TouchableOpacity onPress={clearConversation}>
            <Text style={styles.clearLink}>New Chat</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {!apiKey ? (
        <View style={styles.banner}>
          <Ionicons name="key-outline" size={18} color={theme.warning} />
          <Text style={styles.bannerText}>
            Add your Gemini API key in the Vault tab (stored only in Android Keystore / iOS Keychain).
          </Text>
          <TouchableOpacity style={styles.bannerBtn} onPress={onOpenVault}>
            <Text style={styles.bannerBtnText}>Open Vault</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.chatScroll}
        contentContainerStyle={styles.chatContent}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        {messages.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="sparkles" size={34} color={theme.accent} />
            <Text style={styles.emptyTitle}>Antigravity Mobile Agent</Text>
            <Text style={styles.emptySub}>
              Ask the agent to inspect files, implement features, fix bugs, or run tests in your isolated sandbox—all directly from Android or iOS.
            </Text>
            <View style={styles.chipRow}>
              {[
                'Inspect project files and explain the structure',
                'Add unit tests and verify them',
                'Create a REST helper module with input validation',
              ].map((suggestion) => (
                <TouchableOpacity
                  key={suggestion}
                  style={styles.suggestionChip}
                  onPress={() => setPrompt(suggestion)}
                >
                  <Text style={styles.suggestionText}>{suggestion}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {messages.map((msg) => (
          <View
            key={msg.id}
            style={[
              styles.bubble,
              msg.role === 'user'
                ? styles.userBubble
                : msg.role === 'system'
                ? styles.errorBubble
                : styles.assistantBubble,
            ]}
          >
            {msg.steps && msg.steps.length > 0 ? (
              <View style={styles.stepsWrap}>
                {msg.steps.map((s) => (
                  <View key={s.id} style={styles.stepPill}>
                    <Text style={styles.stepTool}>{s.toolName}</Text>
                    <Text style={styles.stepSummary} numberOfLines={1}>
                      {s.summary}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            <Text style={styles.bubbleText} selectable>
              {msg.text}
            </Text>
            {msg.modifiedFiles && msg.modifiedFiles.length > 0 && onOpenFile ? (
              <View style={styles.modRow}>
                {msg.modifiedFiles.map((filePath) => (
                  <TouchableOpacity
                    key={filePath}
                    style={styles.modChip}
                    onPress={() => onOpenFile(filePath)}
                  >
                    <Ionicons name="code-slash" size={12} color={theme.accent} />
                    <Text style={styles.modChipText}>Open {filePath}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </View>
        ))}

        {running ? (
          <View style={[styles.bubble, styles.assistantBubble]}>
            <View style={styles.thinkingRow}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={styles.thinkingText}>Agent working ({model})...</Text>
            </View>
            {liveSteps.map((s) => (
              <View key={s.id} style={styles.stepPill}>
                <Text style={styles.stepTool}>{s.toolName}</Text>
                <Text style={styles.stepSummary} numberOfLines={1}>
                  {s.summary}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={prompt}
          onChangeText={setPrompt}
          placeholder="Instruct Antigravity agent..."
          placeholderTextColor={theme.textMuted}
          multiline
          maxLength={4000}
        />
        <TouchableOpacity
          style={[styles.sendBtn, (!prompt.trim() || running) && styles.sendBtnDisabled]}
          onPress={handleSend}
          disabled={!prompt.trim() || running}
        >
          <Ionicons name="arrow-up" size={20} color="#06101D" />
        </TouchableOpacity>
      </View>

      <ApprovalModal
        approval={pendingApproval}
        biometricEnabled={biometricLock}
        onDecision={handleApprovalDecision}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: theme.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  statusText: { color: theme.text, fontSize: 13, fontWeight: '600', flex: 1 },
  clearLink: { color: theme.accent, fontSize: 13, fontWeight: '600' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    margin: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: theme.warningSoft,
    borderWidth: 1,
    borderColor: theme.warning,
  },
  bannerText: { flex: 1, color: theme.text, fontSize: 12 },
  bannerBtn: {
    backgroundColor: theme.warning,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  bannerBtnText: { color: '#111827', fontWeight: '700', fontSize: 12 },
  chatScroll: { flex: 1 },
  chatContent: { padding: 14, gap: 12 },
  emptyState: { alignItems: 'center', paddingVertical: 32, paddingHorizontal: 12 },
  emptyTitle: { color: theme.text, fontSize: 19, fontWeight: '700', marginTop: 12 },
  emptySub: {
    color: theme.textMuted,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
  },
  chipRow: { width: '100%', gap: 8, marginTop: 18 },
  suggestionChip: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 12,
    borderRadius: 10,
  },
  suggestionText: { color: theme.accent, fontSize: 13 },
  bubble: {
    borderRadius: 14,
    padding: 12,
    maxWidth: '94%',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    width: '100%',
  },
  errorBubble: {
    alignSelf: 'flex-start',
    backgroundColor: theme.dangerSoft,
    borderWidth: 1,
    borderColor: theme.danger,
    width: '100%',
  },
  bubbleText: { color: theme.text, fontSize: 14, lineHeight: 20 },
  modRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  modChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
  },
  modChipText: { color: theme.accent, fontSize: 11, fontWeight: '700', fontFamily: 'monospace' },
  stepsWrap: { gap: 6, marginBottom: 8 },
  stepPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.bg,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: theme.border,
  },
  stepTool: { color: theme.accent, fontSize: 11, fontWeight: '700', fontFamily: 'monospace' },
  stepSummary: { color: theme.textMuted, fontSize: 11, flex: 1, fontFamily: 'monospace' },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  thinkingText: { color: theme.accent, fontSize: 13, fontWeight: '600' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    backgroundColor: theme.surface,
    borderTopWidth: 1,
    borderTopColor: theme.border,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 120,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: theme.text,
    fontSize: 14,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.4 },
});
