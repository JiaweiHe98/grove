import type { SiteModel } from "../../../../core/index.js";
// @ts-expect-error Virtual module injected by build/astro-build.ts Vite plugin.
import { siteModel as rawSiteModel } from "virtual:grove-site-model";

export const siteModel = rawSiteModel as SiteModel;
