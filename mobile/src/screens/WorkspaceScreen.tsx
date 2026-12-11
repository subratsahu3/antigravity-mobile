import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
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
import { assertSafeRelativePath } from '../security/urlValidator';
import { theme } from '../theme';
import type { ProjectSummary, WorkspaceDriver, WorkspaceFileEntry, WorkspaceMode } from '../types';

interface Props {
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  driver: WorkspaceDriver | null;
  cloudConnected: boolean;
  refreshSignal: number;
  requestedFilePath?: string | null;
  onSelectProject: (project: ProjectSummary) => void;
  onCreateProject: (
    name: string,
    template: 'node-ts' | 'python' | 'blank',
    mode: WorkspaceMode
  ) => Promise<void>;
  onDeleteProject: (project: ProjectSummary) => Promise<void>;
  onAskAgentAboutFile?: (relPath: string) => void;
  onOpenAuthModal?: () => void;
}

export function WorkspaceScreen({
  projects,
  activeProject,
  driver,
  cloudConnected,
  refreshSignal,
  requestedFilePath,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onAskAgentAboutFile,
  onOpenAuthModal,
}: Props) {
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorText, setEditorText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjTemplate, setNewProjTemplate] = useState<'node-ts' | 'python' | 'blank'>('node-ts');
  const [newProjMode, setNewProjMode] = useState<WorkspaceMode>('local');
  const [modalError, setModalError] = useState<string | null>(null);

  const [showNewFile, setShowNewFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');

  const [confirmDeleteFile, setConfirmDeleteFile] = useState<string | null>(null);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<ProjectSummary | null>(null);

  const loadFiles = async () => {
    if (!driver) {
      setFiles([]);
      return;
    }
    setLoadingFiles(true);
    setErrorMsg(null);
    try {
      const list = await driver.listFiles();
      setFiles(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to list files');
    } finally {
      setLoadingFiles(false);
    }
  };

  const openFile = async (relPath: string) => {
    if (!driver) return;
    setErrorMsg(null);
    try {
      const res = await driver.readFile(relPath);
      setSelectedPath(res.path);
      setEditorText(res.content);
      setDirty(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read file');
    }
  };

  useEffect(() => {
    setSelectedPath(null);
    setEditorText('');
    setDirty(false);
    void loadFiles();
  }, [activeProject?.id]);

  useEffect(() => {
    if (refreshSignal === 0) return;
    void loadFiles();
    if (selectedPath && !dirty) {
      void openFile(selectedPath);
    }
  }, [refreshSignal]);

  useEffect(() => {
    if (requestedFilePath && driver) {
      void openFile(requestedFilePath);
    }
  }, [requestedFilePath]);

  const handleSaveFile = async () => {
    if (!driver || !selectedPath) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await driver.writeFile(selectedPath, editorText);
      setDirty(false);
      await loadFiles();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save file');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFile = async () => {
    if (!driver) return;
    setModalError(null);
    try {
      const safe = assertSafeRelativePath(newFilePath);
      await driver.writeFile(safe, '');
      setShowNewFile(false);
      setNewFilePath('');
      await loadFiles();
      await openFile(safe);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not create file');
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!driver || !confirmDeleteFile) return;
    const target = confirmDeleteFile;
    setConfirmDeleteFile(null);
    try {
      await driver.deleteFile(target);
      if (selectedPath === target) {
        setSelectedPath(null);
        setEditorText('');
        setDirty(false);
      }
      await loadFiles();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleCreateProjectSubmit = async () => {
    setModalError(null);
    if (!newProjName.trim()) {
      setModalError('Enter a project name.');
      return;
    }
    try {
      await onCreateProject(newProjName.trim(), newProjTemplate, newProjMode);
      setShowNewProject(false);
      setNewProjName('');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Could not create project');
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.projectBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.projScroll}>
          {projects.map((p) => {
            const active = p.id === activeProject?.id;
            return (
              <TouchableOpacity
                key={`${p.mode}-${p.id}`}
                style={[styles.projChip, active && styles.projChipActive]}
                onPress={() => onSelectProject(p)}
                onLongPress={() => setConfirmDeleteProject(p)}
              >
                <Ionicons
                  name={p.mode === 'cloud' ? 'cloud' : 'phone-portrait'}
                  size={13}
                  color={active ? '#06101D' : theme.textMuted}
                />
                <Text style={[styles.projChipText, active && styles.projChipTextActive]}>
                  {p.name}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            style={styles.addProjBtn}
            onPress={() => {
              setModalError(null);
              setNewProjMode(cloudConnected ? 'cloud' : 'local');
              setShowNewProject(true);
            }}
          >
            <Ionicons name="add" size={16} color={theme.accent} />
            <Text style={styles.addProjText}>Project</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {errorMsg ? (
        <View style={styles.errorBar}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      <View style={styles.toolbar}>
        <Text style={styles.sectionTitle} numberOfLines={1}>
          {selectedPath ? `${selectedPath}${dirty ? ' *' : ''}` : 'Workspace Files'}
        </Text>
        <View style={styles.toolBtns}>
          {selectedPath ? (
            <>
              {onAskAgentAboutFile ? (
                <TouchableOpacity
                  style={styles.smallBtn}
                  onPress={() => onAskAgentAboutFile(selectedPath)}
                >
                  <Text style={styles.askAiText}>Ask AI</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={() => {
                  setSelectedPath(null);
                  setDirty(false);
                }}
              >
                <Text style={styles.smallBtnText}>Files</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.smallBtn, styles.saveBtn]}
                onPress={() => void handleSaveFile()}
                disabled={saving}
              >
                <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity style={styles.smallBtn} onPress={() => void loadFiles()}>
                <Ionicons name="refresh" size={14} color={theme.text} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.smallBtn, styles.saveBtn]}
                onPress={() => {
                  setModalError(null);
                  setShowNewFile(true);
                }}
                disabled={!driver}
              >
                <Text style={styles.saveBtnText}>+ File</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>

      {selectedPath ? (
        <TextInput
          style={styles.editor}
          value={editorText}
          onChangeText={(txt) => {
            setEditorText(txt);
            setDirty(true);
          }}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          textAlignVertical="top"
        />
      ) : loadingFiles ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <ScrollView style={styles.fileList}>
          {files.length === 0 ? (
            <Text style={styles.emptyFiles}>No files yet. Tap "+ File" or ask the Agent to scaffold code.</Text>
          ) : (
            files.map((item) => (
              <TouchableOpacity
                key={item.path}
                style={styles.fileRow}
                disabled={item.type === 'directory'}
                onPress={() => void openFile(item.path)}
              >
                <Ionicons
                  name={item.type === 'directory' ? 'folder-outline' : 'document-text-outline'}
                  size={17}
                  color={item.type === 'directory' ? theme.warning : theme.accent}
                />
                <Text style={styles.filePath}>{item.path}</Text>
                {item.type === 'file' ? (
                  <TouchableOpacity onPress={() => setConfirmDeleteFile(item.path)}>
                    <Ionicons name="trash-outline" size={16} color={theme.textMuted} />
                  </TouchableOpacity>
                ) : null}
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      )}

      <Modal visible={showNewProject} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Create Project</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Project name (e.g. API Service)"
              placeholderTextColor={theme.textMuted}
              value={newProjName}
              onChangeText={setNewProjName}
            />
            <Text style={styles.modalLabel}>Workspace Mode</Text>
            <View style={styles.optionRow}>
              <TouchableOpacity
                style={[styles.optBtn, newProjMode === 'local' && styles.optBtnActive]}
                onPress={() => setNewProjMode('local')}
              >
                <Text style={styles.optText}>On-Device</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.optBtn,
                  newProjMode === 'cloud' && styles.optBtnActive,
                  !cloudConnected && styles.optDisabled,
                ]}
                onPress={() => {
                  if (!cloudConnected && onOpenAuthModal) {
                    setShowNewProject(false);
                    onOpenAuthModal();
                    return;
                  }
                  setNewProjMode('cloud');
                }}
              >
                <Text style={styles.optText}>
                  Cloud Sandbox{cloudConnected ? '' : ' (Sign In)'}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.modalLabel}>Template</Text>
            <View style={styles.optionRow}>
              {(['node-ts', 'python', 'blank'] as const).map((tpl) => (
                <TouchableOpacity
                  key={tpl}
                  style={[styles.optBtn, newProjTemplate === tpl && styles.optBtnActive]}
                  onPress={() => setNewProjTemplate(tpl)}
                >
                  <Text style={styles.optText}>{tpl}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {modalError ? <Text style={styles.modalErr}>{modalError}</Text> : null}
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowNewProject(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={() => void handleCreateProjectSubmit()}>
                <Text style={styles.confirmText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showNewFile} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New File</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Relative path (e.g. src/app.js)"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              value={newFilePath}
              onChangeText={setNewFilePath}
            />
            {modalError ? <Text style={styles.modalErr}>{modalError}</Text> : null}
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowNewFile(false)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.confirmBtn} onPress={() => void handleCreateFile()}>
                <Text style={styles.confirmText}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(confirmDeleteFile)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Delete File</Text>
            <Text style={styles.modalLabel}>Delete "{confirmDeleteFile}" permanently?</Text>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setConfirmDeleteFile(null)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: theme.danger }]}
                onPress={() => void handleConfirmDeleteFile()}
              >
                <Text style={styles.confirmText}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(confirmDeleteProject)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Delete Project</Text>
            <Text style={styles.modalLabel}>Remove "{confirmDeleteProject?.name}"?</Text>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setConfirmDeleteProject(null)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: theme.danger }]}
                onPress={() => {
                  const target = confirmDeleteProject;
                  setConfirmDeleteProject(null);
                  if (target) void onDeleteProject(target);
                }}
              >
                <Text style={styles.confirmText}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  projectBar: {
    backgroundColor: theme.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
    paddingVertical: 8,
  },
  projScroll: { paddingHorizontal: 12, gap: 8, alignItems: 'center' },
  projChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  projChipActive: { backgroundColor: theme.accent, borderColor: theme.accent },
  projChipText: { color: theme.text, fontSize: 12, fontWeight: '600' },
  projChipTextActive: { color: '#06101D' },
  addProjBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.accent,
  },
  addProjText: { color: theme.accent, fontSize: 12, fontWeight: '600' },
  errorBar: { backgroundColor: theme.dangerSoft, padding: 10 },
  errorText: { color: theme.danger, fontSize: 12 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  sectionTitle: { color: theme.text, fontSize: 13, fontWeight: '700', flex: 1 },
  toolBtns: { flexDirection: 'row', gap: 8 },
  smallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.surfaceElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  smallBtnText: { color: theme.text, fontSize: 12, fontWeight: '600' },
  askAiText: { color: theme.accent, fontSize: 12, fontWeight: '700' },
  saveBtn: { backgroundColor: theme.accent, borderColor: theme.accent },
  saveBtnText: { color: '#06101D', fontSize: 12, fontWeight: '700' },
  editor: {
    flex: 1,
    padding: 14,
    color: theme.text,
    fontFamily: 'monospace',
    fontSize: 13,
    lineHeight: 20,
  },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  fileList: { flex: 1, padding: 12 },
  emptyFiles: { color: theme.textMuted, textAlign: 'center', marginTop: 40, fontSize: 13 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  filePath: { flex: 1, color: theme.text, fontFamily: 'monospace', fontSize: 13 },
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
    borderColor: theme.border,
    gap: 12,
  },
  modalTitle: { color: theme.text, fontSize: 17, fontWeight: '700' },
  modalLabel: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
  modalErr: { color: theme.danger, fontSize: 12, fontWeight: '600' },
  modalInput: {
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    padding: 10,
    color: theme.text,
    fontSize: 14,
  },
  optionRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  optBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
  },
  optBtnActive: { borderColor: theme.accent, backgroundColor: theme.accentSoft },
  optDisabled: { opacity: 0.7 },
  optText: { color: theme.text, fontSize: 12, fontWeight: '600' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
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
