import { canSpawn, difficultyForStage, KILL_SCORES } from "./EnemyRules.js";

export class EnemySystem {
    constructor(scene, stage) {
        this.scene = scene;
        this.agents = [];
        this.tuning = difficultyForStage(stage);
        this.nextSpawnAt = 0;
        this.nextDoorAt = new Map();
        this.elevatorClaims = new Map();
    }

    update(now, delta) {
        const scene = this.scene;
        if (!scene.playerReady || scene.playerDead) return;
        if (canSpawn(this.agents.length, true, now, this.nextSpawnAt)) {
            this.spawn(now);
        }
        this.dispatchElevators();
        for (const agent of [...this.agents]) {
            this.updateAgent(agent, now, delta / 1000);
            if (agent.state !== "dead") this.updateGun(agent, now);
        }
    }

    dispatchElevators() {
        const scene = this.scene;
        for (const agent of this.agents) agent.assignedElevator = null;
        for (const elevator of scene.elevators) {
            if (scene.playerOccupiesElevator(elevator)) {
                this.elevatorClaims.delete(elevator);
                continue;
            }
            const needsElevator = agent => !["emerge", "fall", "dead"].includes(agent.state)
                && !agent.assignedElevator
                && (!agent.rider || agent.rider === elevator)
                && (Math.abs(scene.playerFloorY - agent.floorY) > 5 * scene.mapScale
                    || agent.state === "wait");
            let caller = this.elevatorClaims.get(elevator);
            if (!this.agents.includes(caller) || !needsElevator(caller)) {
                const floorY = scene.elevatorFloorY(elevator);
                const candidates = this.agents.filter(agent => needsElevator(agent)
                    && (agent.rider === elevator || scene.getClosestElevator(agent.sprite) === elevator));
                caller = candidates.reduce((closest, agent) => {
                    const distance = candidate => Math.hypot(candidate.sprite.x - elevator.x,
                        candidate.floorY - floorY);
                    return !closest || distance(agent) < distance(closest) ? agent : closest;
                }, null);
            }
            if (!caller) {
                this.elevatorClaims.delete(elevator);
                continue;
            }
            // Keep the closest caller's reservation until pickup and delivery,
            // so other agents cannot reverse the cab between stops.
            this.elevatorClaims.set(elevator, caller);
            caller.assignedElevator = elevator;
            const destination = caller.rider === elevator ? scene.playerFloorY : caller.floorY;
            const distance = destination - scene.elevatorFloorY(elevator);
            if (Math.abs(distance) > 3 * scene.mapScale) {
                scene.requestElevator(elevator, Math.sign(distance));
            }
        }
    }

    spawn(now) {
        const scene = this.scene;
        if (!canSpawn(this.agents.length, scene.playerReady && !scene.playerDead, now, this.nextSpawnAt)) return;
        const scale = scene.mapScale;
        const playerFloor = scene.getClosestFloorY(scene.playerFloorY);
        const doors = scene.doors.filter(door => {
            const floor = scene.getClosestFloorY(door.y + 17 * scale);
            return door.frame.name === 0 && !door.anims?.isPlaying
                && Math.abs(floor - playerFloor) <= 49 * scale
                && now >= (this.nextDoorAt.get(door) ?? 0)
                && Math.hypot(door.x - scene.player.x, floor - scene.playerFloorY) > 30 * scale
                && !this.agents.some(agent => Math.abs(agent.sprite.x - door.x) < 16 * scale
                    && Math.abs(agent.floorY - floor) < 4 * scale);
        });
        this.nextSpawnAt = now + (doors.length ? this.tuning.spawnDelay : 300);
        if (!doors.length) return;
        const door = Phaser.Utils.Array.GetRandom(doors);
        const floorY = scene.getClosestFloorY(door.y + 17 * scale);
        const sprite = scene.add.sprite(door.x, floorY - 12 * scale, "enemy", 5)
            .setScale(scale).setDepth(5);
        const agent = {
            sprite, floorY, state: "emerge", until: now + 600,
            posture: "stand", direction: door.getData("mapLocation").direction,
            rider: null, velocityY: 0
        };
        this.agents.push(agent);
        this.nextDoorAt.set(door, now + 4500);
        door.play("door-blue-open");
        scene.time.delayedCall(600, () => { if (door.active) door.play("door-blue-close"); });
        scene.updateHud();
    }

