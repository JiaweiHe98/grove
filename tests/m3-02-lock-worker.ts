import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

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

const { atomicWriteJson, withLock } = await import("../personal/index.js");

interface CounterState {
  value: number;
  events: string[];
}

async function main(): Promise<void> {
  const [groveHome, libraryId, noteId, counterPath, iterationsRaw, workerId] =
    process.argv.slice(2);
  if (
    !groveHome ||
    !libraryId ||
    !noteId ||
    !counterPath ||
    !iterationsRaw ||
    !workerId
  ) {
    throw new Error("Missing worker arguments");
  }
  const iterations = Number(iterationsRaw);
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("Invalid iterations count");
  }

  for (let i = 0; i < iterations; i++) {
    await withLock(
      {
        groveHome,
        libraryId,
        noteId,
        timeoutMs: 10000,
        leaseMs: 15000,
        pollIntervalMs: 8,
      },
      async () => {
        const current: CounterState = existsSync(counterPath)
          ? (JSON.parse(readFileSync(counterPath, "utf8")) as CounterState)
          : { value: 0, events: [] };
        current.events.push(`enter:${workerId}:${i}`);
        // Small pause inside critical section exposes any missing mutual exclusion immediately.
        await delay(5);
        current.value += 1;
        current.events.push(`exit:${workerId}:${i}`);
        atomicWriteJson(counterPath, current);
      },
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
