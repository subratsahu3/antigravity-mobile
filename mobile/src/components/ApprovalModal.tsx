import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { theme } from '../theme';
import type { PendingApproval } from '../types';

interface Props {
  approval: PendingApproval | null;
  biometricEnabled: boolean;
  onDecision: (approved: boolean) => void;
}

export function ApprovalModal({ approval, biometricEnabled, onDecision }: Props) {
  if (!approval) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => onDecision(false)}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Ionicons name="shield-half" size={22} color={theme.warning} />
            <Text style={styles.title}>Security Approval Required</Text>
          </View>

          <Text style={styles.reason}>{approval.riskReason}</Text>

          <View style={styles.metaBox}>
            <Text style={styles.metaLabel}>TOOL: {approval.toolName}</Text>
            <ScrollView style={styles.argsScroll}>
              <Text style={styles.argsText}>
                {JSON.stringify(approval.args, null, 2)}
              </Text>
            </ScrollView>
          </View>

          {biometricEnabled ? (
            <Text style={styles.bioHint}>
              Approving will verify your device biometrics/passcode.
            </Text>
          ) : null}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.btn, styles.denyBtn]}
              onPress={() => onDecision(false)}
            >
              <Text style={styles.denyText}>Deny</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.approveBtn]}
              onPress={() => onDecision(true)}
            >
              <Text style={styles.approveText}>Approve & Run</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: theme.surfaceElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.warning,
    padding: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  title: {
    color: theme.text,
    fontSize: 17,
    fontWeight: '700',
  },
  reason: {
    color: theme.warning,
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 12,
  },
  metaBox: {
    backgroundColor: theme.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 10,
    marginBottom: 12,
  },
  metaLabel: {
    color: theme.accent,
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 6,
  },
  argsScroll: {
    maxHeight: 170,
  },
  argsText: {
    color: theme.textMuted,
    fontFamily: 'monospace',
    fontSize: 12,
  },
  bioHint: {
    color: theme.textMuted,
    fontSize: 12,
    marginBottom: 12,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  btn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  denyBtn: {
    backgroundColor: theme.dangerSoft,
    borderWidth: 1,
    borderColor: theme.danger,
  },
  denyText: {
    color: theme.danger,
    fontWeight: '700',
  },
  approveBtn: {
    backgroundColor: theme.accent,
  },
  approveText: {
    color: '#06101D',
    fontWeight: '700',
  },
});
