import { buildCollisionMap } from "./CollisionMap.js";
import { GAME_FONT } from "./Typography.js";
import { floorNumberAt, floorYForNumber, isPermanentDarkFloor } from "./StageLayout.js";

function blackenBackdrop(context) {
    const image = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
        if (image.data[i] === 80 && image.data[i + 1] === 79 && image.data[i + 2] === 80) {
            image.data[i] = image.data[i + 1] = image.data[i + 2] = 0;
        }
    }
    context.putImageData(image, 0, 0);
}

function clearBakedDoors(context, layout, foreground) {
    const {width, height} = context.canvas;
    const image = context.getImageData(0, 0, width, height);
    for (const door of layout.doors) {
        let left = width, right = -1, top = height, bottom = -1;
        for (let y = Math.max(0, door.y - 17); y < Math.min(height, door.y + 17); y++) {
            for (let x = Math.max(0, door.x - 10); x < Math.min(width, door.x + 10); x++) {
                const i = (y * width + x) * 4;
                if (image.data[i + 3] > 128 && image.data[i + 2] > 180
                    && image.data[i] < 60 && image.data[i + 1] < 80) {
                    left = Math.min(left, x); right = Math.max(right, x);
                    top = Math.min(top, y); bottom = Math.max(bottom, y);
                }
            }
        }
        if (right < left) continue;
        // Clear the entire baked door, including its white handle.
        context.clearRect(left, top, right - left + 1, bottom - top + 1);
        if (!foreground) {
            const i = (top * width + Math.max(0, left - 1)) * 4;
            context.fillStyle = `rgb(${image.data[i]}, ${image.data[i + 1]}, ${image.data[i + 2]})`;
            context.fillRect(left, top, right - left + 1, bottom - top + 1);
        }
    }
}

export function prepareBackgroundTexture(scene, layout) {
    const source = scene.textures.get("background").getSourceImage();
    const canvas = document.createElement("canvas");
    canvas.width = source.width; canvas.height = source.height;
    const context = canvas.getContext("2d", {willReadFrequently: true});
    context.drawImage(source, 0, 0);
    clearBakedDoors(context, layout, false);
    blackenBackdrop(context);
    // Remove the stray brown/gray pixels baked into the sky below the entry rope.
    context.clearRect(26, 70, 8, 7);
    if (scene.textures.exists("level-background")) scene.textures.remove("level-background");
    scene.textures.addCanvas("level-background", canvas);
}

// Remove the reference image's static cables. Real cables are drawn and tested
// against the current elevator positions instead of becoming permanent walls.
export function prepareFloorTexture(scene, layout) {
    const source = scene.textures.get("floors").getSourceImage();
    const canvas = document.createElement("canvas");
    canvas.width = source.width; canvas.height = source.height;
    const context = canvas.getContext("2d", {willReadFrequently: true});
    context.drawImage(source, 0, 0);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const map = buildCollisionMap(image);
    const solid = (x, y) => map.pixels[y * map.width + x] === 1;
    for (let y = 850; y < 1596; y++) {
        for (const center of [32, 129, 224]) {
            for (let x = center - 2; x <= center + 2; x++) {
                if (!solid(x, y) || solid(center - 4, y) || solid(center + 4, y)) continue;
                const offset = (y * map.width + x) * 4;
                image.data.set([0, 0, 0, 255], offset);
            }
        }
    }
    context.putImageData(image, 0, 0);
    clearBakedDoors(context, layout, true);
    blackenBackdrop(context);
    // Close the baked exit; open the exit selected for this stage.
    context.fillStyle = "#d6d4d5";
    context.fillRect(181, 1588, 24, 4);
    context.fillStyle = "#b1afb1";
    context.fillRect(181, 1592, 24, 4);
    context.fillStyle = "#000000";
    context.fillRect(layout.exitX - 12, 1588, 24, 48);
    // Keep a solid final landing for the escape cab.
    context.fillStyle = "#b1afb1";
    context.fillRect(layout.exitX - 12, 1636, 24, 8);
    if (scene.textures.exists("level-floors")) scene.textures.remove("level-floors");
    scene.textures.addCanvas("level-floors", canvas);
}

