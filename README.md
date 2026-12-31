# Grove

Grove is a local-first knowledge base engine built around plain Markdown. It lets readers browse, search, and follow connections across articles while keeping personal annotations and reading state strictly separated from shared static output.

**Status** · Grove Engine **v1.0.0** is complete across phases **M0–M5** with release-candidate acceptance signed off. The static reading site, fixed-port loopback Personal Mode service, offline checker, partial export approval workflow, schema migration runner, and restricted `grove notes` annotation and snapshot workflow are implemented and verified against synthetic libraries. `V03` real mobile device / native simulator software-keyboard verification carries an explicit v1 user waiver and remains tracked post-v1 in the [issue register](plans/issues.md).

For an interactive style reference, open [prototypes/index.html](prototypes/index.html) locally in a browser. It uses synthetic examples, resets on reload, and establishes visual style only.

## Reading modes

- **Static mode** produces a zero-backend, self-contained reading site with unified multilingual Pagefind search, offline KaTeX math, Shiki code highlighting, Mermaid diagrams, browser-local reading progress and preferences, and partial export approval (`full`, `category`, `selected`) guarded by output hygiene checks that block private-data leaks.
- **Personal mode** runs a fixed-port reading and annotation service (defaulting to `127.0.0.1` loopback, with explicit `--host`, `--allowed-cidr`, and `--allowed-origin` opt-in for Docker, LAN, and Tailscale/VPN) enforcing TCP peer CIDR, Host, Origin, `Sec-Fetch-Site`, HttpOnly Cookie, CSRF, and binding checks. It persists private annotations, highlights, favorites, and reading state, pushes SSE lifecycle notifications, and enforces the `Agent Keep Out` isolation boundary. Annotation processing starts in the IDE at the user's request.

## CLI overview

The `grove` CLI is exposed via `"bin": { "grove": "./cli/bin.ts" }` in [package.json](package.json) and runs natively on Node.js 24.24.0 or 26.13.1 without a separate build step. See [cli/index.ts](cli/index.ts) for the command router. Grove never pushes to Git remotes or deploys automatically.

| Command | Purpose |
|---|---|
| `grove check` | Run offline validation across `--scope published`, `proposed`, or `draft` |
| `grove build` | Build a self-contained static reading site (`--scope full\|category\|selected`) |
| `grove export` | Build and approve standalone `full`, `category`, or `selected` exports with dependency enumeration, sharing variants, and leak checks |
| `grove bind` | Validate library and optional personal roots and write fixed-port device bindings under `$GROVE_HOME` |
| `grove start` | Start the fixed-port reading and Personal Mode service (default `127.0.0.1`, optional `--host`, `--allowed-cidr`, `--allowed-origin`) with SSE notifications |
| `grove migrate` | Validate and apply schema migrations on isolated copies with rollback protection (`--dry-run`, `--target-version`) |
| `grove notes <subcommand>` | Run restricted program-only annotation workflows (`queue`, `read`, `begin`, `commit`, `archive`, `resume`, `snapshot`) respecting `Agent Keep Out` |

```sh
# Validate a library and build a static site
grove check --library ./library --scope published
grove build --library ./library --out ./dist

# Export a reviewed partial package
grove export --library ./library --out ./export --scope selected --id kb-example --approve-candidate sha256:...

# Bind roots and start the loopback Personal Mode service
grove bind --library ./library --personal ./personal --port 4321
grove start --library ./library --personal ./personal --port 4321

# Preview a schema migration or inspect the filtered note queue
grove migrate --library ./library --personal ./personal --dry-run
grove notes queue --library ./library --personal ./personal --json
```

## Repository structure and boundaries

This public repository contains the Grove engine, design specifications, synthetic test suites, and the [UI verification workflow](skills/development/ui-verification/SKILL.md). Real knowledge files and content maintenance workflows belong in a separate library repository; personal records belong in a third, private repository. Engine development and verification use synthetic fixtures only.

| Directory | Responsibility |
|---|---|
| `core/` | Zero-dependency contracts, errors, SHA-256 hashing, canonical JSON, routes, Unicode coordinates, anchors, and site-model primitives |
| `content/` | Markdown/frontmatter loader, Zod schemas, unified/remark/rehype/sanitize pipeline, offline KaTeX/Shiki/Mermaid rendering, reading budgets, offline checker, and export scope analysis |
| `search/` | Unified multilingual Pagefind indexing, ranking/filter adapter, and in-article local Find |
| `reader/` | Browser-safe static and Personal Mode client scripts, reading/history/navigation state, search/preview/image-viewer/notes UI, and stylesheets |
| `build/` | Astro static site builder, atomic directory swaps, output hygiene verification, export approval/packaging, change sequences, and migration runner |
| `personal/` | Fastify loopback service, binding/session/CSRF security, atomic stores, cross-process locks, SSE hub, HTML composition, and restricted `grove notes` workflow |
| `cli/` | `grove` CLI entry point (`bin.ts`, `index.ts`) and command handlers |
| `docs/` | Product, architecture, content, UI, data, and workflow specifications, agent index, and decision records |
| `plans/` | M0–M5 phase plans, task records, acceptance coverage matrix, issue register, and technical debt register |
| `skills/` | Repository-local development, code review, debugging, handoff, and UI verification workflows |
| `tests/` | Frozen expectations, Draft 2020-12 schemas, synthetic fixture generator, unit/integration suites, Playwright browser suites, motion harness, privacy simulation, and scale probes |
| `visual-baselines/` | Approved synthetic PNG visual baselines and SHA-256 manifests for M1–M3 |

