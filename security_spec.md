# Zetammations & Lambdafiles Firestore Security Specification

## Data Invariants
1. Every document under `/users/{userId}/private/account` belongs exclusively to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. Every document under `/users/{userId}/lambdafiles/{fileId}` must have `id == fileId`, `ownerId == userId == request.auth.uid`, bounded strings, valid folder/storage enums, and server timestamps (`request.time`).
3. No blanket `isSignedIn()` reads or client-delegated `allow list` rules exist; every query evaluates `existing().ownerId == request.auth.uid`.
4. Embedded `contentBase64` payloads are strictly bounded to `<= 850000` characters to respect Firestore document size limits.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/uid1/lambdafiles/f1`.
2. Authenticated user (`uid2`) reading/listing `/users/uid1/lambdafiles`.
3. Spoofed `ownerId`: user `uid1` creating `/users/uid1/lambdafiles/f1` with `ownerId: "uid2"`.
4. Unverified email user (`email_verified: false`) writing to `/users/uid1/lambdafiles/f1`.
5. Shadow field injection: adding unexpected key `isAdmin: true` to `account` or `lambdafiles` create payload.
6. Oversized document ID (`fileId` > 128 chars or containing spaces/slashes).
7. Oversized `contentBase64` (> 850000 bytes) attempting resource exhaustion.
8. Client-forged `createdAt` timestamp (`createdAt != request.time`) on create.
9. Immutable field mutation on update: changing `ownerId`, `id`, `sha256`, or `createdAt` during rename.
10. Arbitrary folder injection (`folder: "../../etc"` outside allowed enum).
11. Unauthenticated or cross-user read of `/users/uid1/private/account` email PII.
12. Collection list attempt on `/users/uid1/private`.
