# ClipFlow Firestore Security Spec

## Data Invariants
1. Every document lives strictly under `/users/{userId}/...` where `userId == request.auth.uid`.
2. Unauthenticated requests are denied on all paths.
3. Cross-user reads, lists, writes, updates, and deletes are strictly denied.
4. `ownerId` must equal `request.auth.uid` on create and remain immutable on update.
5. `id` path parameters are hardened with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
6. All string fields enforce explicit `.size()` bounds; all list fields enforce explicit `.size()` bounds and first-element type checks when non-empty.
7. Updates use `isValid*()` validation blueprints wrapping action-scoped `affectedKeys().hasOnly(...)` gates.
8. Unknown/shadow fields are rejected on create via `hasOnly(...)`.
9. No API keys, OAuth client secrets, or access tokens are ever stored in Firestore.

## Dirty Dozen Attack Payloads (All Must Be Denied)
1. Unauthenticated read of `/users/u1/clips/c1`.
2. User `u2` reading `/users/u1/workspace/settings`.
3. User `u2` listing `/users/u1/clips`.
4. User `u1` creating a clip with `ownerId: "u2"`.
5. User `u1` updating a clip to change `ownerId` from `"u1"` to `"u2"`.
6. User `u1` injecting a shadow field (`isAdmin: true`) into `/users/u1/workspace/settings`.
7. User `u1` injecting a 10,000-char hook string into `/users/u1/clips/c1`.
8. User `u1` creating a document with an oversized or invalid ID (`bad id!!`).
9. User `u1` setting `status: "hacked"` on a clip.
10. User `u1` setting `bannedWords` to an array with > 400 items.
11. User `u1` changing `createdAt` during a clip update.
12. User `u1` writing to an undeclared path `/users/u1/secrets/token`.
