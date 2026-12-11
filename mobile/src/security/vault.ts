import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

const KEYS = {
  geminiApiKey: 'ag_vault_gemini_api_key',
  sandboxUrl: 'ag_vault_sandbox_url',
  sandboxToken: 'ag_vault_sandbox_token',
  sandboxUsername: 'ag_vault_sandbox_username',
  geminiModel: 'ag_vault_gemini_model',
  allowInsecureDev: 'ag_vault_allow_insecure_dev',
  biometricLock: 'ag_vault_biometric_lock',
  requireWriteApproval: 'ag_vault_require_write_approval',
} as const;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// Memory-only fallback when running in a browser preview (never persisted to localStorage)
const memoryFallback = new Map<string, string>();

export interface VaultSettings {
  geminiApiKey: string;
  geminiModel: string;
  sandboxUrl: string;
  sandboxToken: string;
  sandboxUsername: string;
  allowInsecureDev: boolean;
  biometricLock: boolean;
  requireWriteApproval: boolean;
}

export async function isBiometricSupported(): Promise<boolean> {
  try {
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    return hasHardware && isEnrolled;
  } catch {
    return false;
  }
}

/**
 * Prompts the user for device biometric/passcode authentication when enabled.
 */
export async function verifyBiometricGate(reason: string): Promise<boolean> {
  const supported = await isBiometricSupported();
  if (!supported) {
    return true;
  }
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: 'Cancel',
    fallbackLabel: 'Use Passcode',
  });
  return result.success;
}

export async function loadVaultSettings(): Promise<VaultSettings> {
  const available = await SecureStore.isAvailableAsync();
  if (!available) {
    return {
      geminiApiKey: memoryFallback.get(KEYS.geminiApiKey) ?? '',
      geminiModel: memoryFallback.get(KEYS.geminiModel) || 'gemini-2.5-flash',
      sandboxUrl: memoryFallback.get(KEYS.sandboxUrl) ?? '',
      sandboxToken: memoryFallback.get(KEYS.sandboxToken) ?? '',
      sandboxUsername: memoryFallback.get(KEYS.sandboxUsername) ?? '',
      allowInsecureDev: memoryFallback.get(KEYS.allowInsecureDev) === 'true',
      biometricLock: memoryFallback.get(KEYS.biometricLock) === 'true',
      requireWriteApproval: memoryFallback.get(KEYS.requireWriteApproval) !== 'false',
    };
  }

  const [
    geminiApiKey,
    geminiModel,
    sandboxUrl,
    sandboxToken,
    sandboxUsername,
    allowInsecureDev,
    biometricLock,
    requireWriteApproval,
  ] = await Promise.all([
    SecureStore.getItemAsync(KEYS.geminiApiKey, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.geminiModel, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.sandboxUrl, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.sandboxToken, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.sandboxUsername, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.allowInsecureDev, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.biometricLock, SECURE_OPTIONS),
    SecureStore.getItemAsync(KEYS.requireWriteApproval, SECURE_OPTIONS),
  ]);

  return {
    geminiApiKey: geminiApiKey ?? '',
    geminiModel: geminiModel || 'gemini-2.5-flash',
    sandboxUrl: sandboxUrl ?? '',
    sandboxToken: sandboxToken ?? '',
    sandboxUsername: sandboxUsername ?? '',
    allowInsecureDev: allowInsecureDev === 'true',
    biometricLock: biometricLock === 'true',
    requireWriteApproval: requireWriteApproval !== 'false',
  };
}

export async function saveVaultField(
  field: keyof typeof KEYS,
  value: string
): Promise<void> {
  const available = await SecureStore.isAvailableAsync();
  const key = KEYS[field];
  if (!available) {
    if (!value) {
      memoryFallback.delete(key);
    } else {
      memoryFallback.set(key, value);
    }
    return;
  }
  if (!value) {
    await SecureStore.deleteItemAsync(key, SECURE_OPTIONS);
  } else {
    await SecureStore.setItemAsync(key, value, SECURE_OPTIONS);
  }
}

export async function clearAllVaultSecrets(): Promise<void> {
  const available = await SecureStore.isAvailableAsync();
  if (!available) {
    memoryFallback.delete(KEYS.geminiApiKey);
    memoryFallback.delete(KEYS.sandboxToken);
    memoryFallback.delete(KEYS.sandboxUsername);
    return;
  }
  await Promise.all([
    SecureStore.deleteItemAsync(KEYS.geminiApiKey, SECURE_OPTIONS),
    SecureStore.deleteItemAsync(KEYS.sandboxToken, SECURE_OPTIONS),
    SecureStore.deleteItemAsync(KEYS.sandboxUsername, SECURE_OPTIONS),
  ]);
}
