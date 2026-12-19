import { GameplayScene } from "./GameplayScene.js";
import { makeStageLayout } from "./StageLayout.js";
import { prepareBackgroundTexture, prepareFloorTexture } from "./BuildingSystem.js";

export class GameScene extends GameplayScene {
    constructor() {
        super({ key: "GameScene" });
    }

    preload() {
        this.load.json("data", "assets/json/data.json");
        this.load.image("background", "assets/images/background.png");
        this.load.image("floors", "assets/images/background foreground.png");
        this.load.image("elevator", "assets/images/elevator.png");
        this.load.spritesheet("bullet", "assets/images/bullet.png", {
            frameWidth: 13,
            frameHeight: 13
        });
        this.load.spritesheet("doors", "assets/images/doors.png", {
            frameWidth: 16,
            frameHeight: 30
        });
        this.load.spritesheet("enemy", "assets/images/enemy.png", {
            frameWidth: 30,
            frameHeight: 30
        });
        this.load.spritesheet("light", "assets/images/light.png", {
            frameWidth: 20,
            frameHeight: 20
        });
        this.load.spritesheet("player_gun", "assets/images/player_gun.png", {
            frameWidth: 20,
            frameHeight: 20
        });
        this.load.spritesheet("player", "assets/images/player.png", {
            frameWidth: 30,
            frameHeight: 30
        });
    }

