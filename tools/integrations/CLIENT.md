# Datum wrapper and supplied transport

Use npm run pm:sync (pm-sync.mjs) for Datum projects. The wrapper reads apiKey
from ignored project-local config or the configured environment variable, filters
credentials before invoking the supplied request builder, and persists canonical
project IDs. Its build workflow is in docs/developer/pm-integration.md. The
reference below describes the original env-only transport CLI, not the wrapper.

# Project/task integration client

`parallax-sync.mjs` is a small Node.js 24 client for the versioned Parallax API.
Node runs on the developer's machine; the portal still deploys directly to
Apache/PHP/MySQL without Node, a reverse proxy or a background HTTP worker.

`openapi.json` is the OpenAPI 3.1 machine-readable HTTP contract. It models the
actual `/api/index.php` path with `route=api-v1` and `resource` query parameters;
it does not assume pretty URLs or Apache rewrites. Keep it beside the client when
updating a scaffold, and use capability discovery to verify the deployed surface.

## Add it to a project

1. Copy `parallax-sync.mjs` to that project's `tools/integrations/` directory.
2. Copy the scaffold `.parallax` files to the project root. Rename
   `config.example.json` to `config.json` and `tasks.example.json` to `tasks.json`.
3. In Parallax open **Account menu → Your profile → Integrations**. Create a named
   integration, choose its permissions and explicit project access, then copy the
   one-time token into a private credential store/environment.
4. Set `apiUrl` and canonical `projectId` in `config.json`. The API base URL is
   shown in the portal. This file has no token and may be source controlled.
5. Review/adapt `scaffold/AGENTS.portal-snippet.md` into the project's instructions.
   Populate stable manifest IDs from its actual to-do list and commit notes.

Do not reuse one integration namespace for unrelated repositories. A replacement
token for the same integration preserves its source mappings; a new integration
gets a new namespace. Revoking a credential does not delete portal records.

## Commands

```text
node tools/integrations/parallax-sync.mjs --print-payload
node tools/integrations/parallax-sync.mjs --dry-run
node tools/integrations/parallax-sync.mjs
```

Defaults are `.parallax/config.json` and `.parallax/tasks.json` relative to the
current working directory. Use `--config PATH` and `--manifest PATH` for another
location, `--commit SHA` to supply a commit explicitly, or `--run-id ID` for a CI
run identifier. Without `--commit`, a Git repository uses `git rev-parse HEAD`;
outside a repository the commit field is omitted. `--print-payload` requires no
credentials and makes no request. It still prints project/task content, so handle
its output according to that project's privacy.

Set `PARALLAX_API_TOKEN` privately before a network command, or select a dedicated
environment-variable name with `tokenEnv`. Never store a token in config or pass
one on the command line. HTTPS is required except for loopback development URLs.
Redirects are refused to keep Authorization from being forwarded accidentally.

The client sends a deterministic idempotency key based on the canonical request.
The same manifest, source commit, run ID and dry-run setting produce the same
request. A new commit or source change produces a different request. Repeating a
successful operation preserves canonical task identities. No local state or
credential files are written by this client.

Exit codes: `0` success, `1` configuration/transport/authorization/validation
failure, `2` revision or source/portal conflict. Failed responses include a safe
error and any authorized conflict details. The configured token is redacted from
stdout/stderr, including a server response that accidentally echoes it.

## Source manifest

Use `schemaVersion: 1`, an optional `project: { fields: { ... } }`, and `tasks`.
Each task has `externalId`, a `fields` object and optional `parentExternalIds`.
Task fields are `title`, `body`, `status`, `due` and `assigneeId`; project fields
are `name`, `body`, `priority`, `startOn` and `dueOn`. Dates are
`YYYY-MM-DD`; nullable dates/assignees use `null` to clear. Task status is `todo`,
`in-progress` or `done`. Project lifecycle/status changes are outside this client.

Omitting a field/task preserves it. Task identity never comes from title or list
position. Parent external IDs refer to tasks mapped in the same integration
namespace and an allowed, readable project. Keep a request within 50 tasks and
1 MiB. Larger jobs should be planned
as deliberate batches, not truncated silently.

For initial registration of a project, select `projects.create` and registration
permission in the portal and configure `externalProjectId` instead of `projectId`.
Supply a project name in the manifest. The account still needs Operations Manager
or Global Administrator permission; token scopes never expand its authority.

Adopting an existing task may include its canonical `id` and exact
`expectedRevision` with its stable external ID. Initial project field adoption
and deliberate source/portal conflict resolution may include
`project.expectedRevision` or the task's `expectedRevision`. These are one-use,
reviewed resolution fields: remove them after success. Normal unattended sync
must not fetch new revisions just to overwrite unreviewed manual portal edits.

## Friday demonstration

Use a disposable project and a dedicated integration with `projects.read`,
`tasks.read`, `tasks.write` and `task-links.write`:

1. Preview and dry-run the two sample tasks; confirm no portal tasks are created.
2. Apply, note their canonical IDs, then rerun unchanged; confirm no duplicates.
3. Rename one task in the manifest while retaining its external ID, then apply
   under a new run ID/commit; confirm the same portal task is updated.
4. Edit a task field directly in the portal. Leave that source field unchanged
   and change another source field; confirm the manual edit survives.
5. Change the same field differently in the source and portal; confirm a conflict
   leaves the entire batch unchanged. Review both edits before resolving it.
6. Revoke the test token; confirm the CLI refuses further writes and existing
   project/task records remain.

The [OpenAPI contract](openapi.json) describes the HTTP contract,
authorization, retries, dry-run behavior and supported first-slice operations.
