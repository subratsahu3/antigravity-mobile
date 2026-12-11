import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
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
import { resolveBackendApiUrl } from '../config/env';
import { redactSecrets } from '../security/redaction';
import { saveVaultField, type VaultSettings } from '../security/vault';
import { theme } from '../theme';
import { authenticateCloudSandbox } from '../workspace/cloudDriver';

interface Props {
  settings: VaultSettings;
  onAuthenticated: () => Promise<void>;
  onContinueOffline?: () => void;
  showOfflineOption?: boolean;
  onClose?: () => void;
}

export function AuthForm({
  settings,
  onAuthenticated,
  onContinueOffline,
  showOfflineOption = true,
  onClose,
}: Props) {
  const [authType, setAuthType] = useState<'email' | 'phone'>('email');
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async () => {
    setErrorMsg(null);
    const trimmedId = identifier.trim();
    if (!trimmedId) {
      setErrorMsg(
        authType === 'email'
          ? 'Please enter your Gmail or email address.'
          : 'Please enter your mobile number (with country code, e.g. +91...).'
      );
      return;
    }
    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }

    const resolved = resolveBackendApiUrl(settings.sandboxUrl);
    if (!resolved.url) {
      setErrorMsg(
        'Cloud service is not configured in this build yet. Tap "Continue Offline" to use On-Device mode, or set your Cloud API in Vault → Advanced.'
      );
      return;
    }

    setBusy(true);
    try {
      const res = await authenticateCloudSandbox({
        baseUrl: resolved.url,
        mode,
        authType,
        identifier: trimmedId,
        password,
      });

      if (resolved.isLocalDev && !settings.allowInsecureDev) {
        await saveVaultField('allowInsecureDev', 'true');
      }
      await saveVaultField('sandboxUrl', resolved.url);
      await saveVaultField('sandboxToken', res.token);
      await saveVaultField(
        'sandboxUsername',
        res.user.email || res.user.phone || res.user.username
      );

      setPassword('');
      await onAuthenticated();
      if (onClose) onClose();
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to connect right now.';
      if (/fetch|network|failed to fetch/i.test(raw)) {
        setErrorMsg(
          'Unable to reach the Antigravity cloud server right now. You can retry or tap "Continue Offline" to code on-device.'
        );
      } else {
        setErrorMsg(redactSecrets(raw));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      {onClose ? (
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={onClose}
          accessibilityLabel="Close sign in"
        >
          <Ionicons name="close" size={22} color={theme.textMuted} />
        </TouchableOpacity>
      ) : null}

      <View style={styles.brandBadge}>
        <Ionicons name="rocket" size={26} color={theme.accent} />
      </View>

      <Text style={styles.title}>
        {mode === 'register' ? 'Create your account' : 'Welcome back'}
      </Text>
      <Text style={styles.subtitle}>
        Sign in with Gmail or your mobile number to use Antigravity from anywhere—no PC required.
      </Text>

      <View style={styles.methodRow}>
        <TouchableOpacity
          style={[styles.methodBtn, authType === 'email' && styles.methodBtnActive]}
          onPress={() => {
            setAuthType('email');
            setIdentifier('');
            setErrorMsg(null);
          }}
        >
          <Ionicons
            name="mail"
            size={16}
            color={authType === 'email' ? '#06101D' : theme.textMuted}
          />
          <Text style={[styles.methodText, authType === 'email' && styles.methodTextActive]}>
            Gmail / Email
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.methodBtn, authType === 'phone' && styles.methodBtnActive]}
          onPress={() => {
            setAuthType('phone');
            setIdentifier('');
            setErrorMsg(null);
          }}
        >
          <Ionicons
            name="call"
            size={16}
            color={authType === 'phone' ? '#06101D' : theme.textMuted}
          />
          <Text style={[styles.methodText, authType === 'phone' && styles.methodTextActive]}>
            Mobile Number
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.label}>
          {authType === 'email' ? 'Email address' : 'Mobile number'}
        </Text>
        <TextInput
          style={styles.input}
          value={identifier}
          onChangeText={setIdentifier}
          placeholder={authType === 'email' ? 'name@gmail.com' : '+91 98765 43210'}
          placeholderTextColor={theme.textMuted}
          keyboardType={authType === 'email' ? 'email-address' : 'phone-pad'}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.label}>Password</Text>
        <View style={styles.passwordWrap}>
          <TextInput
            style={styles.passwordInput}
            value={password}
            onChangeText={setPassword}
            placeholder="At least 6 characters"
            placeholderTextColor={theme.textMuted}
            secureTextEntry={!showPassword}
          />
          <TouchableOpacity
            style={styles.eyeBtn}
            onPress={() => setShowPassword((v) => !v)}
          >
            <Ionicons
              name={showPassword ? 'eye-off-outline' : 'eye-outline'}
              size={18}
              color={theme.textMuted}
            />
          </TouchableOpacity>
        </View>
      </View>

      {errorMsg ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle" size={16} color={theme.danger} />
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      <TouchableOpacity
        style={styles.primaryBtn}
        onPress={() => void handleSubmit()}
        disabled={busy}
      >
        {busy ? (
          <ActivityIndicator size="small" color="#06101D" />
        ) : (
          <Text style={styles.primaryBtnText}>
            {mode === 'register' ? 'Sign Up' : 'Log In'}
          </Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.switchBtn}
        onPress={() => {
          setMode((m) => (m === 'register' ? 'login' : 'register'));
          setErrorMsg(null);
        }}
      >
        <Text style={styles.switchText}>
          {mode === 'register' ? (
            <>
              Already have an account? <Text style={styles.switchLink}>Log in</Text>
            </>
          ) : (
            <>
              Don't have an account? <Text style={styles.switchLink}>Sign up</Text>
            </>
          )}
        </Text>
      </TouchableOpacity>

      {showOfflineOption && onContinueOffline ? (
        <>
          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity style={styles.offlineBtn} onPress={onContinueOffline}>
            <Ionicons name="phone-portrait-outline" size={16} color={theme.text} />
            <Text style={styles.offlineText}>Continue Offline (On-Device IDE)</Text>
          </TouchableOpacity>
        </>
      ) : null}

      <View style={styles.secFooter}>
        <Ionicons name="shield-checkmark-outline" size={14} color={theme.success} />
        <Text style={styles.secFooterText}>
          Encrypted Keystore/Keychain · Zero plaintext passwords
        </Text>
      </View>
    </View>
  );
}

