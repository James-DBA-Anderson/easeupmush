import Phaser from "phaser";
import {
  initTelemetry,
  mountConsentBanner,
  startReplay,
  track,
  watchCanvasContextLost,
} from "@easeupmush/shared/telemetry";
import { gameConfig } from "./game/config";
import { keepPixelPerfect } from "./game/screenFit";
import { mountTouchPad } from "./game/touch";

const parent = document.getElementById("game-screen");
if (!parent) throw new Error("Missing #game-screen");

initTelemetry("pompeymon", { canvas: true });
mountConsentBanner();

mountTouchPad();
const game = new Phaser.Game({ ...gameConfig, parent });
game.events.once(Phaser.Core.Events.READY, () => {
  keepPixelPerfect(game, parent);
  track("game_loaded");
  startReplay();
  watchCanvasContextLost(game.canvas);
});
