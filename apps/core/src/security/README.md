# Core security · T1.2 / T1.3

Install `installSecurity` in the Core module list before modules that capture `ctx.security`. Register `ctx.hooks.canvas` before serving requests. One Core process owns the live sockets and callback registry for a database. Startup invalidates pending 2FA callbacks left by a prior process.

## Configuration

- Set `PUBLIC_ORIGIN` to the exact browser origin, including nondefault port. Use HTTPS over the private network. Unset means local development with an HTTP loopback origin matching the request host. No forwarded headers are trusted. Keep Core request logging disabled and exclude request bodies, cookies, callback URLs, response locations and authorization headers from proxy logs and traces.
- Credentials travel only in the host-only `aibo_session` cookie with HttpOnly, SameSite=Lax and Secure for HTTPS. Browser writes use same-origin requests. Nonbrowser clients can omit Origin and browser fetch metadata on HTTP. WS requires Origin. No bearer tokens in URLs.
- Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` for a web OAuth client. Register the exact URL `<PUBLIC_ORIGIN>/api/google/callback`. Use HTTPS or local HTTP loopback. `AIBO_TIMEZONE` defaults to `Asia/Seoul`.
- Google access and refresh tokens and PKCE verifiers use AES-256-GCM, per-record random nonces and authenticated account or state context. HKDF derives the key from `GOOGLE_TOKEN_KEY` if provided to Core, otherwise from the OAuth client secret. Use a separate high-entropy key when available. Keep secrets outside Git and the database. Key or client ID changes require reconnection.

## HTTP

Paths below include `/api`. Successful JSON requests return 200. Collections are arrays. Errors include `code` in JSON and the HTTP error status. Invalid inputs return 400, expired sessions 401 and disallowed origins or membership 403.

| Route | Input and response |
| --- | --- |
| POST `/api/auth/register` | `{email,name,password}` with 8–1024 character password. Returns `{user,deviceId}` and creates an owner-only personal workspace. |
| POST `/api/auth/login`, GET `/api/auth/me` | Login takes `{email,password}`. Both return `{user,deviceId}`. A new login rotates the presented cookie and device. Seven-day absolute expiry. Registration and login share a 30/minute per-IP limit and two concurrent scrypt jobs. |
| POST `/api/auth/logout` | Revokes that device, closes its WS connections, clears the cookie and returns `{ok:true}`. |
| GET/POST `/api/workspaces`, GET/PATCH/DELETE `/api/workspaces/:workspaceId` | Create with `{name,slug}`. Returns protocol Workspace records. Only an owner can rename or permanently delete a workspace. |
| POST `/api/workspaces/:workspaceId/invites` | Owner directly enrolls an existing account using `{userId,role?}` and receives `{userId,role}`. Verify the account ID with its owner. Role defaults to member and may be guest. No email delivery or claim by unverified email. |
| DELETE `/api/workspaces/:workspaceId/members/:userId` | Owner removes a non-owner, including private channel access, and closes affected sockets. Returns `{ok:true}`. |
| GET/POST `/api/workspaces/:workspaceId/projects`, GET/PATCH/DELETE `/api/workspaces/:workspaceId/projects/:projectId` | Create with `{name,keyPrefix,description?}`. Returns protocol Project records. Members and owners can create and edit. Guests can read. Only owners can permanently delete. |
| GET `/api/workspaces/:workspaceId/approvals` | Pending entries with `id,approvalId,projectId,action,label,status,createdAt,expiresAt`. No payload. |
| POST `/api/workspaces/:workspaceId/approvals/:id` | `{decision:'approve'|'reject'}` returns `{id,status}`. Unavailable decisions return 409. |
| GET `/api/workspaces/:workspaceId/challenges` | Active entries with `id,challengeId,projectId,anchorId,approvalId,approvalStatus,label,expiresAt`. |
| POST `/api/auth/2fa/:challengeId` | JSON with just `code` as a string of six literal ASCII digits. Returns `{ok:true}`. Missing approval gives 409. Expired, wrong-device and consumed callbacks give 410. |
| GET `/api/google/start`, GET `/api/google/callback` | Navigate to start. A browser returns to the inbox. Request `?from=mobile` at start to return to the mobile briefing. The server binds that choice to the original request. API clients receive `/` on success. S256 PKCE and one-use, user/device-bound state with a ten-minute expiry. |
| GET `/api/google/agenda?period=today\|tomorrow\|week\|nextWeek` | Returns `{timeZone,from,until,items}` for the selected period. `until` is exclusive. |
| GET `/api/google/calendar?range=today\|week` | Primary calendar entries `{id,title,start,end,url?}` for the local day or current Monday–Sunday week. All-day entries retain date-only values and exclusive ends. |
| GET `/api/google/drive` | Up to 20 recently modified non-trashed files with `{id,name,url,modifiedTime?}`. |

PATCH accepts a nonempty subset of the corresponding creation fields. Workspace and project DELETE require Tier 2. Request deletion, approve the returned ID, then retry DELETE with `{approvalId}` to receive `{ok:true}`. An append-only note can prevent a cascading delete and cause `409 delete_blocked`.

Google reads request only Calendar event and Drive metadata read scopes. Refreshes are shared per user. Missing configuration yields `503 google_not_configured`, a temporary outage `503 google_unavailable`, and missing or invalid authorization `409 google_reauth`. An expired grant also triggers a user-scoped `google:reauth` event. Inbox and briefing clients send `X-Aibo-Device` for Calendar, agenda and Drive reads. Core rejects a mismatched session and drops outstanding reads after a relink. Local services remain usable.

## Events and action guards

Connect to `/api/ws?workspaceId=...` with the cookie. Wait for `ws:ready` with userId and workspaceId. Send protocol ClientEvent JSON. `ws:ping` receives `ws:pong`. Invalid events receive `ws:error`. Canvas events resolve the current hook after project and role checks. Use protocol `backoffMs` on reconnect and reload inboxes. Revocation closes sockets with 1008. Session and membership checks run on receive, publish and a 15-second sweep. Use `publish({workspaceId,userId?,channelId?},event)` with the narrowest audience. Always pass channelId for private content, including indirect events. Channel events also enforce their own channel ID.

Trusted server code chooses tiers, labels and actions. Never trust a client-supplied tier. Call `security.guard(actor,input)` before performing the operation. Include all action-defining arguments as JSON in payload. Use a specific, nonsecret summary in label. Tier 0 proceeds immediately. Tier 1 emits `auth:notice`. Tier 2 stores a canonical payload digest and sends `auth:approval_required`. Pending calls throw HTTP 409 with `{code:'approval_required',approvalId}`. Retry the identical input with approvalId after a deliberate approval. Only one retry can consume it, even if execution later fails. Ordinary approvals last 15 minutes and follow the same user across devices within the workspace. `auth:resolved` carries the resolved ID.

For browser 2FA, call `security.challenge(actor,{projectId,anchorId,deviceId,label,inject})` with a server-owned callback for the specific live page. The designated active session belonging to the anchor owner receives both the approval and `auth:2fa_required`. Reload challenges for the approvalId. Approve first, then submit once. Only that device may see or resolve this pair. The callback receives a transient byte view. Await injection directly and never retain, trace or queue it. Core clears the buffer on return. Timeout at 120 seconds, rejection or injector failure pauses the open anchor in `waiting_2fa` and emits `anchor:updated`. The browser worker owns resuming a successful flow.

## Section 9 evidence

Run `npm run verify` and `node_modules/.bin/tsx --test apps/core/test/security*.test.ts`. Use a fresh disposable database only for `TEST_DATABASE_URL`. The tests default to in-memory SQLite and bind HTTP/WS to ephemeral loopback ports. They exercise real cookie login and reconnect, access revocation and isolation, guarded actions and concurrent consumption. Google transport and the DOM callback are fixtures. The 120-second boundary uses a simulated clock. Live Google consent, Playwright injection and private-network devices require separate integration acceptance.
