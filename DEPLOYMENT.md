# OrderPilot AI (POLIT) — Cloudflare Workers & Firebase Deployment Guide

## 1. Architecture Summary

- **Frontend**: React 19 + TypeScript + Vite 8 (`./dist` static assets served via Cloudflare `ASSETS` binding)
- **Backend / Edge API**: Hono on Cloudflare Workers (`src/worker/index.ts` -> `src/worker/app.ts`) with `nodejs_compat`
- **Target Cloudflare Worker**: `https://polit.ramibnwanted777.workers.dev` (Workers Free Plan compatible)
- **Target Firebase Project**: `order-pilot-ai-972df` (Firestore Database ID: `(default)`)
- **Primary Persistence & Encryption**:
  - Server-side state (store channels, encrypted secrets, OAuth state/sessions, platform AI providers, Messenger inboxes, admin/billing records) persists via Firestore REST API (`src/server/firestoreRest.ts`) authenticated with a Google Service Account JWT signed via Web Crypto (`RS256`).
  - Sensitive tokens/keys are encrypted at rest with AES-256-GCM (`src/server/cryptoVault.ts`) using `API_KEY_ENCRYPTION_SECRET`.
  - Browser Firestore CRUD operates directly under owner/tenant-scoped paths protected by `firestore.rules`.

---

## 2. Important Note on `firebase-applet-config.json` vs `order-pilot-ai-972df`

In the AI Studio workspace export, `firebase-applet-config.json` contains sandbox project values (`gen-lang-client-0647965242` / custom database ID).

Before building the frontend (`npm run build`) for production on Cloudflare Workers, **do one of the following**:

1. **Recommended (Build-Time Env Vars)**: Export your real `order-pilot-ai-972df` Firebase Web App configuration as `VITE_FIREBASE_*` variables during `npm run build`:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_AUTH_DOMAIN=order-pilot-ai-972df.firebaseapp.com`
   - `VITE_FIREBASE_PROJECT_ID=order-pilot-ai-972df`
   - `VITE_FIREBASE_STORAGE_BUCKET=order-pilot-ai-972df.firebasestorage.app`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_DATABASE_ID=(default)`
2. **Or** restore your original `order-pilot-ai-972df` values inside `firebase-applet-config.json` on your `main` branch.

---

## 3. Configure Cloudflare Worker Secrets

`wrangler.jsonc` already includes non-secret runtime `vars`:
- `APP_URL = "https://polit.ramibnwanted777.workers.dev"`
- `FIREBASE_PROJECT_ID = "order-pilot-ai-972df"`
- `FIREBASE_DATABASE_ID = "(default)"`
- `META_GRAPH_API_VERSION = "v21.0"`

Set the required secrets on Cloudflare Workers (never commit real values):

```bash
npx wrangler secret put API_KEY_ENCRYPTION_SECRET
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_EMAIL
npx wrangler secret put FIREBASE_PRIVATE_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put META_APP_ID
npx wrangler secret put META_APP_SECRET
npx wrangler secret put META_WEBHOOK_VERIFY_TOKEN
```

### Optional Secrets (if used in your environment)

```bash
# Optional extra Identity Toolkit revocation lookup / fallback for Firebase ID tokens
npx wrangler secret put FIREBASE_API_KEY

# Optional Super Admin / RBAC overrides
npx wrangler secret put SUPER_ADMIN_EMAIL
npx wrangler secret put ADMIN_EMAILS
npx wrangler secret put SUPER_ADMIN_BOOTSTRAP_SECRET

# Optional Platform AI daily cap per business (numeric)
npx wrangler secret put PLATFORM_AI_DAILY_LIMIT_PER_BUSINESS

# Optional Supabase integration (only if using Supabase Auth / store activation tables)
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put SUPABASE_ANON_KEY
```

**Note on `FIREBASE_PRIVATE_KEY`**: Paste the full PKCS#8 private key (`-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----`). Both literal newlines and escaped `\n` sequences are supported by `src/server/firestoreRest.ts`.

---

## 4. Deploy Firestore Security Rules (Firebase Project: `order-pilot-ai-972df`)

Review `firestore.rules` first, then validate and deploy explicitly to `order-pilot-ai-972df`:

```bash
npx eslint firestore.rules
firebase use order-pilot-ai-972df
firebase deploy --only firestore:rules
```

Note:
- Client writes on user and business collections require `request.auth.token.email_verified == true` (`isVerified()`). Unverified email/password signups cannot create/edit cloud records until their email is verified (Google sign-in accounts are verified automatically).
- Server-managed collections (`serverPlans`, `serverSubscriptions`, `serverPaymentRequests`, `serverUsers`, `serverBusinesses`, `serverAuditLogs`, `serverAdminRoles`, `channelConnections`, `webhookEvents`, `platformConfig`, `businessSecrets`, `platformAiProviders`, `aiDailyQuotas`, `metaOAuthStates`, `metaOAuthSessions`, `storeContexts`, `messengerInboxes`) are denied to client SDK access by the global default-deny rule and accessed strictly by the Worker using your Firebase Service Account.

---

## 5. Build, Verify & Deploy to Cloudflare Workers

```bash
npm install
npx tsc --noEmit
npx eslint firestore.rules
npx tsx --test src/shared/*.test.ts src/server/*.test.ts src/worker/*.test.ts
npm run build
npx wrangler deploy --dry-run
npx wrangler deploy
```

After deployment, verify live endpoints:
- `GET https://polit.ramibnwanted777.workers.dev/api/health`
- `GET https://polit.ramibnwanted777.workers.dev/api/diagnostics/firebase`
