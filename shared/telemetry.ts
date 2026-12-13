import posthog, { type PostHogConfig } from "posthog-js";

export type AppId =
  | "site"
  | "pompey-punch-up"
  | "pompeymon"
  | "canoe-lake-cleanup"
  | "bunsterstons"
  | "backflip-bill"
  | "pompey-jim"
  | "simpompey";

export type TelemetryConsent = "unset" | "granted" | "denied";

export interface InitTelemetryOptions {
  /** Capture 2D/WebGL `<canvas>` snapshots when session recording is active. */
  canvas?: boolean;
  /** Capture DOM clicks/inputs automatically (useful on site pages, noisy in games). */
  autocapture?: boolean;
  /** Immediately start session recording if consent is already granted (defaults to true on site, false until startReplay() in games). */
  recordOnInit?: boolean;
}

declare const __APP_VERSION__: string | undefined;

const CONSENT_STORAGE_KEY = "easeupmush:telemetry-consent";
const BANNER_HOST_ID = "easeupmush-telemetry-banner";

interface ViteEnvLike {
  DEV?: boolean;
  PROD?: boolean;
  VITE_POSTHOG_KEY?: string;
  VITE_POSTHOG_HOST?: string;
  VITE_POSTHOG_DEV?: string;
}

function readEnv(): ViteEnvLike {
  return (
    (import.meta as unknown as { env?: ViteEnvLike }).env ?? {}
  );
}

let activeApp: AppId = "site";
let initialized = false;
let liveClient = false;
let replayWanted = false;
let canvasEnabled = false;
let bannerMounted = false;
const consentListeners = new Set<(consent: TelemetryConsent) => void>();

function readStoredConsent(): TelemetryConsent {
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (raw === "granted" || raw === "denied") return raw;
  } catch {
    /* storage blocked */
  }
  return "unset";
}

function writeStoredConsent(next: TelemetryConsent): void {
  try {
    if (next === "unset") {
      window.localStorage.removeItem(CONSENT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, next);
    }
  } catch {
    /* storage blocked */
  }
}

function notifyConsentListeners(): void {
  const current = getTelemetryConsent();
  for (const fn of consentListeners) {
    try {
      fn(current);
    } catch {
      /* ignore subscriber errors */
    }
  }
}

export function isTelemetryConfigured(): boolean {
  const env = readEnv();
  const key = env.VITE_POSTHOG_KEY?.trim() ?? "";
  if (!key) return false;
  if (env.DEV && env.VITE_POSTHOG_DEV !== "1") return false;
  return true;
}

export function getTelemetryConsent(): TelemetryConsent {
  return readStoredConsent();
}

export function onTelemetryConsentChange(
  listener: (consent: TelemetryConsent) => void,
): () => void {
  consentListeners.add(listener);
  return () => {
    consentListeners.delete(listener);
  };
}

function applyConsentToPosthog(consent: TelemetryConsent): void {
  if (!liveClient) return;
  if (consent === "granted") {
    posthog.opt_in_capturing({ captureEventName: false });
    if (replayWanted) {
      posthog.startSessionRecording();
    }
  } else if (consent === "denied") {
    posthog.stopSessionRecording();
    posthog.opt_out_capturing();
  }
}

export function setTelemetryConsent(granted: boolean): void {
  const next: TelemetryConsent = granted ? "granted" : "denied";
  writeStoredConsent(next);
  applyConsentToPosthog(next);
  removeConsentBanner();
  notifyConsentListeners();
  if (granted) {
    track("telemetry_consent_granted", { app: activeApp });
  }
}

export function resetTelemetryConsent(): void {
  writeStoredConsent("unset");
  if (liveClient) {
    posthog.stopSessionRecording();
    posthog.opt_out_capturing();
    posthog.reset();
  }
  notifyConsentListeners();
}

export function initTelemetry(
  app: AppId,
  opts: InitTelemetryOptions = {},
): void {
  activeApp = app;
  canvasEnabled = opts.canvas ?? false;
  replayWanted = opts.recordOnInit ?? (app === "site");
  if (initialized) return;
  initialized = true;

  const env = readEnv();
  const key = env.VITE_POSTHOG_KEY?.trim() ?? "";
  const devDryRun = Boolean(env.DEV && env.VITE_POSTHOG_DEV !== "1");

  if (!key || devDryRun) {
    if (env.DEV) {
      console.debug("[telemetry] dry-run mode", {
        app,
        reason: !key ? "VITE_POSTHOG_KEY unset" : "VITE_POSTHOG_DEV!=1",
      });
    }
    return;
  }

  const host =
    env.VITE_POSTHOG_HOST?.trim() ||
    (env.DEV ? "https://eu.i.posthog.com" : "/ingest");
  const consent = readStoredConsent();
  const version =
    typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

  const config: Partial<PostHogConfig> = {
    api_host: host,
    ui_host: "https://eu.posthog.com",
    defaults: "2026-08-30",
    cookieless_mode: "on_reject",
    opt_out_capturing_by_default: true,
    autocapture: opts.autocapture ?? app === "site",
    capture_pageview: "history_change",
    capture_pageleave: true,
    capture_exceptions: true,
    disable_session_recording: true,
    session_recording: {
      maskAllInputs: true,
      ...(canvasEnabled
        ? {
            captureCanvas: {
              recordCanvas: true,
              canvasFps: 2,
              canvasQuality: "0.2",
            },
            canvasCapture: {
              resolutionScale: 0.5,
            },
          }
        : {}),
    },
    loaded: (ph) => {
      ph.register({
        app,
        app_version: version,
        env: env.DEV ? "dev" : "prod",
      });
      if (consent === "granted") {
        posthog.opt_in_capturing({ captureEventName: false });
        if (replayWanted) {
          ph.startSessionRecording();
        }
      } else if (consent === "denied") {
        ph.opt_out_capturing();
      }
    },
  };

  posthog.init(key, config);
  liveClient = true;
}

