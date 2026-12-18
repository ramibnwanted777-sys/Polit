# PROJECT_PROGRESS — POLIT / ORDERPILOT AI

Last Updated: 2026-12-18
Target Runtime: Cloudflare Workers Free Plan (`src/worker/index.ts` -> Hono `src/worker/app.ts` + Vite SPA) + Express dev parity (`server.ts`)
Target Firebase Project: `order-pilot-ai-972df` (`order-pilot-ai-972df.firebaseapp.com`, `(default)` DB)

---

## Stage Execution Status

- [x] **Stage 1**: Full System & Codebase Audit + `/PROJECT_PROGRESS.md` creation (`DONE`)
- [x] **Stage 2**: Fix Build, TypeScript (`tsc`), Worker Compatibility, & Broken Stubs (`expressAuth`, `supportService`, `supabaseAdmin`, `geminiChat`) (`DONE`)
- [x] **Stage 3**: Database Reconciliation, Strict Multi-Tenancy, Auth & Trial Consistency (`DONE`)
- [x] **Stage 4**: Super Admin Centralization & Security Enforcement (`DONE`)
- [x] **Stage 5**: Subscriptions, 7-Day Free Trial, Manual Payment & Private Proof Protection (`DONE`)
- [x] **Stage 6**: Product Catalog Multi-Images + AI Visual Product Search (`DONE`)
- [x] **Stage 7**: AI Employee Configuration & Store-Controlled Recommendations (`DONE`)
- [x] **Stage 8**: Voice Note Transcription & TTS (Real Gemini STT + Honest Browser SpeechSynthesis Fallback) (`DONE`)
- [x] **Stage 9**: Facebook Messenger Integration & Live Inbox Sync (`DONE`)
- [x] **Stage 10**: Orders, Mandatory Human Approvals, Notifications, Automations & Real Analytics (`DONE`)
- [x] **Stage 11**: Full UI/UX, Arabic RTL, French & English Polish + Bundle Optimization & Mobile Verification (`DONE`)
- [x] **Stage 12**: End-to-End Security Audit, Browser Verification (`playwright-cli`), & Final Arabic Status Report (`DONE`)

---

## Implemented Changes & Verification Summary (Stages 2–12)

### Stage 2–3: Core Build, Worker Runtime & Persistence Parity
- **`src/shared/geminiChat.ts`**: Restored `FREE_GEMINI_CHAT_MODELS`, `GEMINI_CHAT_ROLE_PRESETS`, `isAllowedFreeChatModel`, `normalizeChatHistory`, `formatGeminiClientError`.
- **`src/server/expressAuth.ts`**: Implemented strict `requireAuthenticatedUser`, `requirePlatformAdmin`, `requireSuperAdmin` RBAC delegating to `verifyAdminBearerToken`.
- **`src/server/supportService.ts`**: Replaced in-memory stub with Firestore REST persistence (`supportConversations`, `supportMessages`) and strict per-user/admin access enforcement.
- **`src/server/supabaseAdmin.ts`**: Implemented Cloudflare Worker–safe Supabase admin client & token verification.
- **`src/services/firebaseClient.ts` (`createBusinessInFirestore`)**: Replaced hardcoded 14-day trial with `loadBusinessSubscriptionFromFirestore` enforcing configurable `trialDurationDays` (default `7`) and SHA-256 `trialClaims` anti-abuse tracking.
- **`src/components/OrdersPage.tsx`**: Added Firestore `saveOrderToFirestore` write alongside Supabase when `isCloudAuth` is Firebase.

### Stage 6: Multi-Image Products (up to 4) & AI Visual Product Search
- **Schema & Security Rules (`src/shared/types.ts`, `firebase-blueprint.json`, `firestore.rules`, `DRAFT_firestore.rules`)**: Added `images?: string[]` (max 4, `<= 160000` chars per image) and `imageUrl` whitelisting.
- **Persistence & UI (`src/services/firebaseClient.ts`, `src/services/supabaseClient.ts`, `src/App.tsx`, `src/components/ProductsPage.tsx`)**: Up to 4 compressed JPEG images per product, primary Star selection, individual photo removal, and `+N` badge.
- **Gemini Vision + Catalog Matching (`src/shared/visualSearch.ts`, `src/server/providers.ts`, `src/server/messengerService.ts`, `server.ts`, `src/worker/app.ts`)**: Added `analyzeProductImageWithGemini` (Gemini 4 Hydrogen / 3.5 Flash Lite), `fetchSafeRemoteAttachment` (SSRF-safe HTTPS fetcher), `matchCatalogProductsByVisualAttributes`, and `/api/ai/visual-search` + image support on `/api/ai/reply`, `/api/ai/reply/stream`, and Messenger webhooks.

### Stage 7: Store-Controlled AI Product Recommendations
- Added 6 recommendation controls (`recommendProducts`, `maxRecommendations`, `showProductPrices`, `showProductImages`, `hideOutOfStockRecommendations`, `prioritizePromos`) across `src/shared/types.ts`, `src/data/workspaceTemplates.ts`, `src/shared/autopilot.ts`, `src/components/AiEmployeePage.tsx`, and enforced them in `buildGroundedSystemInstruction` (`src/server/platformAiManager.ts`).

### Stage 8: Real Voice Transcription & Honest TTS
- **`src/server/voiceService.ts`**: Replaced fake stub with MIME/size validation (<= 5MB), `@google/genai` multimodal transcription (`gemini-3.5-transcribe` -> `gemini-4-hydrogen`), explicit `503` when `GEMINI_API_KEY` is missing, Darija/Arabic/Arabizi/French/English normalization, and `501` status on `synthesizeSpeech` (eliminating dummy WAV bytes so `src/shared/voiceClient.ts` uses browser `window.speechSynthesis`).
- **`src/server/messengerService.ts`**: Incoming Messenger `audio` attachments are fetched via SSRF-safe HTTPS and transcribed via `transcribeVoiceAudio` before AI reply generation.

### Stage 11–12: Final Verification Results (2026-12-18)
- `eslint firestore.rules`: PASSED (0 errors)
- `tsc --noEmit` + strict server/worker `tsc`: PASSED (0 errors)
- `tsx --test src/shared/*.test.ts src/server/*.test.ts src/worker/*.test.ts`: **87 / 87 PASSED**
- `esbuild src/worker/index.ts --bundle --format=esm --platform=neutral --conditions=workerd --main-fields=browser,module,main`: PASSED (Cloudflare Worker–compatible ESM bundle)
- `vite build` (`compile_applet`) with `manualChunks`: PASSED
- `playwright-cli` live check at `1440x900` & `390x844` (Arabic RTL + FR/EN switch + Dark Mode + Firebase Config Modal): PASSED with **0 console errors**; Firebase runtime project conflict banner accurately surfaces `gen-lang-client-0647965242` vs `order-pilot-ai-972df` until real `order-pilot-ai-972df` Web App keys / Firestore SA / Meta secrets are supplied in environment.