export function AuthScreen(props: Props) {
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.screenScroll}
        keyboardShouldPersistTaps="handled"
      >
        <AuthForm {...props} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  screenScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: theme.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 24,
    gap: 14,
  },
  closeBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    zIndex: 2,
    padding: 4,
  },
  brandBadge: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 4,
  },
  title: {
    color: theme.text,
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
  },
  subtitle: {
    color: theme.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 4,
  },
  methodRow: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: theme.bg,
    padding: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
  },
  methodBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 9,
  },
  methodBtnActive: {
    backgroundColor: theme.accent,
  },
  methodText: {
    color: theme.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  methodTextActive: {
    color: '#06101D',
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    color: theme.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: theme.text,
    fontSize: 15,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.bg,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 12,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: theme.text,
    fontSize: 15,
  },
  eyeBtn: {
    paddingHorizontal: 12,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.dangerSoft,
    borderWidth: 1,
    borderColor: theme.danger,
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    flex: 1,
    color: theme.danger,
    fontSize: 12,
    lineHeight: 17,
  },
  primaryBtn: {
    backgroundColor: theme.accent,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 2,
  },
  primaryBtnText: {
    color: '#06101D',
    fontSize: 15,
    fontWeight: '700',
  },
  switchBtn: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  switchText: {
    color: theme.textMuted,
    fontSize: 13,
  },
  switchLink: {
    color: theme.accent,
    fontWeight: '700',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: theme.border,
  },
  dividerText: {
    color: theme.textMuted,
    fontSize: 12,
  },
  offlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceElevated,
  },
  offlineText: {
    color: theme.text,
    fontSize: 13,
    fontWeight: '600',
  },
  secFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
  },
  secFooterText: {
    color: theme.textMuted,
    fontSize: 11,
  },
});
