#!/usr/bin/env node
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Map NodeNext .js relative specifiers to sibling .ts files for Node 24/26
// native type-stripping execution without a separate build step.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      specifier.endsWith(".js") &&
      context.parentURL?.startsWith("file:")
    ) {
      const candidateUrl = new URL(
        `${specifier.slice(0, -3)}.ts`,
        context.parentURL,
      );
      if (existsSync(fileURLToPath(candidateUrl))) {
        return { url: candidateUrl.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { runGroveCli } = await import("./index.js");
const result = await runGroveCli(process.argv.slice(2));
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