    setPosture(agent, posture, now) {
        const scale = this.scene.mapScale;
        const feet = agent.floorY + 2 * scale;
        if (agent.rider) posture = "stand";
        if (posture === "prone") posture = "crouch";
        agent.posture = posture;
        const frame = posture === "prone" ? 12 : posture === "crouch" ? 2
            : agent.state === "patrol" ? Math.floor(now / 160) % 2 : 0;
        agent.sprite.setFrame(frame).setFlipX(agent.direction > 0);
        const bottom = posture === "prone" ? 18 : 29;
        agent.sprite.y = feet - (bottom - 15) * scale;
        this.updateGun(agent, now);
    }

    updateGun(agent, now) {
        const visible = agent.state === "aim" || agent.state === "cooldown";
        if (!visible) {
            agent.gun?.setVisible(false);
            return;
        }
        if (!agent.gun) {
            // Frames 13/14 contain only the weapon, layered over the body.
            agent.gun = this.scene.add.sprite(0, 0, "enemy", 13).setDepth(6);
        }
        const scale = this.scene.mapScale;
        agent.gun.setVisible(true)
            .setScale(scale)
            .setFlipX(agent.direction > 0)
            .setFrame(now < (agent.gunFlashUntil ?? 0) ? 14 : 13)
            .setPosition(agent.sprite.x + agent.direction * scale,
                this.muzzleY(agent) + 3 * scale);
    }

