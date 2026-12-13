import posthog from "posthog-js";

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

// Capture meaningful link clicks (games, support, social) with one delegated listener.
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (!link) return;

  const url = new URL(link.href, window.location.href);

  if (url.origin === window.location.origin) {
    const match = url.pathname.match(/^\/games\/([^/]+)\//);
    if (match) {
      posthog.logger.info("game launch link clicked", {
        game: match[1],
        source_path: window.location.pathname,
      });
      posthog.capture("game_play_clicked", {
        game: match[1],
        variant:
          url.pathname.endsWith("debug.html") || url.searchParams.has("debug")
            ? "debug"
            : "play",
        source_path: window.location.pathname,
      });
    }
    return;
  }

  if (url.hostname === "buymeacoffee.com") {
    posthog.capture("support_link_clicked", {
      destination: "buymeacoffee",
      source_path: window.location.pathname,
    });
  } else if (url.hostname.endsWith("instagram.com")) {
    posthog.capture("social_link_clicked", {
      network: "instagram",
      source_path: window.location.pathname,
    });
  }
});

const posthogToken = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const posthogHost = import.meta.env.VITE_POSTHOG_HOST;

if (posthogToken && posthogHost) {
  posthog.init(posthogToken, {
    api_host: posthogHost,
    defaults: "2025-05-24",
    // Captures uncaught errors and unhandled promise rejections globally.
    capture_exceptions: true,
    // Only lines sent via posthog.logger are exported; console output is not captured.
    logs: {
      serviceName: "easeupmush-site",
      environment: import.meta.env.MODE,
    },
  });
  posthog.logger.info("site page loaded", {
    path: window.location.pathname,
  });
} else if (import.meta.env.DEV) {
  const missing = !posthogToken
    ? "VITE_POSTHOG_PROJECT_TOKEN"
    : "VITE_POSTHOG_HOST";
  throw new Error(
    `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`,
  );
}
