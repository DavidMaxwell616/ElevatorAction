import { GameScene } from "./GameScene.js";
import { SplashScene } from "./SplashScene.js";


const config = {
    type: Phaser.AUTO,
    parent: "game",
    width: 800,
    height: 600,
    backgroundColor: "#000000",
    physics: {
        default: "arcade",
        arcade: {
            gravity: { y: 0 },
            debug: false
        }
    },
    scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH
    },
    scene: [SplashScene, GameScene]
};

// Canvas text must be created after the font is available to avoid fallback glyphs.
try {
    await document.fonts.load('8px "Press Start 2P"');
} catch (error) {
    console.warn("Could not load the game font; using monospace.", error);
}
export const game = new Phaser.Game(config);
