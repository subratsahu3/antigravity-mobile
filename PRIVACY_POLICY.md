# Privacy Policy — Antigravity Mobile

**Effective Date:** December 9, 2026

Antigravity Mobile is designed with strict data minimization and zero third-party tracking.

## 1. Data Stored Locally on Your Device
- **BYOK Gemini API Key & Auth Token:** Stored exclusively inside your device's hardware-backed secure storage (**Android Keystore** via `expo-secure-store` or **iOS Keychain** with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Cloud backups (`android:allowBackup="false"`) and external storage access are disabled.
- **On-Device Projects:** Stored strictly within the app's private sandbox directory (`Paths.document`) and never shared with other apps.

## 2. AI Requests (Bring Your Own Key)
- When you send a prompt to the AI agent, your prompt and the workspace files accessed by the agent are sent directly from your device over **HTTPS** to Google's Gemini API (`https://generativelanguage.googleapis.com`) using your own API key (`x-goog-api-key` header).
- Your Gemini API key is never transmitted to or stored on the Cloud Sandbox backend.

## 3. Optional Cloud Sandbox Account Data
- If you choose to create an account using your **Email/Gmail** or **Mobile Number**, we store only:
  - Your identifier (email or normalized phone number)
  - A salted `scrypt` password hash (never plaintext)
  - Project files you create inside your isolated Cloud Sandbox workspace
- You can permanently delete your account, authentication record, and all cloud workspace files at any time via **Vault → Delete Account & All Cloud Data** (`DELETE /api/auth/account`).

## 4. Telemetry, Ads & Third-Party Sharing
- **Zero telemetry, analytics SDKs, advertising SDKs, or behavioral tracking** are included in this application.
- Secrets (`AIza...`, `Bearer` tokens) are automatically redacted before error display or logs.

## 5. Contact
For privacy inquiries or data deletion questions, replace this section with your developer support email before publishing.
