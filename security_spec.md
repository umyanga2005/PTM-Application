# Dragon DevDesk Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Only Google Sign-In accounts with verified email `isurukarunarathna2050@gmail.com` (`request.auth.token.email_verified == true && request.auth.token.email == 'isurukarunarathna2050@gmail.com' && request.auth.token.firebase.sign_in_provider == 'google.com'`) may read or write any collection.
2. Every document belongs to `request.auth.uid` (`user_id == request.auth.uid`), which is immutable after creation.
3. Document IDs must match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
4. All strings enforce strict `.size()` bounds and all numeric amounts enforce finite numeric ranges.
5. `created_at` / `allocated_at` must equal `request.time` on creation and remain immutable.
6. Draft invoices can edit line details; issued invoices protect financial fields and terminal (`paid`, `void`) states are locked.
7. Quotations lock edits and line-item mutations once `status == 'converted'`.
8. `timeEntries` validate positive `duration_seconds` (`1..864000`) and non-negative `hourly_rate` (`>= 0`) and validate parent `project_id`/`task_id` ownership on creation.
9. `encryptedBackups` are strictly client-encrypted (`algorithm == 'AES-256-GCM'`) with bounded ciphertext (`1..900000` chars) and immutable payloads (`update: false`).
10. `taskActivity`, `payments`, `advances`, `advanceAllocations`, `encryptedBackups`, and `auditLog` are append-only (no client updates).

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Unauthenticated read/write**: `request.auth == null` -> `PERMISSION_DENIED`.
2. **Wrong Google email**: `email == 'attacker@gmail.com', email_verified == true` -> `PERMISSION_DENIED`.
3. **Unverified email spoofing**: `email == 'isurukarunarathna2050@gmail.com', email_verified == false` -> `PERMISSION_DENIED`.
4. **Non-Google provider**: `sign_in_provider == 'password'` -> `PERMISSION_DENIED`.
5. **Identity spoofing on create**: `user_id == 'other-uid'` -> `PERMISSION_DENIED`.
6. **Shadow/ghost field injection**: `{ ...validTask, isAdmin: true }` -> `PERMISSION_DENIED` (`hasOnly` check).
7. **ID poisoning**: Document ID longer than 128 chars or containing spaces/`$` -> `PERMISSION_DENIED`.
8. **Client timestamp forgery**: `created_at != request.time` -> `PERMISSION_DENIED`.
9. **Immutable owner mutation**: `update` changing `user_id` -> `PERMISSION_DENIED`.
10. **Issued invoice tampering**: `update` modifying `total_amount` on an `issued` invoice -> `PERMISSION_DENIED`.
11. **Converted quotation / terminal invoice tampering**: `update` modifying a `converted` quotation or `paid`/`void` invoice -> `PERMISSION_DENIED`.
12. **Blanket list scraping or orphaned time entry / quote item**: Unscoped `list` query or creating `timeEntries` pointing to non-existent `task_id` -> `PERMISSION_DENIED`.
