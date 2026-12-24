# VRYFD deep dive

Review date: 2026-12-24 (Asia/Calcutta)

Source reviewed: `akhilsabu-iiits/VRYFD`, default branch `DemoReady` (`3a93efc`).

This note is the working record of the architecture, the attendance flow, and the bugs found in the code. Fixes for the confirmed defects are in this repository.

## What the system is

VRYFD is an on-chain event attendance product. Organizers create events, attendees prove they were present, and the platform issues soulbound badges, VRYF token rewards, milestone NFTs, and certificates.

The stack is split into four parts:

| Layer | Role |
|---|---|
| `contracts/` | Solidity 0.8.24. `VryfdAttendance` (ERC-1155 attendance, certificates, milestones), `VryfdBadge` (ERC-721 soulbound POAPs), `VRYFToken` (ERC-20 rewards). |
| `backend/` | Express + Socket.io relayer. Holds the organizer/relayer keys, stores events in JSON files, and exposes REST routes under `/api`. |
| `frontend/` | Next.js 14 app with wagmi / RainbowKit. Marketplace, live session, organizer dashboard, claim, verify, admin. |
| `tests/` | Playwright API and UI specs. |

Supported networks in config: Gnosis (100), Polygon (137), Sepolia (11155111), Chiado (10200). Most backend reads still hard-code Sepolia env vars (`NEXT_PUBLIC_CONTRACT_ADDRESS`, `SEPOLIA_RPC`).

## How attendance is supposed to work

1. An organizer or admin creates an event through `POST /api/relay/createEvent`. The backend wallet pays gas and stores a 6-character join code.
2. The organizer starts the event. Check-in is allowed only while status is `live`.
3. An attendee enters the join code and signs an EIP-191 message. `POST /api/attendance/request-join` stores a pending request.
4. The organizer approves the request. The relayer calls `checkInFor` and records attendance on-chain.
5. After approval, the attendee can enter the live room. Badge and certificate claims happen later if the attendance threshold is met.

A second, older path still exists: join-code check-in through `/api/relay/joinCheckin`, then organizer confirmation through `/api/relay/confirmAttendee`.

## Contract notes

`VryfdAttendance` uses OpenZeppelin AccessControl. Organizer functions check `ORGANIZER_ROLE`. Gasless check-in, badge claim, and milestone claim require `RELAYER_ROLE` plus an EIP-712 signature. Soulbound tokens cannot be transferred.

`_recordAttendance` credits 100% attendance and mints 10 VRYF. Direct `checkIn` is organizer-only, which is the right on-chain gate. The backend is what currently fails to protect the same actions.

`VRYFToken` has a 1,000,000 supply cap. Reward mints from the attendance contracts are wrapped in `try/catch`, so a failed mint does not roll back attendance.

`VryfdBadge` mints one ERC-721 per attendee per event and blocks transfers in `_update`.

## Backend notes

Auth is a custom HS256 JWT. Users, invites, and email-claim tokens live in process memory, so a restart logs everyone out and drops unused invites.

Organizer routes in `relayer.js` are mixed: `createEvent`, `startEvent`, `endEvent`, `issueCertificate`, and `endMeeting` check a JWT. Many equally sensitive routes do not.

Admin routes use wallet signatures (`x-admin-address`, `x-admin-signature`, `x-admin-message`) or a shared `ADMIN_SECRET`. CORS currently allows only `Content-Type`, `Authorization`, and `X-API-Key`, so a browser cannot send the admin headers.

MongoDB is optional. Event state is also written to `backend/data/*.json`.

## Bugs found

Severity is based on whether an unauthenticated caller can change attendance, mint rewards, take over an account, or leak a secret.

### Critical

1. **Wallet login does not prove wallet ownership.**  
   `POST /api/auth/wallet-login` accepts `{ walletAddress }` with no signature. If that address is listed in `ADMIN_WALLETS`, the server issues an admin JWT. The same call also logs in as any wallet already linked to a user.  
   File: `backend/src/routes/auth.js`.

