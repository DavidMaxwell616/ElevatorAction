import { EnemySystem } from "./EnemySystem.js";
import { GAME_FONT } from "./Typography.js";
import { rectanglesOverlap, shotContact } from "./EnemyRules.js";
import { buildCollisionMap } from "./CollisionMap.js";
import { findEscalatorTrip } from "./Escalators.js";
import { BuildingSystem } from "./BuildingSystem.js";
import { isDropKick } from "./StageLayout.js";

export class GameplayScene extends Phaser.Scene {
    init(data = {}) {
        this.stage = Math.max(1, Number(data.stage) || 1);
        this.lives = data.lives ?? 3;
        this.score = data.score ?? 0;
        this.layoutSeed = data.layoutSeed ?? Math.floor(Math.random() * 0x100000000);
        this.collectedFiles = new Set(data.collectedFiles ?? []);
        this.playerCarryingFileUntil = 0;
    }

    initializeCombat() {
        const source = this.textures.get("level-floors").getSourceImage();
        const canvas = document.createElement("canvas");
        canvas.width = source.width;
        canvas.height = source.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(source, 0, 0);
        this.collisionMap = buildCollisionMap(context.getImageData(0, 0, canvas.width, canvas.height));
        this.playerReady = false;
        this.playerDead = false;
        this.playerCrouching = false;
        this.playerAirborne = false;
        this.playerVelocityY = 0;
        this.playerEscalator = null;
        this.playerRoofElevator = null;
        this.fallStartFeet = null;
        this.playerGun = null;
        this.isGunFiring = false;
        this.activeElevator = null;
        this.elevatorDirection = 0;
        this.nextPlayerShotAt = 0;
        this.fallingLamps = [];
        this.enemySystem = new EnemySystem(this, this.stage);
        this.enemies = this.enemySystem.agents;
        this.jumpKey = this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.X);
        this.input.keyboard.addCapture([Phaser.Input.Keyboard.KeyCodes.X]);
        this.hitBounds = new Map();
        this.hud = this.add.text(8, 8, "", {
            fontFamily: GAME_FONT, fontSize: "8px", color: "#ffffff"
        }).setPadding(5).setScrollFactor(0).setDepth(30);
        this.building = new BuildingSystem(this);
        this.updateHud();
    }

    updateHud() {
        this.hud?.setText(`SCORE ${String(this.score).padStart(6, "0")}  LIVES ${this.lives}  FILES ${this.building?.remainingFiles ?? 0}  STAGE ${this.stage}`);
    }

    elevatorFloorY(elevator) {
        return elevator.y + elevator.displayHeight / 2 - this.elevatorSnapOffset;
    }

    elevatorAt(x, floorY) {
        const scale = this.mapScale;
        return this.elevators.find(elevator => Math.abs(x - elevator.x) <= 10 * scale
            && Math.abs(this.elevatorFloorY(elevator) - floorY) <= 3 * scale) ?? null;
    }

    hasFloorAt(x, floorY) {
        // Use the solid front face, below decorative pixels on the top surface.
        return this.isSolidPixel(Math.floor(x / this.mapScale),
            Math.floor(floorY / this.mapScale + 4));
    }

    isSolidPixel(x, y) {
        const { width, height, pixels } = this.collisionMap;
        return x >= 0 && x < width && y >= 0 && y < height
            && pixels[y * width + x] === 1;
    }

    hasClearShot(fromX, toX, y) {
        const distance = Math.abs(toX - fromX);
        const direction = Math.sign(toX - fromX);
        for (let step = 0; step <= distance; step += this.mapScale / 2) {
            if (this.shotBlockedAt(fromX + direction * step, y)) return false;
        }
        return true;
    }

    shotBlockedAt(x, y) {
        let textureY = Math.floor(y / this.mapScale);
        const floor = 149 + Math.round((textureY - 149) / 48) * 48;
        // The floor bevel is drawn behind actors' feet. Low shots travel
        // along that walking plane, not into the decorative floor surface.
        // Sample just above the bevel so vertical walls still block them.
        if (textureY >= floor - 1 && textureY <= floor + 2) textureY = floor - 2;
        return this.isSolidPixel(Math.floor(x / this.mapScale), textureY);
    }

    actorBounds(sprite) {
        const key = `${sprite.texture.key}:${sprite.frame.name}`;
        let bounds = this.hitBounds.get(key);
        if (!bounds) {
            let left = 30, top = 30, right = 0, bottom = 0;
            for (let y = 0; y < 30; y++) {
                for (let x = 0; x < 30; x++) {
                    if (this.textures.getPixelAlpha(x, y, sprite.texture.key, sprite.frame.name) > 128) {
                        left = Math.min(left, x); top = Math.min(top, y);
                        right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
                    }
                }
            }
            bounds = { left, top, right, bottom };
            this.hitBounds.set(key, bounds);
        }
        const scale = this.mapScale;
        const left = sprite.flipX ? 30 - bounds.right : bounds.left;
        const right = sprite.flipX ? 30 - bounds.left : bounds.right;
        return {
            left: sprite.x + (left - 15) * scale,
            right: sprite.x + (right - 15) * scale,
            top: sprite.y + (bounds.top - 15) * scale,
            bottom: sprite.y + (bounds.bottom - 15) * scale
        };
    }

    spawnBullet(x, y, direction, owner, speed, shooter = null) {
        const bullet = this.bullets.create(x, y, "bullet", 0)
            .setScale(this.mapScale).setFlipX(direction < 0).setDepth(7);
        bullet.body.setAllowGravity(false);
        bullet.setData({ direction, previousX: x, owner, shooter });
        bullet.setVelocityX(direction * speed);
        return bullet;
    }

    updateBullets() {
        if (!this.bullets || this.playerDead) return;
        for (const bullet of [...this.bullets.getChildren()]) {
            if (!bullet.active || bullet.getData("impacted")) continue;
            const direction = bullet.getData("direction");
            const fromX = bullet.getData("previousX");
            const wallX = this.getBulletWallImpactX(bullet, fromX, direction);
            const endX = wallX ?? bullet.x;
            const enemyShot = bullet.getData("owner") === "enemy";
            const targets = this.enemies.filter(agent => agent.state !== "emerge"
                && agent.state !== "dead" && agent !== bullet.getData("shooter"));
            if (enemyShot && this.playerReady && !this.building?.room) {
                targets.push({ sprite: this.player, player: true });
            }
            let nearest = null;
            let nearestDistance = Infinity;
            for (const target of targets) {
                const contact = shotContact(fromX, endX, bullet.y,
                    this.actorBounds(target.sprite), this.mapScale);
                if (contact !== null && Math.abs(contact - fromX) < nearestDistance) {
                    nearest = target;
                    nearestDistance = Math.abs(contact - fromX);
                }
            }
            for (const lamp of this.lights) {
                if (!lamp.visible || lamp.getData("dropped")) continue;
                const bounds = {
                    left: lamp.x - 5 * this.mapScale, right: lamp.x + 5 * this.mapScale,
                    top: lamp.y - 5 * this.mapScale, bottom: lamp.y + 5 * this.mapScale
                };
                const contact = shotContact(fromX, endX, bullet.y, bounds, this.mapScale);
                if (contact !== null && Math.abs(contact - fromX) < nearestDistance) {
                    nearest = { lamp };
                    nearestDistance = Math.abs(contact - fromX);
                }
            }
            if (nearest) {
                bullet.destroy();
                if (nearest.player) this.killPlayer();
                else if (nearest.lamp) this.dropLamp(nearest.lamp);
                else this.enemySystem.remove(nearest, enemyShot ? "friendly-fire" : "bullet");
                if (this.playerDead) break;
            } else if (wallX !== null) {
                bullet.setX(wallX).setVelocity(0, 0).setFrame(1);
                bullet.body.enable = false;
                bullet.setData("impacted", true);
                this.time.delayedCall(100, () => { if (bullet.active) bullet.destroy(); });
            } else {
                bullet.setData("previousX", bullet.x);
                if (bullet.x < 0 || bullet.x > this.scale.width) bullet.destroy();
            }
        }
    }

    dropLamp(lamp) {
        if (lamp.getData("dropped")) return;
        this.building?.darkenLamp(lamp);
        lamp.setData("dropped", true).setFrame(1).setDepth(6);
        this.fallingLamps.push({ sprite: lamp, velocityY: 0 });
    }

    updateLamps(seconds) {
        for (const falling of [...this.fallingLamps]) {
            const lamp = falling.sprite;
            const oldY = lamp.y;
            falling.velocityY += 260 * this.mapScale * seconds;
            const nextY = lamp.y + falling.velocityY * seconds;
            let floorY = null;
            for (let y = oldY + 3 * this.mapScale; y <= nextY + 3 * this.mapScale; y += this.mapScale / 2) {
                if (this.isSolidPixel(Math.floor(lamp.x / this.mapScale), Math.floor(y / this.mapScale))) {
                    floorY = y - 3 * this.mapScale;
                    break;
                }
            }
            lamp.y = floorY ?? nextY;
            const swept = {
                left: lamp.x - 5 * this.mapScale, right: lamp.x + 5 * this.mapScale,
                top: oldY - 3 * this.mapScale, bottom: lamp.y + 3 * this.mapScale
            };
            for (const agent of [...this.enemies]) {
                if (agent.state !== "emerge" && rectanglesOverlap(swept, this.actorBounds(agent.sprite))) {
                    this.enemySystem.remove(agent, "lamp");
                }
            }
            if (this.playerReady && rectanglesOverlap(swept, this.actorBounds(this.player))) this.killPlayer();
            if (floorY !== null || lamp.y > this.worldHeight) {
                lamp.setVisible(false);
                this.fallingLamps.splice(this.fallingLamps.indexOf(falling), 1);
            }
        }
    }

    playerOccupiesElevator(elevator) {
        if (!this.playerReady || this.playerDead || this.building?.room) return false;
        const feet = this.player.y + 13 * this.mapScale;
        return Math.abs(this.player.x - elevator.x) <= 10 * this.mapScale
            && feet >= elevator.y - elevator.displayHeight / 2
            && feet <= this.elevatorFloorY(elevator) + 3 * this.mapScale;
    }

    takeElevatorControl(elevator) {
        if (elevator?.getData("controller") === "enemy") {
            elevator.setData("targetFloor", undefined);
            elevator.setData("controller", undefined);
        }
    }

    requestElevator(elevator, direction, controller = "enemy") {
        if (controller !== "player" && this.playerOccupiesElevator(elevator)) return;
        if (controller === "player") this.takeElevatorControl(elevator);
        if (!direction || elevator.getData("targetFloor") !== undefined) return;
        const floorY = this.elevatorFloorY(elevator);
        const epsilon = 0.5 * this.mapScale;
        const nextFloor = direction > 0
            ? this.floorYPositions.find(y => y > floorY + epsilon)
            : [...this.floorYPositions].reverse().find(y => y < floorY - epsilon);
        if (nextFloor !== undefined) {
            const shaft = elevator.getData("shaft");
            if (shaft && (nextFloor < shaft.min * this.mapScale - 0.01
                || nextFloor > shaft.max * this.mapScale + 0.01)) return;
            if (controller === "player" && nextFloor > 1590 * this.mapScale && !this.building?.canExit()) return;
            elevator.setData("targetFloor", nextFloor);
            elevator.setData("controller", controller);
            for (const other of this.elevators ?? []) {
                if (other === elevator || Math.abs(other.x - elevator.x) > this.mapScale) continue;
                const ahead = direction * (other.y - elevator.y);
                if (ahead > 0 && ahead < (elevator.displayHeight + 48 * this.mapScale)) {
                    this.requestElevator(other, direction, "enemy");
                }
            }
        }
    }

    updateElevators(seconds) {
        for (const elevator of this.elevators) {
            if (this.playerOccupiesElevator(elevator)) this.takeElevatorControl(elevator);
            const target = elevator.getData("targetFloor");
            if (target === undefined) continue;
            const distance = target - this.elevatorFloorY(elevator);
            const slow = (elevator.getData("crushSlowUntil") ?? 0) > (this.time?.now ?? 0);
            const planned = Math.sign(distance) * Math.min(Math.abs(distance), this.elevatorSpeed * (slow ? 0.3 : 1) * seconds);
            const movement = this.getElevatorSafeMovement(elevator, planned);
            const oldBottom = elevator.y + elevator.displayHeight / 2;
            const playerRiding = !this.playerAirborne && !this.building?.room
                && (this.elevatorAt(this.player.x, this.playerFloorY) === elevator || this.playerRoofElevator === elevator);
            elevator.body.reset(elevator.x, elevator.y + movement);
            this.enemySystem.moveRiders(elevator, movement);
            if (playerRiding) {
                this.player.body.reset(this.player.x, this.player.y + movement);
                this.playerFloorY += movement;
            }
            if (movement > 0) {
                const crushZone = {
                    left: elevator.x - 10 * this.mapScale, right: elevator.x + 10 * this.mapScale,
                    top: oldBottom, bottom: oldBottom + movement
                };
                for (const agent of [...this.enemies]) {
                    if (agent.rider !== elevator && agent.state !== "emerge"
                        && rectanglesOverlap(crushZone, this.actorBounds(agent.sprite))) {
                        this.enemySystem.remove(agent, "crush");
                        elevator.setData("crushSlowUntil", (this.time?.now ?? 0) + 350);
                    }
                }
                if (!playerRiding && rectanglesOverlap(crushZone, this.actorBounds(this.player))) this.killPlayer();
            }
            if (Math.abs(movement - planned) > 0.01 || Math.abs(distance - movement) < 0.01) {
                elevator.setData("targetFloor", undefined);
                elevator.setData("controller", undefined);
            }
        }
    }

    killPlayer() {
        if (this.playerDead || !this.playerReady || this.building?.room) return;
        this.playerDead = true;
        this.playerEscalator = null;
        this.lives -= 1;
        this.updateHud();
        this.player.setVelocity(0, 0).play("player-die");
        this.hidePlayerGun();
        for (const bullet of this.bullets.getChildren()) bullet.setVelocity(0, 0);
        const message = this.lives > 0
            ? `LIFE LOST\n${this.lives} ${this.lives === 1 ? "LIFE" : "LIVES"} REMAINING`
            : `GAME OVER\nSCORE ${this.score}\nPress R to retry`;
        this.add.text(this.scale.width / 2, this.scale.height / 2, message, {
            fontFamily: GAME_FONT, fontSize: "16px", color: "#ffffff",
            align: "center"
        }).setPadding(16).setOrigin(0.5).setScrollFactor(0).setDepth(40);
        if (this.lives > 0) {
            this.player.once("animationcomplete-player-die", () => this.scene.restart({
                stage: this.stage, lives: this.lives, score: this.score,
                layoutSeed: this.layoutSeed, collectedFiles: [...this.collectedFiles]
            }));
        } else {
            this.input.keyboard.once("keydown-R", () => this.scene.restart({ stage: this.stage }));
        }
    }

    startPlayerEscalator(direction) {
        if (this.playerAirborne || this.playerEscalator) return false;
        const trip = findEscalatorTrip(this.player.x / this.mapScale,
            this.playerFloorY / this.mapScale, direction);
        if (!trip) return false;
        this.playerEscalator = {
            ...trip, progress: 0,
            duration: Math.hypot(trip.to.x - trip.from.x, trip.to.floorY - trip.from.floorY) / 45
        };
        this.playerCrouching = false;
        this.playerVelocityY = 0;
        this.activeElevator = null;
        this.elevatorDirection = 0;
        this.hidePlayerGun();
        this.playerFacingDirection = Math.sign(trip.to.x - trip.from.x);
        this.player.setVelocity(0, 0).setFlipX(this.playerFacingDirection > 0)
            .play(direction > 0 ? "player-down-escalator" : "player-up-escalator");
        this.updatePlayerEscalator(0);
        return true;
    }

    updatePlayerEscalator(seconds) {
        const trip = this.playerEscalator;
        trip.progress = Math.min(1, trip.progress + seconds / trip.duration);
        const x = trip.from.x + (trip.to.x - trip.from.x) * trip.progress;
        const floorY = trip.from.floorY + (trip.to.floorY - trip.from.floorY) * trip.progress;
        this.playerFloorY = floorY * this.mapScale;
        // Frames 5 and 6 are shorter than the standing sprite; anchor their
        // visible feet to the slope instead of letting them float above it.
        const feetOffset = trip.direction > 0 ? 7 : 8;
        const onLeftEscalator = Math.max(trip.from.x, trip.to.x) < 129;
        const xOffset = onLeftEscalator ? 10 : 0;
        this.player.body.reset(x * this.mapScale + xOffset, this.playerFloorY + (2 - feetOffset) * this.mapScale);
        if (trip.progress === 1) {
            this.playerEscalator = null;
            this.player.body.reset(trip.to.x * this.mapScale, this.playerFloorY - 11 * this.mapScale);
            this.player.play(this.playerGroundAnimation(false));
        }
    }

    roofAt(x, feet) {
        return this.elevators.find(elevator => Math.abs(x - elevator.x) <= 11 * this.mapScale
            && Math.abs(feet - (elevator.y - elevator.displayHeight / 2)) <= 2 * this.mapScale) ?? null;
    }

    playerGroundAnimation(moving) {
        const prefix = this.time.now < (this.playerCarryingFileUntil ?? 0)
            ? "player-with-file" : "player";
        return `${prefix}-${this.playerCrouching ? "crouch" : moving ? "walk" : "idle"}`;
    }

    updatePlayer(seconds) {
        this.previousPlayerBounds = this.actorBounds(this.player);
        if (this.building?.room) {
            const up = Phaser.Input.Keyboard.JustDown(this.cursors.up);
            const down = Phaser.Input.Keyboard.JustDown(this.cursors.down);
            this.building.updateRoom(this.time.now, up || down);
            Phaser.Input.Keyboard.JustDown(this.fireKey);
            Phaser.Input.Keyboard.JustDown(this.jumpKey);
            return;
        }
        if (this.playerEscalator) {
            // Discard movement presses during the ride; firing still works.
            for (const key of [this.cursors.up, this.cursors.down, this.jumpKey]) Phaser.Input.Keyboard.JustDown(key);
            this.updatePlayerEscalator(seconds);
            this.updatePlayerCombat();
            return;
        }
        const scale = this.mapScale;
        const previousX = this.player.x;
        const cab = this.playerAirborne ? null : this.elevatorAt(this.player.x, this.playerFloorY);
        this.activeElevator = cab;
        if (cab) this.takeElevatorControl(cab);
        this.elevatorDirection = cab?.getData("targetFloor") === undefined ? 0
            : Math.sign(cab.getData("targetFloor") - this.elevatorFloorY(cab));
        const up = Phaser.Input.Keyboard.JustDown(this.cursors.up);
        const down = Phaser.Input.Keyboard.JustDown(this.cursors.down);
        if (!cab && up && this.building?.tryEnterDoor()) return;
        if (!cab && (up || down) && this.startPlayerEscalator(down ? 1 : -1)) {
            this.updatePlayerCombat();
            return;
        }
        if (cab && (up || down)) this.requestElevator(cab, up ? -1 : 1, "player");
        this.playerCrouching = !cab && !this.playerAirborne && this.cursors.down.isDown;
        if (Phaser.Input.Keyboard.JustDown(this.jumpKey) && !this.playerAirborne) {
            this.fallStartFeet = this.player.y + 13 * scale;
            this.playerAirborne = true;
            this.playerRoofElevator = null;
            this.elevatorDirection = 0;
            this.activeElevator = null;
            this.playerCrouching = false;
            this.playerVelocityY = -170 * scale;
            this.player.play("player-jump");
            this.hidePlayerGun();
        }
        const direction = Number(this.cursors.right.isDown) - Number(this.cursors.left.isDown);
        this.player.setVelocity(0, 0);
        if (direction && !this.playerCrouching && !this.elevatorDirection) {
            this.playerFacingDirection = direction;
            this.player.setFlipX(direction > 0);
            this.hidePlayerGun();
            const movement = direction * this.playerMoveSpeed * seconds;
            const nextX = Phaser.Math.Clamp(this.player.x + movement, 6 * scale, this.scale.width - 6 * scale);
            const bounds = this.actorBounds(this.player);
            if (this.hasClearShot(this.player.x, nextX + direction * 5 * scale, this.player.y)
                && !this.building?.blocksMovement(this.player.x, nextX, bounds.top, bounds.bottom)) this.player.x = nextX;
        }
        this.playerRoofElevator = this.playerAirborne ? null : this.roofAt(this.player.x, this.player.y + 13 * scale);
        if (!this.playerAirborne && !this.elevatorAt(this.player.x, this.playerFloorY)
            && !this.playerRoofElevator
            && !this.hasFloorAt(this.player.x, this.playerFloorY)) {
            this.fallStartFeet = this.player.y + 13 * scale;
            this.playerAirborne = true;
            this.playerVelocityY = 0;
        }
        if (this.playerAirborne) {
            const oldFeet = this.player.y + 13 * scale;
            this.playerVelocityY += 420 * scale * seconds;
            this.player.y += this.playerVelocityY * seconds;
            const newFeet = this.player.y + 13 * scale;
            if (this.fallStartFeet !== null && newFeet - this.fallStartFeet >= 48 * scale) {
                this.killPlayer();
                return;
            }
            if (this.playerVelocityY >= 0) {
                const surfaces = this.floorYPositions.map(floorY => ({ floorY, roof: null }));
                for (const elevator of this.elevators) {
                    if (Math.abs(this.player.x - elevator.x) <= 11 * scale) {
                        surfaces.push({ floorY: this.elevatorFloorY(elevator), roof: null, cab: elevator });
                        surfaces.push({ floorY: elevator.y - elevator.displayHeight / 2 - 2 * scale, roof: elevator });
                    }
                }
                surfaces.sort((a, b) => a.floorY - b.floorY);
                const landed = surfaces.find(surface => oldFeet <= surface.floorY + 2 * scale
                    && newFeet >= surface.floorY + 2 * scale
                    && (surface.roof || surface.cab || this.hasFloorAt(this.player.x, surface.floorY)));
                if (landed !== undefined) {
                    this.playerFloorY = landed.floorY;
                    this.player.y = landed.floorY - 11 * scale;
                    this.playerAirborne = false;
                    this.playerRoofElevator = landed.roof;
                    this.fallStartFeet = null;
                    this.playerVelocityY = 0;
                }
            }
            if (this.player.y > this.worldHeight - 16 * scale) this.killPlayer();
        } else {
            const movedHorizontally = Math.abs(this.player.x - previousX) > 0.001;
            this.player.play(this.playerGroundAnimation(movedHorizontally), true);
        }
        this.player.body.reset(this.player.x, this.player.y);
        this.updatePlayerCombat();
    }

    updatePlayerCombat() {
        if (Phaser.Input.Keyboard.JustDown(this.fireKey)) this.fireGun();
        for (const agent of [...this.enemies]) {
            if (agent.state === "emerge" || agent.state === "fall") continue;
            const player = this.actorBounds(this.player);
            const enemy = this.actorBounds(agent.sprite);
            if (this.playerAirborne && this.previousPlayerBounds
                && isDropKick(this.previousPlayerBounds, player, enemy, this.playerVelocityY > 0)) {
                this.enemySystem.remove(agent, "kick");
            } else if (rectanglesOverlap(player, enemy)) this.killPlayer();
        }
        this.positionPlayerGun();
    }

    update(time, delta) {
        if (!this.playerReady || this.playerDead) return;
        const seconds = Math.min(delta, 50) / 1000;
        this.updatePlayer(seconds);
        if (this.playerDead) return;
        this.enemySystem.update(time, seconds * 1000);
        this.updateElevators(seconds);
        this.updateBullets();
        if (!this.playerDead) this.updateLamps(seconds);
        this.positionPlayerGun();
        this.building?.update(time);
    }
}
