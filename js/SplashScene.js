import { ACTION_LETTER_EDGES, INTRO_DURATION, actionLetterVisible, elevatorLetterY } from "./IntroSequence.js";

export class SplashScene extends Phaser.Scene {
    constructor() {
        super({ key: "SplashScene" });
    }

    preload() {
        this.load.spritesheet("splash-elevator-title", "assets/images/splash-elevator.png", {
            frameWidth: 16,
            frameHeight: 32
        });
        // ACTION has variable-width letters; create their frames from the PNG below.
        this.load.image("splash-action-title", "assets/images/splash-action.png");
        this.load.once("filecomplete-json-splash-layout", (_key, _type, layout) => {
            layout.parts.forEach(({ name }) => {
                if (name === "elevator-title" || name === "action-title") return;
                this.load.svg(`splash-${name}`, `assets/images/splash/${name}.svg`);
            });
        });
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
            const texture = this.textures.get(key);
            texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
            if (name === "elevator-title" || name === "action-title") {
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
                const part = this.add.image(x, y, key).setOrigin(0, 0);
                splash.add(part);
                if (name !== "copyright") this.introDetails.push(part);
            }
        });
        this.update();

        const fitSplash = (gameSize) => {
            const scale = Math.min(
                gameSize.width / layout.width,
                gameSize.height / layout.height
            );
            splash.setScale(scale);
            splash.setPosition(
                (gameSize.width - layout.width * scale) / 2,
                (gameSize.height - layout.height * scale) / 2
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
