import React from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { AuthForm } from '../screens/AuthScreen';
import type { VaultSettings } from '../security/vault';

interface Props {
  visible: boolean;
  settings: VaultSettings;
  onClose: () => void;
  onAuthenticated: () => Promise<void>;
}

export function AuthSetupModal({ visible, settings, onClose, onAuthenticated }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <AuthForm
            settings={settings}
            onAuthenticated={onAuthenticated}
            showOfflineOption={false}
            onClose={onClose}
          />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.78)',
  },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
});
