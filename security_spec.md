# Security Specification — Mamlakat Al-Ghadha POS Cloud Sync

## Data Invariants
1. Every store document lives at `/stores/{storeId}` where `storeId == request.auth.uid` and `ownerId == request.auth.uid`.
2. Every subcollection document (`products`, `customers`, `sales`, `shifts`) requires an existing parent `/stores/{storeId}` owned by `request.auth.uid` and `ownerId == request.auth.uid`.
3. `ownerId` and `createdAt` are immutable on every update.
4. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. All writes require verified Google authentication (`request.auth.token.email_verified == true`).
6. All IDs match `^[a-zA-Z0-9_\-]+$` and are at most 128 characters.
7. Every string field enforces strict `.size()` caps; no base64 images are stored in Firestore.
8. Arrays (`payments`, `items`) enforce bounded `.size()` limits and first-element type validation.
9. `allow list` queries evaluate `resource.data.ownerId == request.auth.uid` and `storeId == request.auth.uid` directly without relying on client filtering.
10. Customer PII (`phone`, `notes`, `payments`) is strictly owner-only (`get` and `list`).
11. Unknown/shadow fields are rejected via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.
12. Sales records cannot be updated to mutate financial history; only owner delete is permitted for cleanup/reset.

## Dirty Dozen Adversarial Payloads
1. Unauthenticated read of `/stores/uid123/products/p1` -> `PERMISSION_DENIED`.
2. Unverified email (`email_verified: false`) writing `/stores/uid123` -> `PERMISSION_DENIED`.
3. Cross-tenant read/list of `/stores/otherUid/products` by `uid123` -> `PERMISSION_DENIED`.
4. Identity spoofing: creating product under `/stores/uid123/products/p1` with `ownerId: "victimUid"` -> `PERMISSION_DENIED`.
5. Shadow field injection: adding `isAdmin: true` on `Store` create -> `PERMISSION_DENIED`.
6. Ghost update: updating `ownerId` or `createdAt` on an existing `Product` -> `PERMISSION_DENIED`.
7. Client timestamp forgery: setting `updatedAt` to a custom past timestamp instead of `request.time` -> `PERMISSION_DENIED`.
8. Poisoned document ID: `productId` containing spaces, slashes, or 200 characters -> `PERMISSION_DENIED`.
9. Value poisoning: setting `price: -50` or `price: "free"` on a `Product` -> `PERMISSION_DENIED`.
10. Oversized payload: `shopName` with 500 characters or `items` array with 250 elements -> `PERMISSION_DENIED`.
11. Orphaned subcollection write: creating `/stores/uid123/products/p1` when `/stores/uid123` does not exist -> `PERMISSION_DENIED`.
12. PII cross-account read: `uidB` reading `/stores/uidA/customers/c1` -> `PERMISSION_DENIED`.
