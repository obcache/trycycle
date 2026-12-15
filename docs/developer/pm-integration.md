# PM Integration (parallax)

The client, contract and this document live inside this project's root. Read tools/integrations/openapi.json and CLIENT.md. The client uses the supplied Parallax API v1 contract.

Private configuration is .parallax/config.json.
It contains apiUrl, apiKey and, after registration/discovery, projectId. Never commit
or ship it. PARALLAX_API_TOKEN (or tokenEnv) can override the local API key. HTTPS
is required except for loopback; redirects are refused. Node.js 24 runs locally
as build tooling, independently of the application's production runtime.

## Build And Sync

npm run build runs the existing build, then postbuild PM sync. npm run package also
queues completed distribution files via postpackage. Failed sync warns and retains
pending work without failing a successful build. npm run pm:sync reports failures
through its exit status; pm:sync:dry validates against the portal without remote
writes. pm:collect stages source tasks and asset metadata locally without requests.
Dry runs still collect/stage local source IDs; they never register remote records.

Creation runs an initial sync automatically when PM integration is selected.
The first sync resolves configured projectId/externalProjectId, then an unambiguous
authorized project name, or registers this project. The canonical ID is saved in
private config. Multiple name matches stop for explicit ID selection. Create/Add/Upgrade
uses --adopt once to bind existing task/project revisions; normal builds never
refresh revisions to force an overwrite. Treat HTTP 409 as a reviewable conflict.

## Source Of Record And Reconciliation

docs/planning/To-do.md is the current task source. Ledger Follow-ups also become
tasks. Collection assigns <!-- pm:todo:UUID --> markers once; preserve them through
renaming, reordering and movement. [ ] means todo, [~] in-progress and [x] done.
The versioned task projection is .parallax/tasks.json.
Use explicit canonical id/expectedRevision there only for reviewed adoption or
conflict resolution; remove one-use revision fields after success. Omitted tasks
are preserved, and empty parent lists are sent only for intentional unlinking.

The project brief includes functionality, current plan, ledger and recent commit
context. Review old commit notes for missing scope/tasks and record real work in
the source plan. Do not infer task completion, owners or dates from commit prose.
The API's field merge preserves portal-only edits and rejects competing edits.
The client uses deterministic idempotency keys, paginated discovery and bounded
50-task/1 MiB batches. Retry with the same source identities; never invent a new
integration namespace to evade a conflict. Pending files record retryable failures.

## Assets And Releases

Logos/artwork, smoke-test screenshots and dist binaries are inventoried by relative
path, content hash and package version in the private asset-queue.json. The supplied
API has no asset/release upload endpoints: these entries stay pending until a
compatible upload contract is supplied. Do not invent private website endpoints.
Never include local config/secrets in a release payload. Update artifact metadata
after every successful build/package and when approved artwork/screenshots change.
