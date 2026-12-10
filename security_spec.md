# OrderPilot AI — Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every business-owned document under `/businesses/{businessId}/...` belongs strictly to `{businessId}` and includes a matching `businessId` string field. No user who is neither the `ownerId` of `/businesses/{businessId}` nor an active member in `/businesses/{businessId}/members/{uid}` may read or write any document inside that tenant.
2. **PII Isolation**: User email, phone, and account deletion requests live under `/users/{userId}/private/info`, accessible only to `{userId}` or verified platform admin.
3. **Immutable Ownership & Timestamps**: `ownerId`, `businessId`, and `createdAt` cannot be modified after creation (`incoming().createdAt == existing().createdAt`). Creation timestamps must equal `request.time`.
4. **Role Escalation Prevention**: A user cannot create or modify a `BusinessMember` record to elevate themselves to `owner` or `admin` unless they are already the verified `ownerId` of `/businesses/{businessId}`.
5. **Order Approval & Terminal State Lock**: Orders in terminal states (`delivered`, `cancelled`, `rejected`) cannot be mutated by non-admin members; unapproved orders cannot be transitioned directly to `submitted_to_delivery` without passing through `approved`.
6. **Verified Email Mandate**: All authenticated Firestore writes require `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get(/businesses/bizA/orders/ord1)` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Product Inject**: User B attempts `create(/businesses/bizA/products/p99, { businessId: 'bizA', ... })` -> `PERMISSION_DENIED`.
3. **Business ID Mismatch**: Member of `bizA` attempts `create(/businesses/bizA/products/p1, { businessId: 'bizB', ... })` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Owner sends `create(/businesses/bizA/products/p1, { ..., isVerified: true })` -> `PERMISSION_DENIED` (`hasOnly` rejects unknown keys).
5. **Privilege Escalation**: Support Agent attempts `update(/businesses/bizA/members/agentUid, { role: 'owner' })` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Attacker targets `/businesses/bizA/orders/${'a'.repeat(500)}` -> `PERMISSION_DENIED` (`isValidId` max 128 chars).
7. **Unbounded String / Denial of Wallet**: Attacker writes 50KB description into `product.name` -> `PERMISSION_DENIED` (`size() <= 160`).
8. **Unverified Email Write**: Authenticated user with `email_verified: false` writes `/businesses/bizB` -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: User creates order with `createdAt: '2020-01-01'` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Terminal Order Mutation**: Support Agent attempts to mutate `status` on an order whose `status == 'delivered'` -> `PERMISSION_DENIED`.
11. **PII Leak**: User B attempts `get(/users/userA/private/info)` -> `PERMISSION_DENIED`.
12. **Blanket List Query**: User B attempts `list(/businesses)` without `ownerId == request.auth.uid` -> `PERMISSION_DENIED`.