export class BuildingSystem {
    constructor(scene) {
        this.scene = scene;
        this.darkSections = new Set();
        this.room = null;
        this.complete = false;
        this.shade = scene.add.graphics().setDepth(8);
        this.cables = scene.add.graphics().setDepth(3);
        this.exitSign = scene.add.text(0, 0, "EXIT ↓", {
            fontFamily: GAME_FONT, fontSize: "8px", color: "#ffdd55"
        }).setOrigin(0.5).setDepth(9);
        this.notice = scene.add.text(8, 54, "", {
            fontFamily: GAME_FONT, fontSize: "8px", color: "#ffdd55"
        }).setPadding(4).setScrollFactor(0).setDepth(30).setVisible(false);
        for (const door of scene.doors) {
            const location = door.getData("mapLocation");
            door.setData("doorType", location.type);
            door.setDepth(3);
            // Blue doors occupy frames 0–4; red doors occupy frames 5–9.
            door.setFrame(location.type === "red" && !scene.collectedFiles.has(location.id) ? 5 : 0);
        }
        this.drawLighting();
        this.drawCables();
    }

    get remainingFiles() {
        return this.scene.stageLayout.doors.filter(door => door.type === "red"
            && !this.scene.collectedFiles.has(door.id)).length;
    }

    notify(text, now = this.scene.time.now) {
        this.notice.setText(text).setVisible(true);
        this.noticeUntil = now + 2000;
    }

    tryEnterDoor() {
        const s = this.scene, scale = s.mapScale;
        if (s.playerAirborne || s.playerEscalator || this.room) return false;
        const door = s.doors.find(candidate => {
            const data = candidate.getData("mapLocation");
            return data.type === "red" && !s.collectedFiles.has(data.id)
                && Math.abs(candidate.x - s.player.x) <= 9 * scale
                && Math.abs(s.getClosestFloorY(candidate.y + 15 * scale) - s.playerFloorY) <= 3 * scale;
        });
        if (!door) return false;
        s.collectedFiles.add(door.getData("mapLocation").id);
        s.score += 500;
        this.room = {door, until: s.time.now + 5000, floorY: s.playerFloorY / scale};
        door.play("door-red-open");
        s.player.setVelocity(0, 0).setVisible(false);
        s.player.body.enable = false;
        s.hidePlayerGun();
        s.playerCrouching = false;
        s.activeElevator = null;
        s.updateHud();
        return true;
    }

    updateRoom(now, leave) {
        if (!this.room) return;
        if (leave || now >= this.room.until) {
            const s = this.scene, {door, floorY} = this.room;
            this.room = null;
            door.once("animationcomplete-door-red-close", () => door.setFrame(0));
            door.play("door-red-close");
            s.playerFloorY = floorY * s.mapScale;
            s.player.setVisible(true);
            s.player.body.enable = true;
            s.player.body.reset(door.x, s.playerFloorY - 11 * s.mapScale);
            s.playerCarryingFileUntil = now + 3000;
            s.player.play("player-with-file-idle");
            this.notice.setVisible(false);
        } else {
            this.notice.setText(`FILE SECURED — EXIT IN ${Math.ceil((this.room.until - now) / 1000)}s · Up/Down: leave`)
                .setVisible(true);
        }
    }

    darkenLamp(lamp) {
        const location = lamp.getData("mapLocation");
        const floor = floorNumberAt(location.y + 32);
        const side = location.x < 129 ? "left" : location.x > 129 ? "right" : "both";
        this.darkSections.add(`${floor}:${side}`);
        this.drawLighting();
    }

