import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Resolves a preinstalled Playwright browser executable from
 * `PLAYWRIGHT_BROWSERS_PATH` when the pinned revision expected by
 * `@playwright/test` is absent in the sandbox environment.
 */
export function resolveBrowserExecutable(
  name: "chromium" | "webkit",
  defaultExe: string,
): string | undefined {
  if (existsSync(defaultExe)) return undefined;
  const browsersDir = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (!browsersDir || !existsSync(browsersDir)) return undefined;
  const prefix = name === "chromium" ? "chromium_headless_shell-" : "webkit-";
  const match = readdirSync(browsersDir)
    .filter((d) => d.startsWith(prefix))
    .sort()
    .at(-1);
  if (!match) return undefined;
  const candidate =
    name === "chromium"
      ? join(
          browsersDir,
          match,
          "chrome-headless-shell-linux64",
          "chrome-headless-shell",
        )
      : join(browsersDir, match, "pw_run.sh");
  return existsSync(candidate) ? candidate : undefined;
}
