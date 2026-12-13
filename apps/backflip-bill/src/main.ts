import {
  initTelemetry,
  mountConsentBanner,
  startReplay,
  track,
  watchCanvasContextLost,
} from "@easeupmush/shared/telemetry";
import { Game } from "./game/game";

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error("Missing #game canvas");
}

initTelemetry("backflip-bill", { canvas: true });
mountConsentBanner();
watchCanvasContextLost(canvas);

const game = new Game(canvas);
game.start();
track("game_loaded");
startReplay();

if (import.meta.env.DEV) {
  void import("./game/debugMenu").then(({ mountDebugMenu }) => {
    mountDebugMenu(game);
  });
}
