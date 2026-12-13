import {
  getTelemetryConsent,
  initTelemetry,
  isTelemetryConfigured,
  mountConsentBanner,
  onTelemetryConsentChange,
  resetTelemetryConsent,
  setTelemetryConsent,
  type TelemetryConsent,
} from "@easeupmush/shared/telemetry";

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

initTelemetry("site", { autocapture: true, recordOnInit: true });
mountConsentBanner();

const statusEl = document.getElementById("privacy-consent-status");
const acceptBtn = document.getElementById("privacy-accept");
const declineBtn = document.getElementById("privacy-decline");
const resetBtn = document.getElementById("privacy-reset");

function renderPrivacyStatus(consent: TelemetryConsent): void {
  if (!statusEl) return;
  if (!isTelemetryConfigured()) {
    statusEl.textContent =
      "Telemetry is currently off in this build (local dev / no project key configured).";
  } else if (consent === "granted") {
    statusEl.textContent =
      "Current setting: Session replay & analytics accepted (cookies enabled).";
  } else if (consent === "denied") {
    statusEl.textContent =
      "Current setting: Cookieless stats & crash logs only (no session replay or analytics cookies).";
  } else {
    statusEl.textContent =
      "Current setting: Not chosen yet (running cookieless without session replay).";
  }
  if (acceptBtn instanceof HTMLButtonElement) {
    acceptBtn.disabled = consent === "granted";
  }
  if (declineBtn instanceof HTMLButtonElement) {
    declineBtn.disabled = consent === "denied";
  }
  if (resetBtn instanceof HTMLButtonElement) {
    resetBtn.hidden = consent === "unset";
  }
}

if (statusEl) {
  renderPrivacyStatus(getTelemetryConsent());
  onTelemetryConsentChange(renderPrivacyStatus);

  acceptBtn?.addEventListener("click", () => {
    setTelemetryConsent(true);
  });
  declineBtn?.addEventListener("click", () => {
    setTelemetryConsent(false);
  });
  resetBtn?.addEventListener("click", () => {
    resetTelemetryConsent();
    mountConsentBanner();
  });
}
