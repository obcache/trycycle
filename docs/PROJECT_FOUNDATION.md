# trycycle: Project Foundation

These selections were supplied through Datum's project builder. They define
the implementation environment. The user's feature request supplies application
functionality. Scaffolding these decisions does not implement an application or login.

## Application Architecture

- Application type: Local client only
- Stack selection: custom
- Client: Electron / React / Vite / TypeScript
- API: No hosted API
- Data: json
- Hosting: none
- Server database availability (verify at deployment): none
- Connection: Local IPC to the trusted process
- Database owner: local trusted main/native process
- Deployment wiring: desktop runtime and local storage; no hosted service

## Application and delivery

- stack: Custom layer configuration
- platform: Windows desktop
- deployment: Desktop distribution
- packaging: Windows installer (Inno Setup)
- connectivity: Offline-first / local operation

## UX and branding

- theme: VS Code-inspired dark
- density: Touch-friendly
- layout: Dashboard with surrounding detail panels
- primarySurface: Choose from application functionality
- overlays: Inline expand / collapse
- chrome: Custom themed titlebar and window controls
- scrollbars: Themed scrollbars and form controls
- tray: No tray integration
- branding: Create logo, app and launcher icons
- iconStates: Single application icon
- visualStyle: Industrial instrument styling
- settings: Persist settings and workspace layout

## Storage and data exchange

- storage: Local JSON files
- interchange: No import / export requirement

## Users and access

- users: Single user
- authentication: No application login
- authorization: No role system
- adminSetup: No administrator account

## Verification

- testing: Unit + integration + key workflow smoke tests

## Builder Decisions And Tradeoffs

- Server constraints: not applicable; this model has no hosted service.
- Verify target deployment capabilities before release.

No maintenance advisories matched this configuration.


## Application Branding

- Display name: trycycle
- Tagline: Try this cycle

## Administrator Bootstrap

- Initial admin username / identity: Not applicable
- Credentials: No bootstrap password is stored.
- Application-managed passwords must be hashed and bootstrap enrollment disabled
  after first use. Require rotation of a supplied bootstrap password.
- External identity uses an allowlisted subject/group; do not grant admin to arbitrary SSO users.

## Delivery And Data Boundaries

Use package.json as the command surface and dist/ as the distribution boundary.
Keep mutable user data outside the installed application. Use migrations for
relational data, and test backup/restore. Shared databases live behind a trusted
server API; desktop/browser clients must not contain database credentials.
Electron implementations isolate the renderer from Node with a typed preload
bridge and validated IPC. Any settings, tray, icon and overlay decisions above
are foundation preferences; feature-specific behavior comes from the user request.

## Additional User Constraints

None recorded.

## Implementation Handoff

1. Read AGENTS.md and the startup documents before designing application behavior.
2. Evaluate the user's initial functional prompts, resolve necessary ambiguities and
   write the expanded scope, workflows and acceptance criteria in PROJECT_FUNCTIONALITY.md.
3. Implement the functional specification within this foundation. Replace the
   build/dev/package/test placeholders with real commands, preserving these names.
4. Once the source layout is settled, review package.json, manifest.json, foundation,
   planning and all docs; reconcile paths, dependencies and runtime assumptions.
5. Adapt version-sync.js/version-show.js to the real stack-specific version files,
   excluding third-party modules and libraries. Test patch/minor/major behavior.
6. Record assumptions and validation; update the handoff before context is exhausted.

## Decision Sources

The original example separated Electron/React/Vite/TypeScript, local SQLite, dense
VS Code dark styling, collapsible panels, pinnable in-page previews, custom chrome,
tray lifecycle, logo/icons and state variants from product-specific monitoring rules.
This foundation generalizes those environmental decisions. It does not seed the
example application's features or its transcript.

Selection guidance: [Electron security](https://www.electronjs.org/docs/latest/tutorial/security/),
[SQLite deployment tradeoffs](https://www.sqlite.org/whentouse.html),
[OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).
