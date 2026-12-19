import test from "node:test";
import assert from "node:assert/strict";

globalThis.Phaser = {Scene: class {}};
const { SplashScene } = await import("../js/SplashScene.js");

test("splash loads only PNG title sheets and layout data, with no SVG assets", () => {
    const scene = new SplashScene();
    const loaded = [];
    scene.load = {
        bitmapFont: (key, image, data) => loaded.push(image, data),
        spritesheet: (key, path) => loaded.push(path),
        image: (key, path) => loaded.push(path),
        json: (key, path) => loaded.push(path),
        svg: () => assert.fail("Splash must not load SVG images")
    };
    scene.preload();
    assert.deepEqual(loaded, [
        "assets/fonts/press-start-2p.png",
        "assets/fonts/press-start-2p.fnt",
        "assets/images/splash/splash-elevator.png",
        "assets/images/splash/splash-action.png",
        "assets/images/splash/layout.json"
    ]);
});