2. **Join codes are public.**  
   `GET /api/relay/events` returns every event, including `joinCode`. `GET /api/relay/join-code/:id` returns the code with no auth. The live page also renders the join code to attendees. Anyone who can open the API can skip the organizer's secret code.  
   Files: `backend/src/routes/relayer.js`, `frontend/src/app/(app)/live/[id]/page.tsx`.

3. **Organizer chain writes are unauthenticated.**  
   These routes call the relayer wallet with no JWT and no ownership check:
   - `POST /api/relay/markAttendance`
   - `POST /api/relay/confirmAttendee`
   - `POST /api/relay/confirmAllAttendees`
   - `POST /api/relay/issueCertificatesBulk`
   - `POST /api/relay/revokeCertificate`
   - `POST /api/relay/editEvent`
   - `POST /api/relay/cancelEvent`
   - `POST /api/relay/setCheckpoints`
   - `POST /api/relay/addRewardTier`
   - `POST /api/relay/fixBadgeURI`
   - `POST /api/relay/setMilestoneURIs`
   - `POST /api/relay/reset` (redeploys contracts and wipes event state)
   - `POST /api/relay/events` (replaces the entire event list)
   - `POST /api/relay/testCheckIn` (non-production, still unauthenticated)

   The live page itself calls `markAttendance` with no token after a session check-in, which bypasses the approval gate for the on-chain record.

4. **Email claim can mint attendance for any wallet.**  
   `POST /api/email-claim/send` and `/send-bulk` need no organizer login. `POST /api/email-claim/redeem` accepts a token plus any wallet address, with no signature, then calls `confirmAttendee`.

5. **A relayer private key and an Alchemy URL are committed.**  
   `tests/fixtures/config.ts` contains a full private key and a live-looking Alchemy RPC URL. Those credentials must be treated as burned and rotated. They are removed from this copy.

### High

6. **Any logged-in attendee can create events.**  
   `POST /api/relay/createEvent` checks only that a JWT is present, not that the role is organizer or admin.

7. **Invite tokens are not bound to the invited email.**  
   `consumeInvite` returns a role, and `/register` never checks that the registering email matches `invite.email`. Anyone with the link can become an organizer.

8. **Linking a wallet does not require a signature.**  
   `POST /api/auth/link-wallet` stores whatever address the client sends.

9. **JWT secret is random on every boot when unset.**  
   `JWT_SECRET` falls back to `crypto.randomBytes(32)`. Tokens die on restart, and the variable is missing from `.env.example`. Password and JWT comparisons are also not timing-safe.

10. **dotenv loads the wrong file for the documented setup.**  
    `backend/src/index.js` loads `../../.env` (repo root). The README says to copy `backend/.env.example` to `backend/.env`.

11. **CORS blocks the admin dashboard.**  
    Allowed headers omit `x-admin-address`, `x-admin-signature`, `x-admin-message`, and `x-admin-secret`.

12. **QR check-in routes crash.**  
    `qr.js` reads `chains.SUPPORTED_CHAINS`, which `chains.js` does not export. `/api/qr/checkin`, `/stats`, and `/export` throw. The stats mapper also reads `event.args.checkpoint`, which `PhysicalCheckIn` does not emit.

13. **Webinar attendance remints VRYF on every update.**  
    `recordWebinarAttendance` assigns `totalMinutesPresent = minutesPresent`, then mints if those two values are equal. That condition is always true, so each relayer update can mint another 10 VRYF. The function also skips the event start/end window.

14. **IPFS upload and metadata pin routes are open.**  
    Anyone can upload files and pin JSON through `/api/ipfs/*`. The organizer UI already sends a JWT; the server ignores it.

15. **Pending attendee lists and certificate CSV export are public.**  
    `GET /api/relay/pending-attendees/:id` and `GET /api/qr/:eventId/export` need no auth.

### Medium

16. **`package.json` `deploy:testnet` targets `polygonAmoy`, which is not in `hardhat.config.js`.** The README documents Sepolia.