/**
 * Call once the player actually enters gameplay so idle/title visits don't
 * consume the monthly session-replay quota. Only records if consent was granted.
 */
export function startReplay(): void {
  replayWanted = true;
  if (!liveClient) return;
  if (readStoredConsent() === "granted") {
    posthog.startSessionRecording();
  }
}

export function track(
  event: string,
  props?: Record<string, unknown>,
): void {
  const payload = { app: activeApp, ...props };
  if (!liveClient) {
    if (readEnv().DEV) {
      console.debug("[telemetry:event]", event, payload);
    }
    return;
  }
  posthog.capture(event, payload);
}

export function captureError(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  const err =
    error instanceof Error
      ? error
      : new Error(typeof error === "string" ? error : String(error));
  const payload = { app: activeApp, ...context };
  if (!liveClient) {
    if (readEnv().DEV) {
      console.debug("[telemetry:error]", err, payload);
    }
    return;
  }
  posthog.captureException(err, payload);
}

/** Report GPU / WebGL context losses to PostHog Error Tracking. */
export function watchCanvasContextLost(
  canvas: HTMLCanvasElement | null | undefined,
  extra?: Record<string, unknown>,
): void {
  if (!canvas) return;
  canvas.addEventListener("webglcontextlost", (ev) => {
    captureError(new Error("WebGL context lost"), {
      kind: "webglcontextlost",
      defaultPrevented: ev.defaultPrevented,
      ...extra,
    });
  });
}

function removeConsentBanner(): void {
  const existing = document.getElementById(BANNER_HOST_ID);
  if (existing) existing.remove();
  bannerMounted = false;
}

/**
 * Mounts a compact, shadow-DOM consent banner when telemetry is configured and
 * the visitor hasn't made a choice yet. Safe on both marketing pages and full-screen games.
 */
export function mountConsentBanner(): void {
  if (bannerMounted) return;
  if (typeof document === "undefined") return;
  if (readStoredConsent() !== "unset") return;
  if (!isTelemetryConfigured()) return;
  if (document.getElementById(BANNER_HOST_ID)) return;

  bannerMounted = true;
  const host = document.createElement("div");
  host.id = BANNER_HOST_ID;
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host {
        position: fixed;
        right: 0.9rem;
        bottom: 0.9rem;
        z-index: 2147483000;
        max-width: min(24rem, calc(100vw - 1.8rem));
        font-family: "Source Sans 3", system-ui, -apple-system, sans-serif;
        color: #e8f0f4;
      }
      .card {
        background: rgba(11, 28, 36, 0.94);
        border: 1px solid rgba(200, 221, 230, 0.24);
        border-radius: 10px;
        padding: 0.75rem 0.9rem;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.48);
        backdrop-filter: blur(8px);
        font-size: 0.86rem;
        line-height: 1.4;
      }
      .title {
        margin: 0 0 0.25rem;
        font-weight: 700;
        color: #f0a23a;
        font-size: 0.88rem;
      }
      p {
        margin: 0 0 0.65rem;
        color: #c8dde6;
      }
      a {
        color: #e8f0f4;
        text-underline-offset: 2px;
      }
      a:hover {
        color: #ffc46b;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        align-items: center;
      }
      button {
        font: inherit;
        font-size: 0.82rem;
        font-weight: 700;
        border-radius: 6px;
        padding: 0.36rem 0.72rem;
        cursor: pointer;
        border: 1px solid rgba(200, 221, 230, 0.32);
        background: transparent;
        color: #e8f0f4;
      }
      button:hover {
        border-color: #f0a23a;
        color: #ffc46b;
      }
      button.primary {
        background: #f0a23a;
        border-color: #f0a23a;
        color: #07141a;
      }
      button.primary:hover {
        background: #ffc46b;
        border-color: #ffc46b;
        color: #07141a;
      }
      @media (max-width: 520px) {
        :host {
          left: 0.75rem;
          right: 0.75rem;
          bottom: 0.75rem;
          max-width: none;
        }
      }
    </style>
    <aside class="card" role="dialog" aria-label="Analytics and crash reporting consent">
      <div class="title">Crash reports &amp; gameplay stats</div>
      <p>
        Help us spot broken bits. Accepting turns on session replay and cookies;
        declining keeps basic cookieless stats and crash logs only.
        <a href="/about/#privacy">Details</a>
      </p>
      <div class="actions">
        <button type="button" class="primary" data-choice="accept">Accept replay</button>
        <button type="button" data-choice="decline">Cookieless only</button>
      </div>
    </aside>
  `;

  shadow
    .querySelector('[data-choice="accept"]')
    ?.addEventListener("click", () => setTelemetryConsent(true));
  shadow
    .querySelector('[data-choice="decline"]')
    ?.addEventListener("click", () => setTelemetryConsent(false));

  const attach = () => {
    if (!document.body || document.getElementById(BANNER_HOST_ID)) return;
    document.body.appendChild(host);
  };
  if (document.body) attach();
  else window.addEventListener("DOMContentLoaded", attach, { once: true });
}
