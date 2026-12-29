import type { SiteModel } from "../../../../core/index.js";
// @ts-expect-error Virtual module injected by build/astro-build.ts Vite plugin.
import { siteModel as rawSiteModel } from "virtual:grove-site-model";

export const siteModel = rawSiteModel as SiteModel;

/**
 * Serializes JSON safely for embedding inside `<script type="application/json">`,
 * preventing `</script>` breakouts and HTML line-separator edge cases.
 */
export function safeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}
