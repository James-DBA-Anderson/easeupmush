import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Shared Vite wiring for PostHog telemetry across all Ease Up Mush apps:
 * - Loads `.env` / `.env.local` from the monorepo root so one file covers all 8 apps.
 * - Aliases `@easeupmush/shared/telemetry` consistently even in configs with custom aliases.
 * - Emits hidden source maps when `POSTHOG_SOURCEMAPS=1` (used in CI before `@posthog/cli` upload).
 */
export function telemetryVitePlugin() {
  const enableHiddenMaps = process.env.POSTHOG_SOURCEMAPS === "1";
  return {
    name: "easeupmush-telemetry",
    config(userConfig) {
      const existingMap = userConfig?.build?.sourcemap;
      const shouldSetHidden =
        enableHiddenMaps && (existingMap === undefined || existingMap === false);
      return {
        envDir: repoRoot,
        resolve: {
          alias: {
            "@easeupmush/shared/telemetry": resolve(repoRoot, "shared/telemetry.ts"),
          },
        },
        ...(shouldSetHidden ? { build: { sourcemap: "hidden" } } : {}),
      };
    },
  };
}