    create() {
        const data = makeStageLayout(this.cache.json.get("data"), this.stage, this.layoutSeed);
        this.stageLayout = data;
        this.building = null;
        this.playerReady = false;
        this.enemies = [];
        this.createPlayerAnimations();
        for (const [color, start] of [["blue", 0], ["red", 5]]) {
            for (const action of ["open", "close"]) {
                const key = `door-${color}-${action}`;
                if (this.anims.exists(key)) continue;
                const frames = this.anims.generateFrameNumbers("doors", {start, end: start + 4});
                this.anims.create({key, frames: action === "close" ? frames.reverse() : frames,
                    frameRate: 15, repeat: 0});
            }
        }
        prepareFloorTexture(this, data);
        prepareBackgroundTexture(this, data);

        const background = this.add.image(0, 0, "level-background").setOrigin(0, 0);

        const mapSprite = (location, texture, frame) => {
            const sprite = this.add
                .sprite(location.x, location.y, texture, frame)
                .setData("mapLocation", location)
                .setDepth(1);

            if (location.id) {
                sprite.setName(location.id);
            }

            return sprite;
        };


        this.doors = data.doors.map((location) =>
            mapSprite(location, "doors", location.type === "red" ? 5 : 0).setFlipX(location.direction === 1)
        );
        this.lights = data.lights.map((location) =>
            mapSprite(location, "light", 0)
        );
        this.elevators = data.elevators.map((location) =>
            this.physics.add
                .sprite(location.x, location.y, "elevator")
                .setData("mapLocation", location)
                .setData("shaft", data.shafts.find(shaft => shaft.id === location.shaftId))
                .setDepth(1)
                .setImmovable(true)
        );
        this.bullets = this.physics.add.group({ allowGravity: false });
        this.cursors = this.input.keyboard.createCursorKeys();
        this.input.keyboard.addCapture([
            Phaser.Input.Keyboard.KeyCodes.UP,
            Phaser.Input.Keyboard.KeyCodes.DOWN,
            Phaser.Input.Keyboard.KeyCodes.LEFT,
            Phaser.Input.Keyboard.KeyCodes.RIGHT,
            Phaser.Input.Keyboard.KeyCodes.SPACE
        ]);
        this.fireKey = this.input.keyboard.addKey(
            Phaser.Input.Keyboard.KeyCodes.SPACE
        );
        this.elevatorSpeed = 250;
        // The rear floor edge is at row 48 of the 55px elevator image.
        this.elevatorFloorInset = 7;
        this.playerMoveSpeed = 220;
        const floors = this.add
            .image(0, 0, "level-floors")
            .setOrigin(0, 0)
            .setDepth(2);

        const fitBackground = (gameSize) => {
            const scale = gameSize.width / data.coordinateSystem.width;
            const previousScale = this.mapScale;
            const preservePositions = previousScale && this.playerReady;
            const ratio = preservePositions ? scale / previousScale : 1;
            this.mapScale = scale;
            this.elevatorSnapOffset = this.elevatorFloorInset * scale;
            background.setScale(scale);
            floors.setScale(scale);

            [...this.doors, ...this.lights, ...this.elevators].forEach((sprite) => {
                const location = sprite.getData("mapLocation");
                const moving = preservePositions && (sprite.body || sprite.getData("dropped"));
                const x = moving ? sprite.x * ratio : location.x * scale;
                const y = moving ? sprite.y * ratio : location.y * scale;

                sprite.setPosition(x, y);
                sprite.setScale(scale);

                if (sprite.body) {
                    sprite.body.reset(x, y);
                    const target = sprite.getData("targetFloor");
                    if (target !== undefined) sprite.setData("targetFloor", target * ratio);
                }
            });

            if (preservePositions) {
                this.player.setScale(scale);
                this.player.body.reset(this.player.x * ratio, this.player.y * ratio);
                this.playerFloorY *= ratio;
                this.playerVelocityY *= ratio;
                if (this.fallStartFeet !== null) this.fallStartFeet *= ratio;
                for (const agent of this.enemies) {
                    agent.sprite.setScale(scale).setPosition(agent.sprite.x * ratio, agent.sprite.y * ratio);
                    agent.floorY *= ratio;
                    agent.velocityY *= ratio;
                    if (agent.gun) {
                        agent.gun.setScale(scale).setPosition(agent.gun.x * ratio, agent.gun.y * ratio);
                    }
                }
                for (const bullet of this.bullets.getChildren()) {
                    const velocityX = bullet.body.velocity.x * ratio;
                    bullet.setScale(scale);
                    bullet.body.reset(bullet.x * ratio, bullet.y * ratio);
                    bullet.setVelocityX(velocityX);
                    bullet.setData("previousX", bullet.getData("previousX") * ratio);
                }
                for (const lamp of this.fallingLamps) lamp.velocityY *= ratio;
                if (this.playerGun) this.playerGun.setScale(scale);
            }


            this.worldHeight = Math.max(gameSize.height, background.displayHeight);
            this.floorSnapDistance = 2 * scale;
            this.floorYPositions = [];

            // Match the light floor surface below its one-pixel rear outline.
            // Shaft-bottom collision still stops at the solid floor boundary.
            for (
                let floorY = 149 * scale;
                floorY <= this.worldHeight;
                floorY += 48 * scale
            ) {
                this.floorYPositions.push(floorY);
            }

            this.cameras.main.setBounds(
                0,
                0,
                gameSize.width,
                this.worldHeight
            );
            this.physics.world.setBounds(
                0,
                0,
                gameSize.width,
                this.worldHeight
            );
            this.cameras.main.setScroll(0, preservePositions ? this.cameras.main.scrollY * ratio : 0);
            this.building?.drawLighting();
            this.building?.drawCables();
        };

        fitBackground(this.scale.gameSize);
        this.initializeCombat();
        this.fireGrapplingHook(background);
        this.scale.on("resize", fitBackground);

        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            this.scale.off("resize", fitBackground);
        });
    }

    createPlayerAnimations() {
        const animations = [
            { key: "player-idle", frames: [0], frameRate: 1, repeat: -1 },
            { key: "player-walk", frames: [0, 1], frameRate: 8, repeat: -1 },
            { key: "player-crouch", frames: [2], frameRate: 1, repeat: -1 },
            { key: "player-jump", frames: [3, 4], frameRate: 10, repeat: 0 },
            { key: "player-fall", frames: [4], frameRate: 1, repeat: -1 },
            { key: "player-up-escalator", frames: [5], frameRate: 1, repeat: -1 },
            { key: "player-down-escalator", frames: [6], frameRate: 1, repeat: -1 },
            { key: "player-squash", frames: [7, 8], frameRate: 8, repeat: 0 },
            { key: "player-on-rope", frames: [9, 10], frameRate: 8, repeat: -1 },
            { key: "player-with-file-idle", frames: [11], frameRate: 1, repeat: -1 },
            { key: "player-with-file-walk", frames: [11, 12], frameRate: 8, repeat: -1 },
            { key: "player-with-file-crouch", frames: [13], frameRate: 5, repeat: -1 },
            { key: "player-with-file-sit", frames: [14, 15], frameRate: 5, repeat: -1 },
            { key: "player-die", frames: [16, 17, 18], frameRate: 1, repeat: 0 },
            { key: "enemy-die", texture: "enemy", frames: [9, 10, 11], frameRate: 10, repeat: 0 },
            {
                key: "fire-gun",
                texture: "player_gun",
                frames: [0, 1],
                frameRate: 12,
                repeat: 0
            }
        ];

        animations.forEach((animation) => {
            if (this.anims.exists(animation.key)) {
                return;
            }

            this.anims.create({
                ...animation,
                frames: this.anims.generateFrameNumbers(
                    animation.texture ?? "player",
                    {
                        frames: animation.frames
                    }
                )
            });
        });
    }

    fireGrapplingHook(background) {
        const scale = background.scaleX;
        const start = new Phaser.Math.Vector2(4 * scale, 53 * scale);
        const target = new Phaser.Math.Vector2(113 * scale, 105 * scale);

        // Hide the hook and rope baked into the reference background.
        const cover = this.add.graphics().setDepth(2);
        cover.lineStyle(Math.max(4, 2 * scale), 0x504f50, 1);
        cover.lineBetween(start.x, start.y, target.x - (2 * scale), target.y);
        cover.fillStyle(0x504f50, 1);
        cover.fillCircle(30 * scale, 68 * scale, 9 * scale);

        const rope = this.add.graphics().setDepth(3);
        const hookShape = this.add.graphics();
        const hookSize = 3 * scale;

        hookShape.lineStyle(Math.max(2, scale), 0xd9dde0, 1);
        hookShape.beginPath();
        hookShape.arc(
            0,
            0,
            hookSize,
            -Math.PI / 3,
            Math.PI / 3,
            true
        );
        hookShape.strokePath();
        hookShape.lineBetween(-hookSize * 1.6, 0, -hookSize, 0);

        const hook = this.add
            .container(start.x, start.y, [hookShape])
            .setDepth(4)
            .setRotation(Phaser.Math.Angle.BetweenPoints(start, target));

        let flightProgress = 0;

        const drawRope = () => {
            const ropeEndX = hook.x - Math.cos(hook.rotation) * hookSize * 1.6;
            const ropeEndY = hook.y - Math.sin(hook.rotation) * hookSize * 1.6;
            const dx = ropeEndX - start.x;
            const dy = ropeEndY - start.y;
            const length = Math.hypot(dx, dy);
            const normalX = length > 0 ? -dy / length : 0;
            const normalY = length > 0 ? dx / length : 0;
            const slack = Phaser.Math.Clamp((0.75 - flightProgress) / 0.75, 0, 1);
            const amplitude = 7 * scale * slack;
            const segments = 20;

            rope.clear();
            rope.lineStyle(Math.max(2, scale), 0xd9dde0, 1);
            rope.beginPath();
            rope.moveTo(start.x, start.y);

            for (let i = 1; i <= segments; i += 1) {
                const t = i / segments;
                const wave = Math.sin(t * Math.PI * 5) * Math.sin(t * Math.PI);
                rope.lineTo(
                    start.x + dx * t + normalX * wave * amplitude,
                    start.y + dy * t + normalY * wave * amplitude
                );
            }

            rope.strokePath();
        };

        drawRope();

        this.tweens.add({
            targets: hook,
            x: target.x,
            y: target.y,
            duration: 850,
            ease: "Quad.easeOut",
            onUpdate: (tween) => {
                flightProgress = tween.progress;
                drawRope();
            },
            onComplete: () => {
                flightProgress = 1;
                drawRope();
                this.tweens.add({
                    targets: hook,
                    angle: hook.angle - 8,
                    duration: 90,
                    yoyo: true,
                    repeat: 1,
                    onUpdate: drawRope,
                    onComplete: () => {
                        this.movePlayerDownRope(start, target, scale);
                    }
                });
            }
        });
    }

    movePlayerDownRope(start, target, scale) {
        const ropeEntry = new Phaser.Math.Vector2(
            Phaser.Math.Linear(start.x, target.x, 0.12),
            Phaser.Math.Linear(start.y, target.y, 0.12)
        );
        const ropeExit = new Phaser.Math.Vector2(
            Phaser.Math.Linear(start.x, target.x, 0.95),
            Phaser.Math.Linear(start.y, target.y, 0.95)
        );
        // Standing/walking frames end at row 28 in the 30px sprite.
        // Align the visible feet, excluding the two transparent bottom rows.
        const playerFeetOffset = (28 - 15) * scale;
        const walkingSurfaceOffset = 2 * scale;
        const roofLandingY = this.floorYPositions[0]
            + walkingSurfaceOffset - playerFeetOffset;
        const elevatorEntranceX = 129 * scale;

        this.player = this.physics.add
            .sprite(ropeEntry.x, ropeEntry.y, "player")
            .setScale(scale)
            .setDepth(5)
            .setCollideWorldBounds(true)
            .play("player-on-rope");
        this.player.body.enable = false;
        this.cameras.main.startFollow(this.player, true, 0.12, 0.12);

        this.tweens.add({
            targets: this.player,
            x: ropeExit.x,
            y: ropeExit.y,
            duration: 1600,
            ease: "Linear",
            onComplete: () => {
                this.player.play("player-fall");

                this.tweens.add({
                    targets: this.player,
                    y: roofLandingY,
                    duration: 350,
                    ease: "Quad.easeIn",
                    onComplete: () => {
                        this.player.setFlipX(true);
                        this.playerFacingDirection = 1;
                        this.player.play("player-walk");

                        this.tweens.add({
                            targets: this.player,
                            x: elevatorEntranceX,
                            duration: 450,
                            ease: "Linear",
                            onComplete: () => {
                                this.player.body.enable = true;
                                this.player.body.reset(
                                    this.player.x,
                                    this.player.y
                                );
                                this.player.play("player-idle");
                                this.activeElevator = this.getClosestElevator(
                                    this.player
                                );
                                const playerFloorY = this.player.y
                                    + playerFeetOffset - walkingSurfaceOffset;
                                const closestFloorY = this.getClosestFloorY(
                                    playerFloorY
                                );
                                this.player.body.reset(
                                    this.player.x,
                                    closestFloorY + walkingSurfaceOffset
                                        - playerFeetOffset
                                );
                                const alignedElevatorY = closestFloorY
                                    + this.elevatorSnapOffset
                                    - this.activeElevator.displayHeight / 2;
                                this.activeElevator.body.reset(
                                    this.activeElevator.x,
                                    alignedElevatorY
                                );
                                this.elevatorDirection = 0;
                                this.playerFloorY = closestFloorY;
                                this.playerReady = true;
                                this.enemySystem.nextSpawnAt = this.time.now + 1200;
                            }
                        });
                    }
                });
            }
        });
    }

    fireGun() {
        if (
            !this.player
            || !this.playerReady
            || this.playerDead
            || this.building?.room
            || this.isGunFiring
            || this.time.now < this.nextPlayerShotAt
        ) {
            return;
        }

        const direction = this.playerFacingDirection ?? 1;
        const scale = Math.abs(this.player.scaleX);

        if (!this.playerGun) {
            this.playerGun = this.add
                .sprite(0, 0, "player_gun", 0)
                .setDepth(6)
                .setVisible(false);
        }

        this.playerGun
            .setVisible(true)
            .setScale(scale)
            .setFlipX(direction > 0)
            .play("fire-gun");
        this.isGunFiring = true;
        this.nextPlayerShotAt = this.time.now + 300;
        this.positionPlayerGun();

        this.playerGun.once("animationcomplete-fire-gun", () => {
            this.isGunFiring = false;
            this.playerGun.anims.stop();
            this.playerGun.setFrame(0);
        });

        this.spawnBullet(
            this.player.x + direction * 10 * scale,
            this.player.y + (this.playerCrouching ? 3 : -5) * scale,
            direction, "player", 800
        );
    }

    getBulletWallImpactX(bullet, previousX, direction) {
        if (bullet.getData("impacted") || !this.mapScale) {
            return null;
        }

        const halfWidth = this.mapScale;
        const previousTipX = previousX + direction * halfWidth;
        const currentTipX = bullet.x + direction * halfWidth;
        const step = Math.max(1, this.mapScale / 2) * direction;

        for (
            let x = previousTipX;
            direction > 0 ? x <= currentTipX : x >= currentTipX;
            x += step
        ) {
            if (this.shotBlockedAt(x, bullet.y)) {
                return x - direction * halfWidth;
            }
        }

        return null;
    }

    hidePlayerGun() {
        if (!this.playerGun) {
            return;
        }

        this.isGunFiring = false;
        this.playerGun.off("animationcomplete-fire-gun");
        this.playerGun.anims.stop();
        this.playerGun.setVisible(false);
    }

    positionPlayerGun() {
        if (!this.playerGun?.visible || !this.player) {
            return;
        }

        const direction = this.playerFacingDirection ?? 1;
        const scale = Math.abs(this.player.scaleX);

        this.playerGun.setPosition(
            this.player.x + direction * 10 * scale,
            this.player.y + (this.playerCrouching ? 3 : -5) * scale
        );
    }

    getClosestElevator(gameObject) {
        const floor = this.getClosestFloorY(gameObject.y + 12 * this.mapScale);
        const servesFloor = this.elevators.filter(elevator => {
            const shaft = elevator.getData("shaft");
            return !shaft || (floor >= shaft.min * this.mapScale - 3 * this.mapScale
                && floor <= shaft.max * this.mapScale + 3 * this.mapScale);
        });
        const towardPlayer = servesFloor.filter(elevator => {
            const shaft = elevator.getData("shaft");
            if (!shaft || this.playerFloorY === undefined) return true;
            return this.playerFloorY > floor + 5 * this.mapScale ? shaft.max * this.mapScale > floor + 3 * this.mapScale
                : this.playerFloorY < floor - 5 * this.mapScale ? shaft.min * this.mapScale < floor - 3 * this.mapScale : true;
        });
        const choices = towardPlayer.length ? towardPlayer : servesFloor.length ? servesFloor : this.elevators;
        return choices.reduce((closest, elevator) => {
            if (!closest) {
                return elevator;
            }

            const closestDistance = Phaser.Math.Distance.Between(
                gameObject.x,
                gameObject.y,
                closest.x,
                closest.y
            );
            const elevatorDistance = Phaser.Math.Distance.Between(
                gameObject.x,
                gameObject.y,
                elevator.x,
                elevator.y
            );

            return elevatorDistance < closestDistance ? elevator : closest;
        }, null);
    }

    getClosestFloorY(y) {
        return this.floorYPositions.reduce((closest, floorY) =>
            Math.abs(floorY - y) < Math.abs(closest - y) ? floorY : closest
        );
    }

    getElevatorSafeMovement(elevator, requestedMovement) {
        if (!requestedMovement || !this.mapScale) {
            return requestedMovement;
        }

        const direction = Math.sign(requestedMovement);
        let distance = Math.abs(requestedMovement);
        // Two lifts sharing a shaft must never overlap or pass through each other.
        for (const other of this.elevators ?? []) {
            if (other === elevator || Math.abs(other.x - elevator.x) > this.mapScale) continue;
            const separation = direction * (other.y - elevator.y);
            if (separation > 0) distance = Math.min(distance,
                Math.max(0, separation - (other.displayHeight + elevator.displayHeight) / 2));
        }
        if (distance === 0) return 0;
        const sampleStep = Math.min(distance, Math.max(1, this.mapScale / 2));
        // Allow the decorative front lip below the rear floor edge to
        // overlap the shaft floor instead of stopping the cabin too high.
        const leadingEdgeY = direction > 0
            ? elevator.y + elevator.displayHeight / 2 - this.elevatorSnapOffset
            : elevator.y - elevator.displayHeight / 2;
        const textureX = Math.floor(elevator.x / this.mapScale);
        if (direction > 0 && this.isSolidPixel(
            textureX,
            Math.floor(leadingEdgeY / this.mapScale + 1e-7)
        )) {
            return 0;
        }
        let lastSafeDistance = 0;

        for (
            let traveled = sampleStep;
            traveled <= distance + sampleStep / 2;
            traveled += sampleStep
        ) {
            const checkedDistance = Math.min(traveled, distance);
            const textureY = Math.floor(
                (leadingEdgeY + direction * checkedDistance) / this.mapScale
            );
            if (this.isSolidPixel(textureX, textureY)) {
                if (direction > 0) {
                    const floorSurfaceY = textureY * this.mapScale;
                    return Phaser.Math.Clamp(
                        floorSurfaceY - leadingEdgeY,
                        0,
                        distance
                    );
                }
                return direction * lastSafeDistance;
            }

            lastSafeDistance = checkedDistance;
        }

        return direction * distance;
    }

}
