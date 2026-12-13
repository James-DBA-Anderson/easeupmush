import {
  initTelemetry,
  mountConsentBanner,
  watchCanvasContextLost,
} from "@easeupmush/shared/telemetry";
import { Game } from "./game/game";

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error("Missing #game canvas");
}

initTelemetry("simpompey", { canvas: true });
mountConsentBanner();
watchCanvasContextLost(canvas);

const game = new Game(canvas);
game.start();
