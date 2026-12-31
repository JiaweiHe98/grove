# syntax=docker/dockerfile:1

# Grove Engine Docker image (multi-stage)
#
# Targets:
# - cli:            Runs `grove check`, `grove build`, and `grove export` against
#                   read-only mounted libraries without baking library data into the image.
# - static-runtime: Minimal, rootless nginx server for static Grove builds and
#                   human-approved exports (zero backend, zero Node.js, zero private data).
#
# Personal Mode (`grove start`) is intentionally NOT exposed by this image.
# It binds strictly to 127.0.0.1 loopback and should run locally via Node.js.

ARG NODE_IMAGE=node:24-slim
ARG PNPM_VERSION=11.25.0
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:alpine

# ---------------------------------------------------------------------------
# Stage 1: Controlled Grove CLI runner (`grove check`, `grove build`, `grove export`)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS cli

ARG PNPM_VERSION
ENV NODE_ENV=production \
    ASTRO_TELEMETRY_DISABLED=1 \
    GROVE_HOME=/tmp/grove-home

WORKDIR /app

# Install the pinned pnpm version matching package.json#packageManager
RUN npm install --global --no-audit --no-fund "pnpm@${PNPM_VERSION}"

# Install locked production dependencies only (excludes Playwright/ESLint/Vitest)
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod \
    && pnpm store prune

# Copy Grove engine modules required by the CLI
COPY core/ ./core/
COPY content/ ./content/
COPY search/ ./search/
COPY reader/ ./reader/
COPY build/ ./build/
COPY personal/ ./personal/
COPY cli/ ./cli/

# Ensure Astro/Rolldown scratch directories, default GROVE_HOME, and default
# /output working directory are writable for non-root and custom `--user` runs.
# Using WORKDIR /output keeps Astro's `.astro/.prerender` directory on the same
# mounted filesystem as `--out /output/site`, avoiding cross-device EXDEV errors.
RUN mkdir -p /app/.astro /app/build/astro/.astro /tmp/grove-home /output \
    && chown -R node:node /app/.astro /app/build/astro/.astro /tmp/grove-home /output \
    && chmod 1777 /app/.astro /app/build/astro/.astro /tmp/grove-home /output

WORKDIR /output
USER node

ENTRYPOINT ["node", "/app/cli/bin.ts"]
CMD ["--help"]

# ---------------------------------------------------------------------------
# Stage 2: Zero-backend static reading site runtime (default target)
# ---------------------------------------------------------------------------
FROM ${NGINX_IMAGE} AS static-runtime

# Remove the default welcome config and install Grove's static hosting config.
# Mount a pre-built static output directory (from `grove build` or approved
# `grove export`) read-only at /usr/share/nginx/html.
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