## Design guide

Project documentation, code, and interface text use English. Multilingual test inputs retain their original spelling.

| Topic | Documents |
|---|---|
| Product and architecture | [Requirements](docs/01-product-requirements.md) · [Architecture](docs/02-system-architecture.md) · [Repository boundaries](docs/03-repository-structure.md) |
| Knowledge and annotations | [Markdown](docs/04-content-specification.md) · [Annotations](docs/05-annotation-system.md) · [Organization](docs/06-knowledge-organization.md) · [Ingestion](docs/07-ingestion-workflow.md) |
| Reading and data | [Interface](docs/08-ui-ux-design.md) · [Search and navigation](docs/09-search-and-navigation.md) · [Data contracts](docs/10-data-and-storage.md) |
| Delivery | [Agent workflow](docs/11-agent-workflow.md) · [Roadmap](docs/12-implementation-roadmap.md) · [Acceptance criteria](docs/13-acceptance-criteria.md) |

See [AGENTS.md](AGENTS.md) for the reading order and [CHANGELOG.md](CHANGELOG.md) for release and design history.

## Setup, verification, and CI

Use Node.js 26.13.1 (see `.node-version`) or Node.js 24.24.0 with pnpm 11.25.0. From the repository root:

```sh
# Install locked dependencies and verify peer resolution
pnpm install --frozen-lockfile
pnpm peers check

# Run format check, ESLint, dual-tsconfig typecheck, and Node unit/integration tests
pnpm verify

# Install Playwright browsers and run Chromium & WebKit E2E, search, motion, and Personal UI suites
pnpm exec playwright install chromium webkit
pnpm test:browser

# Run the 1,000 / 10,000-article synthetic scale probe
pnpm probe:scale
```

Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, or `pnpm test` individually to diagnose failures. GitHub Actions ([.github/workflows/verify.yml](.github/workflows/verify.yml)) runs `pnpm peers check` and `pnpm verify` on Node.js 24.24.0 and 26.13.1 and executes the Playwright Chromium and WebKit `browser` E2E job on pushes and pull requests.

## Docker deployment

Docker support covers **Static Mode** (zero backend, zero private data), controlled CLI runs (`grove check`, `grove build`, `grove export`), and optional CIDR-restricted **Personal Mode** (`grove start`) for local Docker, LAN, or Tailscale/VPN deployments. The multi-stage `Dockerfile` defines two targets—`cli` (Node.js + locked `pnpm@11.25.0` production dependencies) and `static-runtime` (default target, rootless `nginxinc/nginx-unprivileged:alpine` with `docker/nginx.conf`). The `.dockerignore` file mirrors `.gitignore` to keep `.git`, `node_modules`, `visual-baselines`, local artifacts, and any private library or personal directories out of the build context.

### 1. Serve a pre-built or approved static package (recommended)

Build a complete site with `grove build` or produce a human-reviewed partial package with `grove export`, then mount only the generated static directory read-only into the `static-runtime` container (which contains no Node.js runtime, source Markdown, or personal data):

```sh
# With Docker Compose (defaults to 127.0.0.1:8080 -> container port 8080)
GROVE_SITE_DIR=./dist docker compose up -d static

# Or directly with docker build / docker run
docker build --target static-runtime -t grove-static .
docker run --rm -d --name grove-static \
  --read-only --tmpfs /tmp --tmpfs /var/cache/nginx \
  --security-opt no-new-privileges:true \
  -p 127.0.0.1:8080:8080 \
  -v "$(pwd)/dist:/usr/share/nginx/html:ro" \
  grove-static
```

Set `GROVE_BIND_HOST` and `GROVE_PORT` (for example, behind a TLS-terminating reverse proxy) to adjust the published host interface and port. `docker/nginx.conf` serves directory-index routes and `/404.html`, declares Pagefind binary/WASM MIME types (`.wasm`, `.pf_meta`, `.pf_index`, `.pf_fragment`, `.pf_filter`, `.pagefind`), hides dotfiles such as `.grove-build-marker.json`, sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`, and pairs `Cache-Control: no-cache` on HTML and `/_grove/manifest.json` with long-lived caching on content-hashed `/_astro/` assets.

### 2. Run Grove CLI inside Docker (no host Node.js required)

Use the `cli` target to validate or build a library mounted read-only without baking library contents into any image. Mount the **parent** output directory at `/output` and pass `--out /output/site` so Grove's atomic staging and directory swap stays on the same filesystem:

```sh
# Build via Docker Compose `cli` profile into ./dist/site, then serve it
mkdir -p ./dist
GROVE_LIBRARY_DIR=/path/to/library docker compose --profile cli run --rm cli
docker compose up -d static

