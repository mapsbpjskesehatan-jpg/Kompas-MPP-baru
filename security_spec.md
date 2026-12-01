# Security Specification — KOMPAS MPP Cloud Firestore

## 1. Data Invariants
1. **Authentication & Verification**: All reads and writes require an authenticated Firebase Auth user (`request.auth != null`) with a verified email (`request.auth.token.email_verified == true`). Unauthenticated access is denied globally.
2. **PII Isolation**: `/users/{userId}` containing user email is strictly isolated to `request.auth.uid == userId` or verified admin. No public or cross-user list queries are allowed on `/users`.
3. **Identity & Ownership Integrity**: Every `MppWorkspace`, `MppSheetTab`, `MppSheetChunk`, `MppColumnMapping`, and `MppManualEntry` document enforces `ownerUid == request.auth.uid` on creation, and `ownerUid` + parent relational keys (`workspaceId`, `sheetDocId`, `createdAt`) are immutable after creation.
4. **Master Gate Relational Sync**: All subcollections under `/mpp_workspaces/{workspaceId}` (`sheets`, `chunks`, `mappings`, `entries`) verify the parent document exists via `exists()` and validate parent ownership via `get()` on single-document operations (`get`, `create`, `update`, `delete`).
5. **List Query Cost & Scope Guard**: `allow list` never invokes `get()` or `exists()` and strictly evaluates `existing().ownerUid == request.auth.uid || isBootstrappedAdmin()`.
6. **Terminal State Locking**: On `MppManualEntry`, once `status == 'archived'`, non-admin users cannot perform further updates.
7. **Temporal & Volumetric Bounds**: All `createdAt` / `updatedAt` timestamps must equal `request.time`. All IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars), strings have explicit `.size()` bounds, and chunk row arrays are bounded (`<= 150`).
8. **Hashed Credential Storage**: `MppAuthCredential` only stores salted PBKDF2-SHA256 digests (`passwordSalt`, `passwordHash`, `iterations >= 100000`), never plaintext passwords, disables `list` queries (`allow list: if false`), and restricts `get`/`create`/`update`/`delete` strictly to the verified workspace owner or bootstrapped admin.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Read/Write**: `request.auth == null` reading `/mpp_workspaces/kompas_mpp_default` or `/mpp_workspaces/kompas_mpp_default/auth_credentials/single_login` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `request.auth.token.email == 'maps.bpjskesehatan@gmail.com'` with `email_verified: false` -> `PERMISSION_DENIED`.
3. **PII Cross-User Read**: User B (`uid_b`) reading `/users/uid_a` -> `PERMISSION_DENIED`.
4. **Self-Assigned Admin Escalation**: User B creating `/admins/uid_b` with `{ role: 'admin' }` -> `PERMISSION_DENIED`.
5. **Ghost Field Shadow Write**: Creating an `MppManualEntry` with all valid fields plus `{ isVerified: true }` -> `PERMISSION_DENIED` (`hasOnly` rejection).
6. **Identity Spoofing**: User B creating an `MppManualEntry` with `ownerUid: 'uid_a'` -> `PERMISSION_DENIED`.
7. **Orphaned Subcollection Write**: Creating `/mpp_workspaces/nonexistent_ws/entries/e1` -> `PERMISSION_DENIED` (`exists()` parent check fails).
8. **ID Poisoning**: Creating `/mpp_workspaces/kompas_mpp_default/entries/../../etc` or a 1,500-char doc ID -> `PERMISSION_DENIED` (`isValidId` fails).
9. **Client Timestamp Tampering**: Creating `MppManualEntry` with `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Immutable Owner Tampering on Update**: Updating `MppManualEntry` to change `ownerUid` or `createdAt` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: Updating `MppManualEntry` `jumlahTransaksi` to a string or negative number, or `MppAuthCredential` with weak `iterations < 100000` or non-hex hash -> `PERMISSION_DENIED`.
12. **Terminal State Bypass**: Non-admin updating an `MppManualEntry` whose existing `status == 'archived'` -> `PERMISSION_DENIED`.
