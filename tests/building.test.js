import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeStageLayout, floorNumberAt, floorYForNumber, isPermanentDarkFloor, isDropKick } from "../js/StageLayout.js";
import { BuildingSystem } from "../js/BuildingSystem.js";

const source = JSON.parse(fs.readFileSync(new URL("../assets/json/data.json", import.meta.url), "utf8"));

test("stage layout varies red rooms, double lifts and exit while preserving a restart", () => {
    const first = makeStageLayout(source, 1, 42);
    assert.deepEqual(first, makeStageLayout(source, 1, 42));
    const variants = Array.from({length: 10}, (_, i) => makeStageLayout(source, i + 1, 42));
    assert.ok(new Set(variants.map(layout => layout.exitX)).size > 1);
    assert.ok(new Set(variants.map(layout => JSON.stringify(layout.elevators))).size > 1);
    assert.ok(new Set(variants.map(layout => layout.doors.filter(door => door.type === "red").map(door => door.id).join())).size > 1);
    for (const layout of variants) {
        assert.equal(layout.doors.filter(door => door.type === "red").length, 6);
        assert.ok(layout.doors.filter(door => door.type === "red")
            .every(door => floorNumberAt(door.y + 15) <= 20));
        assert.equal(layout.doors.filter(door => floorNumberAt(door.y + 15) === 7).length, 0);
        for (let floor = 1; floor <= 6; floor++) {
            assert.equal(layout.doors.filter(door => floorNumberAt(door.y + 15) === floor).length, 2);
        }
        assert.equal(layout.shafts.filter(shaft => shaft.id.startsWith("lower")).length, 5);
        assert.equal(layout.elevators.filter(lift => lift.x === layout.exitX && lift.shaftId.startsWith("lower")).length, 1);
    }
});

test("only floors 15 through 11 are permanently dark", () => {
    for (let floor = 1; floor <= 30; floor++) {
        assert.equal(isPermanentDarkFloor(floorYForNumber(floor)), floor >= 11 && floor <= 15);
    }
});

test("drop kick requires descending feet to cross an enemy's head", () => {
    const enemy = {left: 100, right: 112, top: 175, bottom: 199};
    const before = {left: 101, right: 111, top: 150, bottom: 173};
    const after = {...before, top: 155, bottom: 178};
    assert.equal(isDropKick(before, after, enemy, true), true);
    assert.equal(isDropKick(before, after, enemy, false), false);
    assert.equal(isDropKick({...before, bottom: 180}, after, enemy, true), false);
    assert.equal(isDropKick(before, {...after, left: 120, right: 130}, enemy, true), false);
});

function roomFixture() {
    const door = {x: 68, y: 182, data: {id: "secret", type: "red"},
        getData() {return this.data;}, setFrame(frame) {this.frame = frame;},
        play(key) {this.animation = key;},
        once(event, callback) {this.onComplete = callback;}};
    const player = {x: 68, y: 186, visible: true, body: {enable: true},
        setVelocity() {return this;}, setVisible(value) {this.visible = value; return this;}, play() {}};
    player.body.reset = (x, y) => {player.x = x; player.y = y;};
    const scene = {mapScale: 1, player, playerFloorY: 197, doors: [door],
        getClosestFloorY: () => 197, time: {now: 1000}, collectedFiles: new Set(),
        score: 0, hidePlayerGun() {}, updateHud() {}, stageLayout: {doors: [door.data]}};
    const building = Object.create(BuildingSystem.prototype);
    building.scene = scene;
    building.room = null;
    building.darkSections = new Set();
    building.notice = {setText() {return this;}, setVisible() {return this;}};
    building.drawLighting = () => {};
    return {scene, building, door};
}

test("red room hides Otto, awards its file once, and forces exit after five seconds", () => {
    const {scene, building, door} = roomFixture();
    assert.equal(building.tryEnterDoor(), true);
    assert.equal(door.animation, "door-red-open");
    assert.equal(scene.player.visible, false);
    assert.equal(scene.player.body.enable, false);
    assert.equal(scene.score, 500);
    assert.equal(building.remainingFiles, 0);
    building.updateRoom(5999, false);
    assert.ok(building.room);
    building.updateRoom(6000, false);
    assert.equal(scene.playerCarryingFileUntil, 9000);
    assert.equal(building.room, null);
    assert.equal(scene.player.visible, true);
    assert.equal(scene.player.body.enable, true);
    assert.equal(door.animation, "door-red-close");
    door.onComplete();
    assert.equal(door.frame, 0);
    assert.equal(building.tryEnterDoor(), false);
    assert.equal(scene.score, 500);
});

test("red room allows early exit and cannot be entered while jumping", () => {
    const {scene, building} = roomFixture();
    scene.playerAirborne = true;
    assert.equal(building.tryEnterDoor(), false);
    scene.playerAirborne = false;
    building.tryEnterDoor();
    building.updateRoom(1100, true);
    assert.equal(building.room, null);
});

test("shooting a lamp darkens its corridor while leaving the other side lit", () => {
    const {building} = roomFixture();
    const lamp = {getData: () => ({x: 81, y: 165})};
    assert.equal(building.isDark(68, 197), false);
    building.darkenLamp(lamp);
    assert.equal(building.isDark(68, 197), true);
    assert.equal(building.isDark(189, 197), false);
    assert.equal(building.isDark(68, 245), false);
});

test("cables stop crossing above a cab but clear the corridor below it", () => {
    const {scene, building} = roomFixture();
    const elevator = {x: 129, y: 224.5, displayHeight: 55, getData: () => ({top: 100})};
    scene.elevators = [elevator];
    assert.equal(building.blocksMovement(110, 145, 175, 199), true);
    elevator.y = 128.5;
    assert.equal(building.blocksMovement(110, 145, 175, 199), false);
});

test("a lower lift's cable cannot trap the player inside an upper cab", () => {
    const {scene, building} = roomFixture();
    scene.elevators = [
        {x: 129, y: 176.5, displayHeight: 55, getData: () => ({top: 100})},
        {x: 129, y: 272.5, displayHeight: 55, getData: () => ({top: 100})}
    ];
    assert.equal(building.blocksMovement(129, 145, 175, 199), false);
    assert.equal(building.blocksMovement(110, 145, 210, 234), true);
});

test("exit stays locked until all files are collected", () => {
    const {scene, building} = roomFixture();
    assert.equal(building.canExit(), false);
    scene.collectedFiles.add("secret");
    assert.equal(building.canExit(), true);
});
