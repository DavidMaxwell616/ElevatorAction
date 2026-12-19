import { ACTION_LETTER_EDGES, INTRO_DURATION, actionLetterVisible, elevatorLetterY } from "./IntroSequence.js";

const SPLASH_TEXT = {
    "player-label": "PLAYER-1",
    "high-score-label": "HI-SCORE",
    "player-score": "000000",
    "high-score": "000000",
    copyright: "© TAITO CORP. MCMLXXXIII",
    credits: "CREDIT-0"
};

export class SplashScene extends Phaser.Scene {
    constructor() {
        super({ key: "SplashScene" });
    }

    preload() {
        this.load.bitmapFont("splash-font", "assets/fonts/press-start-2p.png", "assets/fonts/press-start-2p.fnt");
        this.load.spritesheet("splash-elevator-title", "assets/images/splash/splash-elevator.png", {
            frameWidth: 16,
            frameHeight: 32
        });
        // ACTION has variable-width letters; create their frames from the PNG below.
        this.load.image("splash-action-title", "assets/images/splash/splash-action.png");
        this.load.json("splash-layout", "assets/images/splash/layout.json");
    }

    create() {
        const layout = this.cache.json.get("splash-layout");
        this.cameras.main.setBackgroundColor("#000000");
        const splash = this.add.container(0, 0);
        this.introStartedAt = this.time.now;
        this.introLetters = [];
        this.introDetails = [];
        layout.parts.forEach(({ name, x, y, height }) => {
            const key = `splash-${name}`;
            if (name === "elevator-title" || name === "action-title") {
                const texture = this.textures.get(key);
                texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
                const edges = name === "elevator-title"
                    ? Array.from({length: 9}, (_, index) => index * 16) : ACTION_LETTER_EDGES;
                for (let index = 0; index < edges.length - 1; index++) {
                    const frame = name === "elevator-title" ? index : `letter-${index}`;
                    if (name === "action-title" && !texture.has(frame)) {
                        texture.add(frame, 0, edges[index], 0, edges[index + 1] - edges[index], height);
                    }
                    const letter = this.add.image(x + edges[index], y, key, frame).setOrigin(0, 0);
                    splash.add(letter);
                    this.introLetters.push({letter, index, y, elevator: name === "elevator-title"});
                }
            } else {
                const part = this.add.bitmapText(x, y, "splash-font", SPLASH_TEXT[name] ?? "", 8)
                    .setOrigin(0, 0);
                part.texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
                splash.add(part);
                if (name !== "copyright") this.introDetails.push(part);
            }
        });
        this.update();

        const fitSplash = (gameSize) => {
            const availableScale = Math.min(
                gameSize.width / layout.width,
                gameSize.height / layout.height
            );
            const scale = availableScale >= 1 ? Math.floor(availableScale) : availableScale;
            splash.setScale(scale);
            splash.setPosition(
                Math.round((gameSize.width - layout.width * scale) / 2),
                Math.round((gameSize.height - layout.height * scale) / 2)
            );
        };

        fitSplash(this.scale.gameSize);
        this.scale.on("resize", fitSplash);

        const startGame = () => this.scene.start("GameScene");

        this.input.once("pointerdown", startGame);
        this.input.keyboard.once("keydown", startGame);

        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.scale.off("resize", fitSplash);
        });
    }

    update() {
        const elapsed = this.time.now - this.introStartedAt;
        for (const {letter, index, y, elevator} of this.introLetters) {
            if (elevator) letter.setY(elevatorLetterY(index, elapsed, y));
            else letter.setVisible(actionLetterVisible(index, elapsed));
        }
        for (const part of this.introDetails) part.setVisible(elapsed >= INTRO_DURATION);
    }
}