17. **Hardhat `paths.tests` is `./test`, but the repo has `./tests` Playwright specs and no Hardhat tests.** `npm test` cannot run contract tests.

18. **Backend `npm test` points at `test/routes.test.js`, which does not exist.**

19. **API keys can be passed as `?api_key=`.** Query strings land in access logs and browser history.

20. **Socket.io `end-meeting` is unauthenticated.** Any connected client can end a room for everyone in it.

21. **Users, invites, join requests, and claim tokens are in memory.** A process restart drops them. Fine for a demo, not for a shared deployment.

22. **README claims an MIT license, and there is no `LICENSE` file.**

23. **Frontend and backend ABIs for `VryfdAttendance` differ in size.** The two copies can drift after a contract change.

24. **Join-code generation uses `Math.random`.** Acceptable for a demo code, weak if the code is the only attendance secret.

### Found on the second pass

25. **`GET /api/relay/deployedEvents` returned stored join codes** with no auth. The public event list had already been stripped; this second store had not.

26. **The public API returned `joinCode` on event list and detail** to any caller with an `events:read` key.

27. **`GET /api/attendance/event/:eventId/attendees` was public** and returned wallet addresses, emails, and names. The organizer dashboard called it with no token.

28. **Metadata pin routes were open.** `GET /api/metadata/badge/:eventId/pin` and the milestone pin route could spend the Pinata quota with no login.

29. **Any organizer could revoke any certificate.** `POST /api/relay/revokeCertificate` checked the organizer role and skipped event ownership.

30. **`POST /api/relay/endMeeting` did not close the event.** It set `status` and `active`, while live-status logic reads `lifecycleStatus`. The ownership check was also case-sensitive and ignored the `organizer` field.

31. **Any participant in a live room could emit `end-meeting`.** The earlier fix only required the socket to be in the room.

32. **QR CSV export required an organizer login but not ownership of that event.**

33. **Webinar tracking called the API with the wrong field names.** The hook sent `attendee` and read `data.sessionId`. The route required `participantAddress` and `sessionId`, and returned the session id only inside `session`. The hook also posted heartbeats to `/api/attendance/webinar/heartbeat`, which did not exist. Open sessions contributed 0 minutes because duration was written only on leave.

## What this copy changes

The fixes keep the existing demo flows and close the holes above:

- Wallet login and wallet linking require a fresh EIP-191 signature.
- Organizer and admin relayer writes require a JWT, the right role, and event ownership where an event is involved.
- Public event listings omit join codes. Organizer views still receive them when the request carries a valid organizer or admin token.
- Email claim send requires an organizer or admin. Redeem requires a wallet signature.
- Invite registration must use the invited email.
- QR routes use the real chain config.
- Webinar rewards mint once, on the first record, and only inside the event window.
- The committed test private key and RPC credential are removed.
- CORS, dotenv paths, JWT secret handling, deploy script network, and a few related config bugs are corrected.
- The Solidity optimizer `runs` value is 100 so `VryfdAttendance` stays under the 24,576-byte deploy limit after the webinar checks.
- Deployed-event records, the public API, and the organizer attendee list no longer expose join codes or attendee emails to the wrong caller.
- Metadata pinning, certificate revoke, QR export, meeting end, and the live-room `end-meeting` signal now require the organizer of that event.
- Join codes are generated with `crypto.randomInt`.
- Webinar join, leave, and heartbeat use the field names the backend stores, and open sessions count time through the last heartbeat.

Remaining limits after the fixes: in-memory auth stores, demo JSON event files, and the relayer still holding privileged chain keys. Those are architecture choices, not one-line defects. `backend/data/events.json` still contains the demo join codes the server needs in order to admit attendees; rotate those codes before using this data for a real event. Live-room check-in and checkout still identify the attendee by wallet address after the join request was approved, so a caller who already knows an approved wallet can open or close that off-chain session. On-chain attendance itself stays behind the signed join request and organizer approval. The README still claims an MIT license, and this repository has no `LICENSE` file.
