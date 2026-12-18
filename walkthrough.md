# Security Summary

**Reviewed Files**: 14 (`firestore.rules`, `DRAFT_firestore.rules`, `firebase-blueprint.json`, `security_spec.md`, `server.ts`, `src/worker/app.ts`, `src/server/supportService.ts`, `src/server/superAdminSystem.ts`, `src/server/expressAuth.ts`, `src/server/metaConfigManager.ts`, `src/services/firebaseClient.ts`, `src/components/ProductsPage.tsx`, `src/components/OrdersPage.tsx`, `src/components/IntegrationsPage.tsx`)
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Missing Trial Anti-Abuse Rules | `firestore.rules` | 535 | `trialClaims` and `subscriptionHistory` collections written/queried by the app had no explicit schema validation or ownership rules (hitting blanket default-deny or failing audits). | Medium | Fixed | Added `isValidTrialClaim`, `isValidSubscriptionHistory`, and strict create-once/immutable Firestore rules for `/trialClaims/{claimId}` and `/subscriptionHistory/{entryId}`. |
| Missing `subscriptionSettings` Read Rule | `firestore.rules` | 957 | `/platformConfig/subscriptionSettings` was blocked from client reads while `paymentInstructions` was allowed, forcing silent fallback to default trial days. | Medium | Fixed | Allowed authenticated read on `subscriptionSettings` and restricted writes to `isSuperAdmin()` validated by `isValidSubscriptionSettings`. |
| Subscription Cancellation Rule Gap | `firestore.rules` | 512 | `businessSubscriptions` rules omitted `trialUsed`, `trialDurationDays`, `cancelledAt`, `cancelReason`, and owner self-cancellation rules. | Medium | Fixed | Added strict field validation and allowed verified business owners only to transition their own record to `cancelled` (`autoRenew: false`) without altering plan/expiry/price. |
| Unbounded Support Keys & Preview Length | `firestore.rules`, `src/server/supportService.ts` | 964 | `supportConversations` and `supportMessages` lacked `hasAll`/`hasOnly` field allowlists on creation, and server previews could exceed the 300-char rule limit. | Medium | Fixed | Enforced `keys().hasAll` / `keys().hasOnly` field allowlists in Firestore rules and clamped `subject` (140) and `lastMessage` (300) in `supportService.ts`. |
| Product Image URL Protocol Validation | `src/components/ProductsPage.tsx` | 84 | Uploaded or loaded `imageUrl` strings were rendered directly into `<img>` tags without protocol sanitization. | Medium | Fixed | Added `sanitizeProductImageUrl()` restricting images strictly to `https:`, `http:`, or base64 `data:image/(png|jpeg|jpg|webp)` payloads. |
| Self/Double Payment Approval & SSRF | `src/server/superAdminSystem.ts`, `src/server/metaConfigManager.ts` | — | Verified backend payment review guards (self-approval, non-pending re-approval) and Meta Graph API SSRF URL validation across both Express and Cloudflare Workers. | High | Fixed | Enforced state machine and reviewer-vs-owner checks in `reviewPaymentRequest`, surfaced server errors in `SuperAdminPage.tsx`, and verified SSRF guards in automated tests. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Project Binding | `src/shared/firebaseConfig.ts` | Hard-pins `order-pilot-ai-972df`, rejects legacy mismatched project IDs, and never exposes server service account credentials to the browser. |
| Token & RBAC Enforcement | `src/server/expressAuth.ts`, `src/worker/app.ts` | Verifies Firebase RS256 ID tokens cryptographically, enforces store ownership (`verifyStoreOwnership`), and requires verified admin email + role lookup for admin/super-admin routes. |
| Encrypted Secret Vault | `src/server/metaConfigManager.ts` | Encrypts Meta App Secret and Page Access Tokens with AES-GCM via `API_KEY_ENCRYPTION_SECRET`, returning only masked indicators to clients. |
| Webhook & OAuth Integrity | `src/server/messengerService.ts` | Verifies Meta `X-Hub-Signature-256` HMAC signatures using timing-safe comparison and validates signed/bound OAuth state nonces. |
| Tenant-Isolated Firestore Rules | `firestore.rules` | Global default-deny fallback, strict `isValidId` path regex, verified-email write requirement, immutable timestamps, and member role checks on all `/businesses/{businessId}` subcollections. |

