# What runs by itself

Two things share the table `global_apps` and the clock of Core: what Aibo does at set times, and the
small checks that earlier versions made from a request.

Core registers `installApps` after `installSecurity`. Every path begins with
`/api/workspaces/:workspaceId` and uses the ordinary Core session. There is no public listener of its own.

## What Aibo does at set times

Somebody says what is to be done and when, and Aibo notes it down with its tool `schedule_task`
([tools/scheduled.ts](../assistant/tools/scheduled.ts)). [scheduled.ts](./scheduled.ts) keeps it and knows
whose turn it is. [assistant/scheduled.ts](../assistant/scheduled.ts) does it in a conversation of its own
and has the companion tell what came of it. The rules are T1 to T5 in [policy.md](../../../../docs/policy.md).

- A row has `source_artifact_id` NULL and an id that begins with `task-`. `cron_expr`, `enabled` and
  `last_run_at` are its time, its switch and the latest turn that was taken. The values beside it hold
  the task (`scheduled`) and how it went (`last`).
- A turn is taken by an UPDATE that only one can win, so two Cores on one database don't do it twice.
- What rests on something private stays out of the files of a server. It waits in memory until it is told.
- When the allowance of the model is used up, the turn is given back and waits until there is some again.

| Path                      | What it does                                                                |
| ------------------------- | --------------------------------------------------------------------------- |
| `GET /scheduled`          | One's own, the next one first. `news` says that there is something to tell. |
| `PATCH /scheduled/:id`    | `{"on":false}` switches it off.                                             |
| `DELETE /scheduled/:id`   | Takes it away. `POST /scheduled/:id/restore` brings it back.                |
| `POST /scheduled/:id/run` | Does it now. `DELETE` stops it.                                             |
| `POST /companion`         | `{"action":"news","id":"..."}` has Aibo tell it. Also below a project.      |

## The checks of earlier versions

Aibo no longer makes these. Whoever wants to keep an eye on something asks for a view or for something
at a set time. The ones people have go on working.

1. The card on the board holds the definition of a tool: spending, the share of issues that are done, or
   the share of open issues with a due date that aren't late yet. The ordinary board API refuses to make
   artifacts. [manifest.json](./manifest.json) is the built-in default for spending.
2. **Promote** on the board sends `canvas:promote_artifact`, which the canvas router checks before it
   calls `await ctx.hooks.promote(actor, projectId, blockId)`.
3. Core reads the artifact card of that project from the database again. Every property has to match
   the definition that the server builds itself from its [rules](./checks.ts). Costs come from
   [worker.ts](./worker.ts), figures about issues from the issues of the project as they are now.
   No uploaded path or code is ever loaded. Promoting the same card again keeps the settings. A
   workspace has one app for each slug.

The words on a tool are Aibo's own, in English in the definition, and shown in the language of
whoever looks. The name is the one a person gave.

### On the phone and on the PC

| Path                                   | What it does                                                             |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `GET /apps`                            | The apps. `?projectId=...` limits them to one project.                   |
| `GET /apps/:id/kv`                     | `{daily_limit_usd,spend_ratio}`. The limit is 50 dollars at first.       |
| `PATCH /apps/:id/kv`                   | Changes it, as in `{"daily_limit_usd":35}`, from 20 to 80 in steps of 5. |
| `POST /apps/:id/tools/get_daily_spend` | With an empty object, today's cost for each provider. Tier 0.            |
| `POST /apps/:id/tools/run_cost_check`  | With an empty object, checks now. Tier 1; keeps the result and the time. |
| `PATCH /apps/:id`                      | Whoever promoted it, or the owner, stops it with `{"enabled":false}`.    |
| `PUT /apps/:id/spend`                  | The owner of the workspace replaces the total of the day.                |

The owner enters the costs from a statement they trust, in the form below. The date is today in
`AIBO_TIMEZONE`. Entering a day again replaces it and adds nothing.

```json
{ "date": "2026-12-18", "providers": { "provider_a": 10.25, "provider_b": 14.75 } }
```

It never logs in to a provider and never pays. Without figures for today `spend_ratio` is `null` and
the check says `no_data`. The ratio is total ÷ limit: `over_limit` from 1, `ok` below. Read the list
and the values again after `app:changed`.

### The schedule and MCP

The schedule is looked at when Core starts and every minute after that. The watchdog checks every
five minutes, with the rights that the person who promoted it has at that moment. Without those
rights, or without the project, it doesn't run. The time of the last run, inside a transaction, keeps
it from running twice in the same minute. The time zone is that of the PC, or `AIBO_TIMEZONE`.

`POST /mcp` takes JSON-RPC requests without state for the whole workspace, `POST /apps/:id/mcp` for
one app. `initialize`, `notifications/initialized` and `ping` are supported. Which tools there are
depends on the rights of the caller and on what is switched on. A guest can only read. Send each of
these as a request of its own.

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }
```

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": { "name": "run_cost_check", "arguments": {} }
}
```

HTTP and MCP go through the same guard, and a client can't choose its own tier. The tools that exist
only read, or write inside the workspace. There is none for outside work or for signing in. The log
keeps only the name of the tool and how it ended.
