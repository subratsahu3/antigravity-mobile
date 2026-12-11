# Antigravity Mobile (Android & iOS)

A standalone, security-hardened **Mobile AI Agentic IDE** for **Android and iOS** (React Native / Expo) paired with an isolated **Cloud Sandbox Backend** (Node.js / TypeScript / Docker).

Users on Android and iOS can run an Antigravity-style AI coding agent **without needing a PC**:
- **On-Device Workspace Mode**: Works immediately on the phone (`expo-file-system` app sandbox) for creating projects, reading/patching/editing code, and running multi-turn Gemini tool calling.
- **Cloud Sandbox Mode**: Connects over HTTPS + JWT to `backend/` for isolated Node.js, Python, test, and SSRF-protected Git execution inside ephemeral containers or jailed workspaces.

---

## Security Architecture

1. **BYOK Hardware Key Vault (`mobile/src/security/vault.ts`)**
   - Gemini API keys and Sandbox JWTs are stored exclusively in **Android Keystore / iOS Keychain** (`expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
   - Android backups are disabled (`"allowBackup": false` in `mobile/app.json`).
   - Optional **Biometric Gate** (`expo-local-authentication`) protects app launch and destructive actions.
   - The Gemini API key is sent directly from the mobile app to `generativelanguage.googleapis.com` via `x-goog-api-key` header (never query params, never transmitted to the sandbox backend).
2. **Human-in-the-Loop Approval Gate (`mobile/src/agent/agentRunner.ts`)**
   - Potentially destructive agent tool calls (`run_command`, `delete_file`, `.env`/secret edits, and optionally all file writes) pause for explicit user confirmation in `ApprovalModal`.
3. **Hardened Cloud Sandbox (`backend/src/`)**
   - **Auth**: `scrypt` per-user salted password hashing + constant-time `timingSafeEqual` + HS256 JWT + rate limiting + fail-fast `JWT_SECRET` check in production.
   - **Workspace Jail (`pathJail.ts`)**: Rejects `..`, null bytes, absolute paths, and symlink escapes via `realpath` verification.
   - **SSRF Guard (`ssrfGuard.ts`)**: `git clone` allows public `https://` URLs only and resolves DNS before cloning to block loopback, RFC1918, and cloud metadata IPs (`169.254.169.254`).
   - **Sandboxed Execution (`sandboxRunner.ts`)**: Zero shell interpolation (`shell: false`), strict binary allowlist in `process` mode, host secrets stripped from `env`, timeout & output byte limits, and hardened non-root Docker execution (`--network=none --cap-drop=ALL --read-only --pids-limit=64 --memory=512m`) when `SANDBOX_DRIVER=docker`.

---

## Running Locally & Building for Android / iOS

### 1. Start the Cloud Sandbox Backend (optional for On-Device mode, required for Terminal/Git)
```powershell
cd D:\Subrat\antigravity-mobile\backend
npm install
npm test
npm run dev
```
For production deployment with Docker isolation, deploy `backend/Dockerfile` + `backend/docker-compose.yml` behind an HTTPS reverse proxy (Caddy, Nginx, Cloud Run, or Fly.io) with `JWT_SECRET` set to a 64-character random string.

### 2. Run the Mobile App (Android & iOS via Expo Go / Dev Client)
```powershell
cd D:\Subrat\antigravity-mobile\mobile
npm install
npx expo start
```
Scan the QR code in **Expo Go** on Android or iOS, open the **Vault** tab, paste your Gemini API key, and start coding.

### 3. Free ($0) Distribution Options (No Play Store $25 or Apple $99 Fee Required)
- **Android `.apk` (Free via GitHub Releases / direct install):**
  - Prebuilt APK: `dist/antigravity-mobile-release.apk`
  - Upload to a GitHub Release so any Android user can download & install directly.
- **iOS & Android Web/PWA (Free via GitHub Pages / Cloudflare Pages / Vercel):**
  - Exported static PWA bundle: `dist/web/` (`npm run build:web` inside `mobile/`)
  - Push to GitHub and enable **Settings → Pages → Source: GitHub Actions** (uses `.github/workflows/deploy-pages.yml`) — automatically deploys for free for both iOS Safari ("Add to Home Screen") and Android Chrome ("Install App").
  - Or drag-and-drop `dist/web/` onto Cloudflare Pages / Netlify Drop for instant free HTTPS hosting.

### 4. Optional Paid Store Builds (EAS Build)
```powershell
cd D:\Subrat\antigravity-mobile\mobile
npx eas-cli login
npx eas-cli build --platform android --profile production
npx eas-cli build --platform ios --profile production
```
