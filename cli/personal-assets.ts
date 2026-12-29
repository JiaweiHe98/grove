import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PersonalReaderAssets } from "../personal/index.js";

interface RolldownOutputChunk {
  readonly type: string;
  readonly code?: string;
}

interface RolldownBundle {
  generate(options: { format: "es" }): Promise<{
    readonly output: readonly RolldownOutputChunk[];
  }>;
  close(): Promise<void>;
}

interface RolldownModule {
  rolldown(options: {
    input: string;
    platform: "browser";
  }): Promise<RolldownBundle>;
}

let cachedAssetsPromise: Promise<PersonalReaderAssets> | null = null;

/**
 * Bundles `reader/personal.ts` into a single browser-safe ESM script using
 * Astro's already-installed `rolldown` bundler and pairs it with
 * `reader/styles/personal.css`. Neither asset is ever written into the static
 * site output directory.
 */
export async function buildPersonalReaderAssets(): Promise<PersonalReaderAssets> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = (async () => {
      const req = createRequire(import.meta.url);
      const astroPkgPath = req.resolve("astro/package.json");
      const astroReq = createRequire(astroPkgPath);
      const rolldownPath = astroReq.resolve("rolldown");
      const rd = (await import(
        pathToFileURL(rolldownPath).href
      )) as RolldownModule;

      const entryPath = fileURLToPath(
        new URL("../reader/personal.ts", import.meta.url),
      );
      const cssPath = fileURLToPath(
        new URL("../reader/styles/personal.css", import.meta.url),
      );

      const bundle = await rd.rolldown({
        input: entryPath,
        platform: "browser",
      });
      try {
        const result = await bundle.generate({ format: "es" });
        const chunk = result.output.find(
          (item) => item.type === "chunk" && typeof item.code === "string",
        );
        if (!chunk?.code) {
          throw new Error("Personal reader bundle produced no JS output chunk");
        }
        const styleCss = readFileSync(cssPath, "utf8");
        return {
          scriptJs: chunk.code,
          styleCss,
        };
      } finally {
        await bundle.close();
      }
    })();
  }
  return cachedAssetsPromise;
}

/**
 * Clears the cached Personal Mode asset bundle (intended for tests or hot edits).
 */
export function resetPersonalReaderAssetsCache(): void {
  cachedAssetsPromise = null;
}