    isDark(x, floorY) {
        if (isPermanentDarkFloor(floorY / this.scene.mapScale)) return true;
        const floor = floorNumberAt(floorY / this.scene.mapScale);
        return this.darkSections.has(`${floor}:both`)
            || this.darkSections.has(`${floor}:${x / this.scene.mapScale < 129 ? "left" : "right"}`);
    }

    drawLighting() {
        const scale = this.scene.mapScale;
        this.exitSign.setPosition(this.scene.stageLayout.exitX * scale, 1570 * scale);
        this.shade.clear().fillStyle(0x000000, 0.7);
        for (let floor = 1; floor <= 30; floor++) {
            const y = floorYForNumber(floor);
            if (isPermanentDarkFloor(y) || this.darkSections.has(`${floor}:both`)) {
                this.shade.fillRect(5 * scale, (y - 44) * scale, 256 * scale, 48 * scale);
            } else {
                for (const side of ["left", "right"]) {
                    if (this.darkSections.has(`${floor}:${side}`)) {
                        this.shade.fillRect((side === "left" ? 5 : 129) * scale, (y - 44) * scale, 128 * scale, 48 * scale);
                    }
                }
            }
        }
    }

    cableSegments() {
        const s = this.scene;
        return s.elevators.flatMap(elevator => {
            let segments = [{x: elevator.x, top: (elevator.getData("shaft")?.top ?? 100) * s.mapScale,
                bottom: elevator.y - elevator.displayHeight / 2}];
            // A lower lift's cable runs behind any cab above it, not through
            // that cab's passenger space where it would trap the player.
            for (const other of s.elevators) {
                if (other === elevator || Math.abs(other.x - elevator.x) > s.mapScale) continue;
                const top = other.y - other.displayHeight / 2;
                const bottom = other.y + other.displayHeight / 2;
                segments = segments.flatMap(segment => {
                    if (bottom <= segment.top || top >= segment.bottom) return [segment];
                    return [{...segment, bottom: Math.min(top, segment.bottom)},
                        {...segment, top: Math.max(bottom, segment.top)}]
                        .filter(part => part.bottom > part.top);
                });
            }
            return segments.filter(segment => segment.bottom > segment.top);
        });
    }

    drawCables() {
        this.cables.clear().lineStyle(Math.max(1, this.scene.mapScale), 0xaaa8aa);
        for (const cable of this.cableSegments()) {
            if (cable.bottom > cable.top) this.cables.lineBetween(cable.x, cable.top, cable.x, cable.bottom);
        }
    }

    blocksMovement(fromX, toX, top, bottom, halfWidth = 4 * this.scene.mapScale) {
        return this.cableSegments().some(cable => bottom > cable.top && top < cable.bottom
            && Math.min(fromX, toX) - halfWidth < cable.x
            && Math.max(fromX, toX) + halfWidth > cable.x);
    }

    canExit() {
        if (this.remainingFiles === 0) return true;
        this.notify(`COLLECT ${this.remainingFiles} MORE FILE${this.remainingFiles === 1 ? "" : "S"} BEFORE ESCAPING`);
        return false;
    }

    update(now) {
        this.drawCables();
        if (!this.room && now > (this.noticeUntil ?? 0)) this.notice.setVisible(false);
        const s = this.scene;
        if (!this.complete && !this.room && s.playerReady && !s.playerDead
            && s.playerFloorY / s.mapScale >= 1635
            && Math.abs(s.player.x / s.mapScale - s.stageLayout.exitX) <= 12 && this.remainingFiles === 0) {
            this.complete = true;
            s.playerReady = false;
            s.score += 1000;
            s.updateHud();
            this.notify(`BUILDING CLEARED — STAGE ${s.stage + 1}`, now);
            s.time.delayedCall(1200, () => s.scene.restart({stage: s.stage + 1,
                lives: s.lives, score: s.score, layoutSeed: s.layoutSeed}));
        }
    }
}