# Or run `grove check` / `grove build` directly with docker run
docker build --target cli -t grove-cli .
docker run --rm \
  -v "/path/to/library:/library:ro" \
  grove-cli check --library /library --scope published

docker run --rm --user "$(id -u):$(id -g)" \
  -v "/path/to/library:/library:ro" \
  -v "$(pwd)/dist:/output" \
  grove-cli build --library /library --out /output/site
```

On Linux hosts whose user UID/GID differs from `1000:1000`, pass `GROVE_UID="$(id -u)" GROVE_GID="$(id -g)"` to `docker compose --profile cli run` (or `--user "$(id -u):$(id -g)"` to `docker run`) so generated files match host ownership.

### Sub-path (`--base`) and reverse proxy notes

- Pass `--base /kb` (or set `GROVE_BASE_PATH=/kb` with `compose.yaml`) when hosting under a URL prefix; Grove emits all HTML routes, `/_astro/` bundles, `/_grove/` discovery shards, and Pagefind paths under that prefix.
- When serving a `--base /kb` output directly from `static-runtime`, mount the built directory at `/usr/share/nginx/html/kb:ro` (or configure your upstream reverse proxy to strip the `/kb` prefix before forwarding to the container). Keep custom error pages aligned with `<basePath>/404.html` and preserve `Cache-Control` and `Content-Type` headers in any upstream proxy.
- Static Mode is completely offline-capable (bundled KaTeX, Shiki, Mermaid, and Pagefind); avoid injecting restrictive proxy CSP rules that block local WASM execution or inline styles required by rendered math and diagrams.

### 3. Personal Mode in Docker, LAN, or Tailscale / VPN

`grove start` defaults to `127.0.0.1` loopback. For local Docker, private LAN, or Tailscale/VPN access, pass `--host`, repeatable (or comma-separated) `--allowed-cidr`, and optional `--allowed-origin`:

- **CIDR allowlist (`--allowed-cidr`)**: Enforced on the direct TCP socket peer IP (ignoring spoofable `X-Forwarded-For` headers). Loopback (`127.0.0.0/8`, `::1/128`) is always permitted. When `--host` is non-loopback and `--allowed-cidr` is omitted, Grove defaults to private/VPN ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `fc00::/7`, `fe80::/10`) and blocks public internet peers. Passing `--allowed-cidr 100.64.0.0/10` restricts access strictly to Tailscale + loopback.
- **Host & Origin checks (`--allowed-origin`)**: DNS-rebinding, `Sec-Fetch-Site`, `HttpOnly; SameSite=Strict` cookie, CSRF, and binding checks remain active. Numeric IP literals inside the allowed CIDRs work at the bound port; custom hostnames (such as Tailscale MagicDNS `https://grove.tailnet.ts.net`) must be listed via `--allowed-origin`.
- **No built-in login**: Personal Mode has no user login screen; never expose it to the public internet without an authenticating reverse proxy.

```sh
# Local Docker (binds host 127.0.0.1:4321 by default)
GROVE_LIBRARY_DIR=/path/to/library \
GROVE_PERSONAL_DIR=/path/to/personal \
GROVE_UID="$(id -u)" GROVE_GID="$(id -g)" \
docker compose --profile personal up -d personal

# Tailscale-only Personal Mode in Docker (bind host Tailscale IP + restrict CIDR)
GROVE_LIBRARY_DIR=/path/to/library \
GROVE_PERSONAL_DIR=/path/to/personal \
GROVE_PERSONAL_BIND_HOST=100.64.0.12 \
GROVE_ALLOWED_CIDRS=100.64.0.0/10 \
GROVE_ALLOWED_ORIGINS=https://grove.tailnet.ts.net \
GROVE_UID="$(id -u)" GROVE_GID="$(id -g)" \
docker compose --profile personal up -d personal

# Or natively via Node.js on a Tailscale/LAN host
grove start --library ./library --personal ./personal \
  --host 0.0.0.0 --port 4321 \
  --allowed-cidr 100.64.0.0/10 \
  --allowed-origin https://grove.tailnet.ts.net
```

## Agent entry points

Start with [AGENTS.md](AGENTS.md), the [context index](docs/agent/README.md), and the [skill registry](skills/README.md). Engine CLI commands and development workflows are available in this repository; knowledge maintenance stays in the separate library repository.

## Development

Use the [development status](plans/README.md), [case assignments](plans/coverage.md), [task record format](plans/records/README.md), [issue register](plans/issues.md), [debt register](plans/technical-debt.md), [CHANGELOG.md](CHANGELOG.md), and [maintenance and release policy](docs/development/maintenance.md).

Read the [workflow and completion criteria](docs/development/workflow.md), [engineering standards](docs/development/engineering.md), [module rules](docs/development/architecture.md), [testing policy](docs/development/testing.md), [Git policy](docs/development/git.md), and [decision records](docs/decisions/README.md). The [development](skills/development/development/SKILL.md) and [review](skills/development/code-review/SKILL.md) workflows are local to this repository.
