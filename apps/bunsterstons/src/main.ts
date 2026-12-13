import {
  initTelemetry,
  mountConsentBanner,
  startReplay,
  track,
  watchCanvasContextLost,
} from "@easeupmush/shared/telemetry";
import { Game } from "./game/Game";

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error("Missing #game canvas");
}

initTelemetry("bunsterstons", { canvas: true });
mountConsentBanner();
watchCanvasContextLost(canvas);

const game = new Game(canvas);
game.start();
track("game_loaded");
startReplay();
