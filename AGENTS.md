# Project instructions

- This pnpm workspace contains `apps/api` (Express; entrypoint `src/server.ts`) and `apps/web` (React/Vite; config `apps/web/vite.config.ts`).
- After cloning, run `mise trust`, `mise install`, then `mise run install`. Run API and web separately with `mise run dev:api` and `mise run dev:web`.
- `mise run check` is required before committing. It runs code generation, lint, typecheck, HTTP tests, the Playwright browser test, and both builds in that order. Install Chromium's headless shell first with `mise exec -- pnpm exec playwright install --only-shell chromium` (add `--with-deps` on Linux if system dependencies are missing). To run only the HTTP suite use `pnpm test`; for the browser scenario use `pnpm test:e2e`.
- `tsp/main.tsp` is the API contract. Never hand-edit the generated files in `openapi/` or `apps/web/src/api/generated/`. Run `pnpm generate` after changing TypeSpec and commit the regenerated artifacts. CI checks for stale or untracked generated files.
- Do not edit, delete, or rename `.github/workflows/hexlet-check.yml`; it is generated and managed by Hexlet. `.github/workflows/ci.yml` runs `pnpm check`.
- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`). Each implementation commit must reference its GitHub issue, for example `feat: add the event type catalog (#10)`.

## Agent skills

### Issue tracker

Issues and specifications live in this repository's GitHub Issues; use `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five canonical triage labels configured for this repository. See `docs/agents/triage-labels.md`.

### Domain docs

This is currently a single-context repository; use root `GLOSSARY.md` and `docs/adr/` when they exist. See `docs/agents/domain.md`.
