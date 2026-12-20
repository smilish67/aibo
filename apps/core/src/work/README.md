# Native work integration

Register `installWork` from `./index.ts` in the Core module list. It uses the shared migrations, data root, Fastify multipart support and request-time security and delegate hooks. The module never opens its own database or socket listener. The host should keep `dataRoot/work-files` outside static roots.

Import `IssuesView`, `ChannelsView` and `SearchView` from `@aibo/work-ui` in the Vite shells. Styles load with the entry point. Give the parent a height and allow it to shrink. Supply `WorkViewProps` with the signed-in user ID, workspace ID and a stable shared client. The client must support JSON and unmodified FormData with same-origin cookies. The project list comes from the host's workspace projects endpoint.

- Pass `currentProjectId` for the one-click scope switch. `projectId` explicitly starts filtered. Use `compact` on mobile to omit board actions.
- Bind the shell's ⌘K or Ctrl+K shortcut to show `SearchView` with optional `query`. Search and linked issues use `onOpen(kind,id,projectId?)`. Pass the ID back as `focusId`. Issue IDs open details and message IDs open threads, including replies. The issue view supports C for creation, V to switch views, J/K and Enter for navigation and Escape for details.
- `onBoard(projectId,payload)` requests a live reference. Payload contains `refType`, `refId`, `title` and optionally `status`. `onDelegate(prompt,projectId?)` handles explicit button presses. The server calls `hooks.delegate(actor,projectId,prompt,messageId)` once per newly inserted assistant mention. A workspace thread can request a recap without a project. For this channel-only scope the internal project argument is the empty string, as for workspace instructions. The reply stays in the same thread and has no project transcript or spotlight. Project issue lookups require a channel bound to that project. Issue promotion and project sessions still require a selected project. A private or DM reference, promotion or delegation uses a generic title or prompt to keep message text out of project events. Authorized readers resolve the source ID through the message endpoint.
- The security hub must enforce both audience constraints when supplied and check current workspace and channel access for every recipient. Work rechecks the sender after commit. It publishes `channel:message` with the enriched REST message, `channel:changed` for invalidation, a user-scoped change on read, and `issue:changed` with IDs only. The UI refetches on `ws:ready`.

## HTTP

All routes below are relative to `/api/workspaces/:workspaceId`. All use `security.actor`. Guests can read visible issues and channels. Trash is restricted to owners and members. Collections return arrays. Dates use YYYY-MM-DD and timestamps use UTC ISO strings. An authenticated member's DELETE on an issue, cycle, module or label moves it to project trash in one reversible Tier 1 operation. It returns `{id,trashId}` for Undo. No approval ID is required or accepted. This API does not expose permanent deletion.

| Method and path | Fields and behavior |
|---|---|
| GET `/work-members` | Workspace member IDs and names |
| GET `/projects/:projectId/states` | Lazily initializes the five groups and returns IssueState rows in position order |
| GET, POST `/projects/:projectId/{cycles,modules,labels}` | Each requires `name`. Cycles take `startDate,endDate,status`, modules take `description,leadId`, labels require hex `color` |
| GET, PATCH, DELETE on the same paths plus `/:id` | Partial updates. Deletion clears associated issue references in one transaction |
| GET `/issues` or `/projects/:projectId/issues` | Optional `projectId,stateId,stateGroup,priority,assigneeId,reporterId,cycleId,moduleId,labelId` filters |
| POST `/projects/:projectId/issues` | Required `title` and optional `descriptionMd,stateId,priority,assigneeId,cycleId,moduleId,dueDate,labelIds`. Returns Issue with allocated key |
| GET, PATCH, DELETE `/issues/:id` | PATCH accepts the mutable creation fields. Clear optional references with null and clear labels with an empty array |
| GET `/issues/:id/source` | The original chat message ID and channel label for a reader authorized in both places. A missing or inaccessible source always returns `{source:null}`. The original text is fetched only on opening the conversation. |
| GET `/projects/:projectId/trash` | Deleted issues and catalog entries in this project, newest first. An archived issue is distinct from a deleted issue. |
| POST `/projects/:projectId/trash/:trashId/restore` | Use the specific deletion ID from DELETE or the listing. Restores the original identity once. `skipped` counts unsafe membership replacements. A stale ID cannot undo a newer deletion. |
| GET, POST `/issues/:id/comments` | POST takes `bodyMd`. Server supplies author identity |
| GET, POST `/channels` | GET accepts `projectId` and includes `unreadCount,lastReadMessageId`. POST takes `name,kind?,topic?,projectId?,memberIds?`. Creator is implicit. DM requires one peer and group DM requires at least two |
| GET, PATCH `/channels/:channelId` | Creator can change name and topic |
| GET `/channels/:channelId/members` | Channel membership and notification settings |
| PUT, DELETE `/channels/:channelId/members/:userId` | Creator can add or remove non-DM participants. Self PUT sets `notifyLevel` to `all`, `mentions` or `none`. DM participants are fixed |
| GET `/messages/:id` | Authorized deep link lookup |
| GET `/channels/:channelId/messages` | Latest 40 roots in chronological order. Optional `limit` from 1 to 100, `before_message_id` (exclusive), `parentMessageId` for replies, `pinned=true` or `mentions=true` across roots and replies |
| POST `/channels/:channelId/messages` | `contentMd,client_msg_id,parentMessageId?,projectId?,attachmentIds?`. Accepts `clientMsgId` too. Reuse the same client ID per author and channel on retries. ACK includes `clientMsgId,attachments,reactions,replyCount` |
| PATCH, DELETE `/channels/:channelId/messages/:id` | `contentMd` is author-only. Members can set `isPinned`. Author can soft-delete a message with no replies |
| POST on that message plus `/reactions` or `/promote` | Toggle `emoji` or promote to an issue using `projectId` for a workspace channel. Repeated promotion returns the linked issue |
| POST `/channels/:channelId/read` | `messageId` advances a monotonic cursor and returns the cursor and unread count |
| POST `/channels/:channelId/attachments` | Multipart single file. Send returned ID in `attachmentIds`. Only the original uploader can claim it once in that channel |
| GET `/channels/:channelId/attachments/:id` | Checks live message and access. PNG, JPEG, GIF and WebP signatures allow inline previews. Other formats download as binary |
| GET `/search?q=...` | Optional `projectId`. Returns up to 100 visible hits with `kind` (issue or thread), `id,projectId,title,summary,issueKey,channelId,parentMessageId,updatedAt` |

## Acceptance checks

Run `npm run verify`. Run `WORK_BROWSER=1 node_modules/.bin/tsx --test apps/core/test/work.test.ts` for the browser suite. `WORK_CHROMIUM` may point to an installed headless Chromium executable. `WORK_TEST_DATABASE_URL` selects an isolated disposable PostgreSQL database instead of in-memory SQLite. The tests use loopback HTTP, real WebSocket delivery and temporary files. The security module, project list, delegate and host callbacks are doubles. No production account is needed.

The issue test measures separate loopback requests and checks each against 100 ms. Chromium checks a committed pending DOM row at request entry in the same submit stack. This represents zero scheduled delay before ACK. Physical display latency is outside the measurement. The browser forces a network failure, a retry and a socket echo before HTTP completion, checks one row, replies, promotes, filters and searches at 1200 and 390 px. Real session security, shell routing, board persistence and delegated execution still need integrated acceptance.