    updateAgent(agent, now, seconds) {
        const scene = this.scene;
        const scale = scene.mapScale;
        const sprite = agent.sprite;
        if (agent.state === "fall") {
            agent.velocityY += 300 * scale * seconds;
            sprite.y += agent.velocityY * seconds;
            if (sprite.y > agent.floorY + 48 * scale) this.remove(agent, "fall");
            return;
        }
        if (agent.state === "emerge") {
            if (now < agent.until) return;
            agent.state = "patrol";
            // Walk out of the doorway before acquiring a firing lane.
            agent.canAimAt = now + 400;
        }
        if (agent.rider) {
            agent.floorY = scene.elevatorFloorY(agent.rider);
            const shaft = agent.rider.getData("shaft");
            const atEnd = shaft && agent.rider.getData("targetFloor") === undefined
                && ((scene.playerFloorY > agent.floorY + 5 * scale && agent.floorY >= (shaft.max - 1) * scale)
                    || (scene.playerFloorY < agent.floorY - 5 * scale && agent.floorY <= (shaft.min + 1) * scale));
            if (atEnd) {
                agent.rider = null;
                agent.assignedElevator = null;
                agent.state = "patrol";
            }
        }
        const sameFloor = Math.abs(scene.playerFloorY - agent.floorY) < 5 * scale;
        if (agent.rider) {
            const stopped = agent.rider.getData("targetFloor") === undefined;
            // Allow the one-pixel difference at a solid shaft-bottom stop,
            // but never attack while merely passing near the player's floor.
            const atPlayerStop = Math.abs(scene.playerFloorY - agent.floorY) <= 1.01 * scale;
            if (!stopped || !atPlayerStop) {
                agent.state = "ride";
                agent.gunFlashUntil = 0;
                this.setPosture(agent, "stand", now);
                return;
            }
            if (agent.state === "ride") {
                agent.state = "patrol";
                agent.canAimAt = now;
            }
        }
        const dx = scene.player.x - sprite.x;
        const visible = !scene.building?.room;
        const dark = scene.building?.isDark(sprite.x, agent.floorY)
            || scene.building?.isDark(scene.player.x, scene.playerFloorY);
        const sightRange = (dark ? 55 : 150) * scale;
        if (!visible && (agent.state === "aim" || agent.state === "cooldown")) agent.state = "patrol";
        if (agent.state === "aim") {
            this.setPosture(agent, agent.posture, now);
            if (now >= agent.until) {
                // The lane/direction is committed during the draw, so shots can be baited.
                if (visible && sameFloor && Math.abs(dx) < sightRange
                    && scene.hasClearShot(sprite.x, scene.player.x, this.muzzleY(agent))) {
                    scene.spawnBullet(sprite.x + agent.direction * 7 * scale,
                        this.muzzleY(agent), agent.direction, "enemy", this.tuning.bulletSpeed * scale, agent);
                    agent.gunFlashUntil = now + 100;
                }
                agent.state = "cooldown";
                agent.until = now + this.tuning.cooldown;
                this.updateGun(agent, now);
            }
            return;
        }
        if (agent.state === "cooldown") {
            this.setPosture(agent, agent.posture, now);
            if (now < agent.until) return;
            agent.state = "patrol";
        }
        if (visible && now >= (agent.canAimAt ?? 0)
            && sameFloor && Math.abs(dx) < sightRange && Math.abs(dx) > 9 * scale
            && scene.hasClearShot(sprite.x, scene.player.x, agent.floorY - 16 * scale)) {
            agent.direction = Math.sign(dx);
            agent.state = "aim";
            agent.until = now + this.tuning.drawDelay * (dark ? 2 : 1);
            const choices = ["stand", "crouch"];
            this.setPosture(agent, Phaser.Utils.Array.GetRandom(choices), now);
            return;
        }

        let targetX = visible ? scene.player.x : sprite.x + agent.direction * 40 * scale;
        if (!sameFloor && visible) {
            const elevator = agent.rider ?? agent.assignedElevator ?? scene.getClosestElevator(sprite);
            if (!elevator) return;
            targetX = elevator.x;
            if (!agent.rider && Math.abs(targetX - sprite.x) < 25 * scale) {
                const cabFloor = scene.elevatorFloorY(elevator);
                if (Math.abs(cabFloor - agent.floorY) > 3 * scale) {
                    agent.state = "wait";
                    this.setPosture(agent, "stand", now);
                    return;
                }
            }
        }
        const direction = Math.sign(targetX - sprite.x);
        agent.direction = direction || agent.direction;
        agent.state = "patrol";
        this.setPosture(agent, "stand", now);
        const nextX = sprite.x + direction * Math.min(Math.abs(targetX - sprite.x), this.tuning.speed * scale * seconds);
        if (!scene.hasClearShot(sprite.x, nextX + direction * 5 * scale, sprite.y)) {
            agent.state = "wait";
            if (!visible) agent.direction *= -1;
            return;
        }
        const cab = scene.elevatorAt(nextX, agent.floorY);
        if (cab) {
            sprite.x = nextX;
            agent.rider = cab;
            agent.state = "ride";
            this.setPosture(agent, "stand", now);
        } else if (scene.hasFloorAt(nextX, agent.floorY)) {
            sprite.x = nextX;
            agent.rider = null;
        } else {
            // Stop at an empty shaft and wait; an elevator leaving under an
            // agent can still drop it into the shaft (with no score).
            agent.state = "wait";
            // The narrow platforms between the lower parallel lifts are risky:
            // agents occasionally step off one rather than waiting forever.
            if (agent.floorY >= 1300 * scale && Math.random() < seconds * 0.025) {
                sprite.x = nextX;
                agent.state = "fall";
                agent.rider = null;
                return;
            }
            if (!scene.hasFloorAt(sprite.x, agent.floorY) && !scene.elevatorAt(sprite.x, agent.floorY)) {
                agent.state = "fall";
                agent.rider = null;
            }
        }
    }

    muzzleY(agent) {
        const height = agent.posture === "prone" ? 3 : agent.posture === "crouch" ? 10 : 18;
        return agent.floorY + (2 - height) * this.scene.mapScale;
    }

    moveRiders(elevator, movement) {
        for (const agent of this.agents) {
            if (agent.rider !== elevator) continue;
            agent.floorY += movement;
            agent.sprite.y += movement;
            if (agent.gun) agent.gun.y += movement;
        }
    }

    remove(agent, cause) {
        const index = this.agents.indexOf(agent);
        if (index < 0) return;
        this.agents.splice(index, 1);
        agent.state = "dead";
        agent.rider = null;
        agent.gun?.destroy();
        agent.sprite.once("animationcomplete-enemy-die", () => agent.sprite.destroy());
        agent.sprite.play("enemy-die");
        this.scene.score += KILL_SCORES[cause] ?? 0;
        this.scene.updateHud();
    }
}
