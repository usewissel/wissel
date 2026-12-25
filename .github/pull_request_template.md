## What and why

<!-- What this pull request changes and why, in a few sentences. Link the issue it resolves: Closes #… -->

## Key changes

<!-- The changes a reviewer should know of, grouped by area: the SDK, the main process by module, the sandbox, the host interface, examples, tooling. -->

## Type of change

- [ ] Feature
- [ ] Bug fix
- [ ] Refactoring
- [ ] Tests
- [ ] Build, CI or tooling
- [ ] Documentation

## Plugin contract

<!-- What changes for a plugin or its author: the SDK's types, schemas and rules, the manifest and `manifest.schema.json`, the calls of the context and their errors. What a plugin built against the previous SDK has to change, or "None". -->

## Sandbox and permissions

<!-- How the change moves what a plugin can reach or what the host trusts: sites, sessions and their gate, the Content Security Policy, permissions, a message from a sandbox or the interface taken without a check. "None" if it does not. -->

## Data

<!-- New or changed migrations of the host's database, and what they do to what is already stored; anything else on the disk, such as a plugin's session or files, that the change adds, moves or deletes. "None" if neither. -->

## Departures

<!-- Where the change differs from wissel-docs or from what was agreed for it, and why. "None" if it does not. -->

## How to verify

<!-- What was tried by hand beyond the checks below: in development or in a packaged build (`npm run build:unpack -w @wissel/desktop`), with which plugin, and what it showed. The tests worth a reviewer's look. -->

## Left for later

<!-- What this pull request leaves undone, and where that is recorded. "None" if nothing. -->

## Checklist

- [ ] Tests cover the change
- [ ] wissel-docs is updated where this change makes it untrue: <!-- its commits -->
- [ ] No new dependency, or Key changes names it and why it is needed
- [ ] `npm run typecheck && npm run lint && npm run format && npm test` passes