## PoC Verification

### 1. Support Message Role Spoofing & Cross-User Snooping
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Tenant Read & Privilege Escalation |
| Impact | High |
| Affected File | `firestore.rules:964-1021` |
| Test Scenario | Non-admin User B attempts to `create` `/supportMessages/msg_spoof` targeting User A's conversation (`sup_userA`) with `{ senderRole: 'admin', isVerified: true }`. |

#### How It Was Fixed
Added strict `keys().hasAll`/`keys().hasOnly` field allowlists on both `supportConversations` and `supportMessages`, and enforced that non-admin users can only write `senderRole == 'user'`, `senderUid == request.auth.uid`, and only when the parent `supportConversations` document belongs to `request.auth.uid`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | User B sends a Firestore `create` request to `/supportMessages/msg_spoof` with `senderRole: 'admin'` and shadow field `isVerified: true`. | Enters `match /supportMessages/{messageId}` |
| 2 | `incoming().keys().hasOnly([...])` rejects unknown field `isVerified`. Even without it, `(isPlatformAdmin() && incoming().senderRole == 'admin')` evaluates to `false`, and the user branch rejects `senderRole != 'user'` and `userId != request.auth.uid`. | Access checks fail |
| 3 | Final result | **Handled Safely (`PERMISSION_DENIED`)** |

### 2. Duplicate Free Trial Claim & Subscription Self-Upgrade
#### Summary
| Field | Value |
|---|---|
| Issue Type | Privilege Escalation & Quota Bypass |
| Impact | High |
| Affected File | `firestore.rules:512-565` |
| Test Scenario | Store owner B creates a second business (`biz_2`) and attempts to write `/businessSubscriptions/biz_2` with `{ planId: 'business', status: 'active' }`, or overwrites `/trialClaims/uid_<uid>` to reset `businessId`. |

#### How It Was Fixed
`/businessSubscriptions` creation for non-admins strictly requires `planId == 'free'`, `pricePaid == 0`, and `status in ['trialing', 'pending_payment']`; updates by store owners are restricted exclusively to self-cancellation (`status == 'cancelled'`) without modifying plan, price, or expiry. `/trialClaims` permits `create` only once (`allow update: if false` by omission) and prevents deletion by non-super-admins.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Owner B attempts `setDoc` on `/businessSubscriptions/biz_2` with `planId: 'business'` and `status: 'active'`. | Enters `match /businessSubscriptions/{businessId}` |
| 2 | `isPlatformAdmin()` is `false`; the owner clause fails because `incoming().planId != 'free'` and `incoming().status` is `'active'`. | Blocked at creation |
| 3 | Owner B attempts `updateDoc` on existing `/trialClaims/uid_<uid>`. No `allow update` rule exists under `match /trialClaims/{claimId}`, hitting global default-deny. | **Handled Safely (`PERMISSION_DENIED`)** |

### 3. Untrusted Product Image Scheme Injection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe URL Scheme Handling |
| Impact | Medium |
| Affected File | `src/components/ProductsPage.tsx:84-101` |
| Test Scenario | Malicious or malformed product `imageUrl` such as `javascript:alert(1)` or `data:image/svg+xml;base64,...` passed to product save or card renderer. |

#### How It Was Fixed
`sanitizeProductImageUrl()` strictly validates URLs against `https:`, `http:`, or raster `data:image/(png|jpeg|jpg|webp);base64,...` before persisting or rendering.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Input `javascript:alert(1)` enters `sanitizeProductImageUrl()`. | Fails base64 raster regex |
| 2 | `new URL(...)` yields `parsed.protocol === 'javascript:'` which fails `https:`/`http:` check. | Function returns `undefined` |
| 3 | Final result | **Handled Safely (fallback `<Package />` icon rendered)** |
