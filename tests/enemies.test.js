import test from "node:test";
import assert from "node:assert/strict";
import { canSpawn, difficultyForStage, KILL_SCORES, shotContact } from "../js/EnemyRules.js";
import { EnemySystem } from "../js/EnemySystem.js";
import { buildCollisionMap } from "../js/CollisionMap.js";
import { ESCALATORS, findEscalatorTrip } from "../js/Escalators.js";

globalThis.Phaser = {
    Scene: class {},
    Math: { Clamp: (value, min, max) => Math.max(min, Math.min(max, value)) },
    Utils: { Array: { GetRandom: values => values[0] } }
};
const { GameplayScene } = await import("../js/GameplayScene.js");
const { GameScene } = await import("../js/GameScene.js");

function sprite(x = 0, y = 0, _texture, frame = 0) {
    return {
        x, y, active: true, alpha: 1, frame: { name: frame }, data: {},
        setScale() { return this; }, setDepth() { return this; },
        setAlpha(value) { this.alpha = value; return this; }, setFlipX(value) { this.flipX = value; return this; },
        setVisible(value) { this.visible = value; return this; },
        setPosition(x, y) { this.x = x; this.y = y; return this; },
        setFrame(name) { this.frame.name = name; return this; },
        getData(key) { return this.data[key]; },
        setData(key, value) { this.data[key] = value; return this; },
        once(event, callback) { this.events ??= {}; this.events[event] = callback; return this; },
        play(key) { this.animation = key; return this; },
        destroy() { this.active = false; }
    };
}

test("file carrying uses posture animations for three seconds then returns to normal", () => {
    const scene = new GameplayScene();
    scene.time = {now: 6000};
    scene.playerCarryingFileUntil = 9000;
    assert.equal(scene.playerGroundAnimation(false), "player-with-file-idle");
    assert.equal(scene.playerGroundAnimation(true), "player-with-file-walk");
    scene.playerCrouching = true;
    assert.equal(scene.playerGroundAnimation(false), "player-with-file-crouch");
    scene.time.now = 9000;
    assert.equal(scene.playerGroundAnimation(false), "player-crouch");
    scene.playerCrouching = false;
    assert.equal(scene.playerGroundAnimation(true), "player-walk");
    assert.equal(scene.playerGroundAnimation(false), "player-idle");
});

function spawnScene() {
    const scene = {
        playerReady: true, playerDead: false, player: {x: 129}, playerFloorY: 197,
        mapScale: 1, score: 0, updateHud() {},
        getClosestFloorY: y => 149 + Math.round((y - 149) / 48) * 48,
        doors: [sprite(68, 182, "doors", 0), sprite(92, 230, "doors", 0), sprite(68, 278, "doors", 0), sprite(165, 134, "doors", 0)],
        time: {delayedCall() {}}, add: {sprite}
    };
    for (const door of scene.doors) door.data.mapLocation = {direction: 1};
    return scene;
}

test("global cap includes every active agent, including offscreen and emerging agents", () => {
    const scene = spawnScene();
    const system = new EnemySystem(scene, 1);
    for (let now = 0; now < 20000; now += 5000) system.spawn(now);
    assert.equal(system.agents.length, 3);
    system.agents[0].sprite.y = -10000;
    system.spawn(30000);
    assert.equal(system.agents.length, 3);
    assert.equal(canSpawn(3, true, 100, 0), false);
    assert.equal(canSpawn(2, false, 100, 0), false);
    assert.equal(canSpawn(2, true, 100, 200), false);
});

test("door selection uses only current/adjacent floors and prevents close spawns", () => {
    const scene = spawnScene();
    scene.doors = [sprite(129, 182, "doors", 0), sprite(68, 278, "doors", 0)];
    const system = new EnemySystem(scene, 1);
    system.spawn(0);
    assert.equal(system.agents.length, 0);
    scene.doors.push(sprite(68, 230, "doors", 0));
    scene.doors[2].data.mapLocation = {direction: -1};
    system.spawn(500);
    assert.equal(system.agents.length, 1);
    assert.equal(system.agents[0].floorY, 245);
});

test("enemy emerges on opaque frame 5, then walks before aiming", () => {
    const scene = spawnScene();
    scene.hasClearShot = () => true;
    scene.hasFloorAt = () => true;
    scene.elevatorAt = () => null;
    const system = new EnemySystem(scene, 1);
    system.spawn(0);
    const agent = system.agents[0];
    const startX = agent.sprite.x;
    system.updateAgent(agent, 599, 0.016);
    assert.equal(agent.sprite.frame.name, 5);
    assert.equal(agent.sprite.alpha, 1);
    assert.equal(agent.sprite.x, startX);
    system.updateAgent(agent, 600, 0.016);
    assert.equal(agent.state, "patrol");
    assert.ok([0, 1].includes(agent.sprite.frame.name));
    assert.ok(agent.sprite.x > startX);
    system.updateAgent(agent, 1000, 0.016);
    assert.equal(agent.state, "aim");
});

test("removal frees a slot exactly once; falling gives no score", () => {
    const scene = spawnScene();
    const system = new EnemySystem(scene, 1);
    system.spawn(0);
    const first = system.agents[0];
    system.remove(first, "fall");
    system.remove(first, "bullet");
    assert.equal(scene.score, 0);
    assert.equal(system.agents.length, 0);
    system.spawn(5000);
    system.remove(system.agents[0], "lamp");
    assert.equal(scene.score, KILL_SCORES.lamp);
});

test("dead agents stop participating immediately and disappear after the death animation", () => {
    const scene = spawnScene();
    const system = new EnemySystem(scene, 1);
    system.spawn(0);
    const agent = system.agents[0];
    system.remove(agent, "bullet");
    assert.equal(agent.state, "dead");
    assert.equal(system.agents.length, 0);
    assert.equal(agent.sprite.animation, "enemy-die");
    assert.equal(agent.sprite.active, true);
    assert.equal(scene.score, 100);
    system.remove(agent, "bullet");
    assert.equal(scene.score, 100);
    agent.sprite.events["animationcomplete-enemy-die"]();
    assert.equal(agent.sprite.active, false);
});

test("swept shots hit feet and do not tunnel; standing lanes clear crouched/prone agents", () => {
    const standing = {left: 45, right: 55, top: 10, bottom: 34};
    assert.equal(shotContact(0, 100, 33, standing), 45);
    assert.equal(shotContact(100, 0, 33, standing), 55);
    assert.equal(shotContact(0, 100, 9, standing), null);
    assert.equal(shotContact(0, 100, 15, {...standing, top: 22}), null);
    assert.equal(shotContact(0, 100, 26, {...standing, top: 28}), null);
    assert.equal(shotContact(0, 40, 20, standing), null);
});

test("stage tuning shortens draw/cooldown without allowing enemies to evade crouching shots", () => {
    assert.equal(difficultyForStage(1).prone, false);
    assert.equal(difficultyForStage(3).prone, false);
    assert.ok(difficultyForStage(3).drawDelay < difficultyForStage(1).drawDelay);
    assert.ok(difficultyForStage(3).cooldown < difficultyForStage(1).cooldown);
    assert.ok(difficultyForStage(100).drawDelay > 0);
});

test("agents telegraph, fire once, then respect cooldown even inside an elevator", () => {
    const scene = spawnScene();
    scene.player.x = 180;
    scene.hasClearShot = () => true;
    scene.elevatorFloorY = () => 197;
    let shots = 0;
    scene.spawnBullet = () => shots++;
    const system = new EnemySystem(scene, 1);
    const agent = {sprite: sprite(100, 185), floorY: 197, state: "patrol", rider: sprite(), direction: 1};
    system.updateAgent(agent, 0, 0.016);
    assert.equal(agent.state, "aim");
    assert.equal(agent.gun.frame.name, 13);
    assert.equal(agent.gun.flipX, true);
    system.updateAgent(agent, 699, 0.016);
    assert.equal(shots, 0);
    system.updateAgent(agent, 700, 0.016);
    assert.equal(shots, 1);
    assert.equal(agent.state, "cooldown");
    assert.equal(agent.gun.frame.name, 14);
    assert.equal(agent.sprite.frame.name, 0);
    system.updateAgent(agent, 800, 0.016);
    assert.equal(agent.gun.frame.name, 13);
    system.updateAgent(agent, 2199, 0.016);
    assert.equal(shots, 1);
    system.updateAgent(agent, 2200, 0.016);
    assert.equal(agent.state, "aim");
});

test("riding agents move by exactly the elevator displacement in every posture", () => {
    const system = new EnemySystem(spawnScene(), 3);
    const cab = {};
    system.agents = ["stand", "crouch", "prone"].map(posture => ({
        sprite: sprite(129, 185), floorY: 197, rider: cab, posture
    }));
    system.moveRiders(cab, 48);
    for (const agent of system.agents) {
        assert.equal(agent.floorY, 245);
        assert.equal(agent.sprite.y, 233);
    }
});

test("enemy stands still during elevator travel, then resumes pursuit at the stop", () => {
    const scene = spawnScene();
    scene.playerFloorY = 245;
    scene.player.x = 180;
    scene.hasClearShot = () => true;
    let shots = 0;
    scene.spawnBullet = () => shots++;
    const cab = sprite(129);
    cab.floorY = 197;
    cab.setData("targetFloor", 245);
    scene.elevatorFloorY = elevator => elevator.floorY;
    const system = new EnemySystem(scene, 3);
    const agent = {sprite: sprite(122, 185), floorY: 197, state: "patrol",
        rider: cab, direction: 1, posture: "crouch"};
    for (const now of [0, 160, 320]) {
        system.updateAgent(agent, now, 0.016);
        assert.equal(agent.sprite.x, 122);
        assert.equal(agent.sprite.frame.name, 0);
        assert.equal(agent.posture, "stand");
        assert.equal(agent.state, "ride");
    }
    // Stopping on another floor, or passing the player's floor, cannot trigger fire.
    cab.setData("targetFloor", undefined);
    system.updateAgent(agent, 350, 0.016);
    assert.equal(agent.state, "ride");
    cab.floorY = 242;
    system.updateAgent(agent, 400, 0.016);
    assert.equal(agent.state, "ride");
    cab.floorY = 245;
    cab.setData("targetFloor", 293);
    system.updateAgent(agent, 450, 0.016);
    assert.equal(agent.state, "ride");
    assert.equal(shots, 0);
    cab.floorY = 245;
    cab.setData("targetFloor", undefined);
    system.updateAgent(agent, 500, 0.016);
    assert.equal(agent.state, "aim");
    assert.equal(agent.posture, "stand");
    assert.equal(shots, 0);
    system.updateAgent(agent, 500 + system.tuning.drawDelay, 0.016);
    assert.equal(shots, 1);
});

test("agents wait for a missing cab, board it, and request the player's floor", () => {
    const scene = spawnScene();
    scene.playerFloorY = 245;
    scene.hasClearShot = () => true;
    scene.hasFloorAt = () => true;
    const cab = Object.assign(sprite(129), {floorY: 245});
    scene.getClosestElevator = () => cab;
    scene.elevatorFloorY = elevator => elevator.floorY;
    scene.elevatorAt = (x, floorY) => Math.abs(x - cab.x) <= 10 && floorY === cab.floorY ? cab : null;
    const requested = [];
    scene.requestElevator = (_elevator, direction) => requested.push(direction);
    const system = new EnemySystem(scene, 1);
    const agent = {sprite: sprite(112, 185), floorY: 197, state: "patrol", rider: null, direction: 1};
    scene.elevators = [cab];
    scene.playerOccupiesElevator = () => false;
    system.agents = [agent];
    system.dispatchElevators();
    system.updateAgent(agent, 0, 0.016);
    assert.equal(agent.state, "wait");
    assert.deepEqual(requested, [-1]);
    cab.floorY = 197;
    system.updateAgent(agent, 1000, 1);
    assert.equal(agent.rider, cab);
    system.dispatchElevators();
    system.updateAgent(agent, 1100, 0.016);
    assert.deepEqual(requested, [-1, 1]);
});

test("released elevator serves the closest enemy, then carries it toward the player", () => {
    const scene = spawnScene();
    const cab = {x: 129, floorY: 197};
    scene.elevators = [cab];
    scene.playerFloorY = 293;
    scene.getClosestElevator = () => cab;
    scene.elevatorFloorY = elevator => elevator.floorY;
    let occupied = true;
    scene.playerOccupiesElevator = () => occupied;
    const requests = [];
    scene.requestElevator = (_cab, direction) => requests.push(direction);
    const far = {sprite: sprite(112, 329), floorY: 341, state: "patrol"};
    const near = {sprite: sprite(100, 233), floorY: 245, state: "patrol"};
    const system = new EnemySystem(scene, 1);
    system.agents = [far, near];
    system.dispatchElevators();
    assert.equal(requests.length, 0);
    occupied = false;
    system.dispatchElevators();
    assert.equal(system.elevatorClaims.get(cab), near);
    assert.equal(near.assignedElevator, cab);
    assert.deepEqual(requests, [1]);
    // A different agent moving closer must not steal an existing pickup.
    far.floorY = 197;
    system.dispatchElevators();
    assert.equal(system.elevatorClaims.get(cab), near);
    cab.floorY = 245;
    near.rider = cab;
    system.dispatchElevators();
    assert.equal(requests.at(-1), 1);
    occupied = true;
    system.dispatchElevators();
    assert.equal(system.elevatorClaims.has(cab), false);
    assert.equal(near.assignedElevator, null);
});

test("low firing lanes clear decorative floor bevels but still hit vertical walls", () => {
    const scene = new GameplayScene();
    scene.mapScale = 1;
    scene.isSolidPixel = (x, y) => x === 40 || y >= 196;
    assert.equal(scene.shotBlockedAt(20, 198), false);
    assert.equal(scene.shotBlockedAt(40, 198), true);
    assert.equal(scene.shotBlockedAt(20, 201), true);
});

test("player occupancy blocks all enemy calls, including while jumping in the cab", () => {
    const scene = new GameplayScene();
    scene.mapScale = 1; scene.elevatorSnapOffset = 7;
    scene.playerReady = true; scene.playerDead = false;
    scene.floorYPositions = [149, 197, 245];
    scene.player = {x: 129, y: 186};
    const cab = Object.assign(sprite(129, 176.5), {displayHeight: 55});
    scene.requestElevator(cab, 1);
    assert.equal(cab.getData("targetFloor"), undefined);
    scene.playerAirborne = true;
    scene.player.y -= 20;
    scene.requestElevator(cab, -1);
    assert.equal(cab.getData("targetFloor"), undefined);
    scene.requestElevator(cab, 1, "player");
    assert.equal(cab.getData("targetFloor"), 245);
    scene.requestElevator(cab, -1);
    assert.equal(cab.getData("targetFloor"), 245);
    assert.equal(cab.getData("controller"), "player");
});

test("boarding cancels an existing enemy call, and leaving permits calls again", () => {
    const scene = new GameplayScene();
    scene.mapScale = 1; scene.elevatorSnapOffset = 7;
    scene.playerReady = true; scene.playerDead = false;
    scene.floorYPositions = [149, 197, 245];
    scene.player = {x: 68, y: 186};
    const cab = Object.assign(sprite(129, 176.5), {displayHeight: 55});
    scene.elevators = [cab];
    scene.requestElevator(cab, 1);
    assert.equal(cab.getData("targetFloor"), 245);
    scene.player.x = 129;
    scene.updateElevators(0.016);
    assert.equal(cab.getData("targetFloor"), undefined);
    assert.equal(cab.y, 176.5);
    scene.requestElevator(cab, -1, "player");
    assert.equal(cab.getData("targetFloor"), 149);
    cab.setData("targetFloor", undefined);
    scene.player.x = 68;
    scene.requestElevator(cab, 1);
    assert.equal(cab.getData("targetFloor"), 245);
    assert.equal(cab.getData("controller"), "enemy");
});

test("shot resolves closest target before wall, never an enemy behind wall", () => {
    const scene = new GameplayScene();
    scene.mapScale = 1; scene.lights = []; scene.scale = {width: 800};
    scene.time = {delayedCall() {}};
    const bullet = Object.assign(sprite(100, 20), {
        body: {}, setX(x) {this.x = x; return this;}, setVelocity() {return this;}
    });
    bullet.data = {direction: 1, previousX: 0, owner: "player"};
    scene.bullets = {getChildren: () => [bullet]};
    scene.enemies = [{sprite: {x: 75}}, {sprite: {x: 25}}];
    scene.actorBounds = actor => ({left: actor.x, right: actor.x + 10, top: 10, bottom: 34});
    scene.getBulletWallImpactX = () => 50;
    let removed = null;
    scene.enemySystem = {remove: agent => {removed = agent;}};
    scene.updateBullets();
    assert.equal(removed, scene.enemies[1]);
    bullet.active = true;
    scene.enemies = [scene.enemies[0]];
    removed = null;
    scene.updateBullets();
    assert.equal(removed, null);
    assert.equal(bullet.x, 50);
});

test("enemy bullets hit the closest other enemy before the player, excluding the shooter", () => {
    const scene = new GameplayScene();
    scene.mapScale = 1; scene.lights = []; scene.playerReady = true;
    scene.player = {x: 75};
    const shooter = {sprite: {x: 0}, state: "cooldown"};
    const victim = {sprite: {x: 25}, state: "patrol"};
    scene.enemies = [shooter, victim];
    const bullet = sprite(100, 20);
    bullet.data = {direction: 1, previousX: 0, owner: "enemy", shooter};
    scene.bullets = {getChildren: () => [bullet]};
    scene.actorBounds = actor => ({left: actor.x, right: actor.x + 10, top: 10, bottom: 34});
    scene.getBulletWallImpactX = () => null;
    let hit = null;
    scene.enemySystem = {remove: (agent, cause) => {hit = {agent, cause};}};
    scene.killPlayer = () => assert.fail("The nearer enemy should stop the bullet");
    scene.updateBullets();
    assert.deepEqual(hit, {agent: victim, cause: "friendly-fire"});
    assert.equal(bullet.active, false);
});

test("regular stops retain the one-pixel correction and shaft bottom stays flush", () => {
    for (const scale of [1, 800 / 265, 4]) {
        const scene = new GameScene();
        scene.mapScale = scale; scene.elevatorSnapOffset = 7 * scale;
        scene.isSolidPixel = (_x, y) => y >= 1588 && y < 1596;
        const cab = {x: 129 * scale, y: (1588 - 20.5 - 3) * scale, displayHeight: 55 * scale};
        cab.y += scene.getElevatorSafeMovement(cab, 10 * scale);
        assert.ok(Math.abs(scene.elevatorFloorY(cab) - 1588 * scale) < 1e-8);
        assert.equal(scene.getElevatorSafeMovement(cab, 10 * scale), 0);
        const regularCab = {...cab, y: (197 - 20.5) * scale};
        assert.ok(Math.abs(scene.elevatorFloorY(regularCab) - 197 * scale) < 1e-8);
    }
});

test("player can fire between floors in either elevator direction with normal cooldown", () => {
    for (const direction of [-1, 1]) {
        const scene = new GameScene();
        scene.player = {x: 129, y: 210, scaleX: 1};
        scene.playerReady = true;
        scene.playerDead = false;
        scene.elevatorDirection = direction;
        scene.playerFacingDirection = 1;
        scene.time = {now: 1000};
        scene.nextPlayerShotAt = 0;
        scene.playerGun = Object.assign(sprite(), {anims: {stop() {}}});
        const shots = [];
        scene.spawnBullet = (...args) => shots.push(args);
        scene.fireGun();
        assert.deepEqual(shots[0], [139, 205, 1, "player", 800]);
        scene.fireGun();
        assert.equal(shots.length, 1);
        scene.playerGun.events["animationcomplete-fire-gun"]();
        scene.time.now = 1100;
        scene.fireGun();
        assert.equal(shots.length, 1);
        scene.time.now = 1300;
        scene.player.y = 230;
        scene.fireGun();
        assert.equal(shots.length, 2);
        assert.equal(shots[1][1], 225);
    }
});

test("collision map keeps structural walls and floors but excludes doors and scenery", () => {
    const map = buildCollisionMap({width: 8, height: 1, data: new Uint8ClampedArray([
        177, 175, 177, 255, 214, 212, 213, 255,
        35, 47, 226, 255, 25, 162, 179, 255,
        80, 79, 80, 255, 255, 255, 255, 255,
        177, 175, 177, 0, 213, 211, 212, 254
    ])});
    assert.deepEqual([...map.pixels], [1, 1, 0, 0, 0, 0, 0, 1]);
});

test("three lives are consumed once per death; respawns preserve score; retry resets lives", () => {
    const scene = new GameplayScene();
    scene.init({stage: 2});
    assert.equal(scene.lives, 3);
    scene.score = 700;
    scene.playerReady = true;
    scene.updateHud = () => {};
    scene.hidePlayerGun = () => {};
    scene.scale = {width: 800, height: 600};
    scene.bullets = {getChildren: () => []};
    const label = {setPadding() {return this;}, setOrigin() {return this;},
        setScrollFactor() {return this;}, setDepth() {return this;}};
    let message;
    scene.add = {text: (_x, _y, text) => {message = text; return label;}};
    let retry;
    scene.input = {keyboard: {once: (_event, callback) => {retry = callback;}}};
    scene.scene = {restart: data => {scene.init(data); scene.playerDead = false;}};
    for (const remaining of [2, 1, 0]) {
        scene.player = Object.assign(sprite(), {setVelocity() {return this;}});
        scene.killPlayer();
        scene.killPlayer();
        assert.equal(scene.lives, remaining);
        assert.equal(scene.score, 700);
        if (remaining > 0) {
            assert.match(message, /LIFE LOST/);
            assert.equal(retry, undefined);
            scene.player.events["animationcomplete-player-die"]();
            assert.equal(scene.stage, 2);
            assert.equal(scene.lives, remaining);
            assert.equal(scene.score, 700);
        } else {
            assert.match(message, /GAME OVER/);
            assert.equal(scene.player.events?.["animationcomplete-player-die"], undefined);
        }
    }
    retry();
    assert.equal(scene.lives, 3);
    assert.equal(scene.score, 0);
});

test("all seven escalators support both directions, facing, and exact floor landings", () => {
    assert.equal(ESCALATORS.length, 7);
    for (const scale of [1, 800 / 265]) {
        for (const route of ESCALATORS) {
            for (const direction of [-1, 1]) {
                const from = direction > 0 ? route.top : route.bottom;
                const to = direction > 0 ? route.bottom : route.top;
                const scene = new GameplayScene();
                scene.time = {now: 0};
                scene.mapScale = scale;
                scene.playerFloorY = from.floorY * scale;
                scene.player = Object.assign(sprite(from.x * scale, (from.floorY - 11) * scale), {
                    setVelocity() {return this;},
                    body: {reset: (x, y) => {scene.player.x = x; scene.player.y = y;}}
                });
                scene.hidePlayerGun = () => {};
                assert.equal(scene.startPlayerEscalator(direction), true);
                assert.equal(scene.player.animation, direction > 0 ? "player-down-escalator" : "player-up-escalator");
                assert.equal(scene.player.flipX, to.x > from.x);
                const duration = scene.playerEscalator.duration;
                scene.updatePlayerEscalator(duration / 2);
                const xOffset = route.top.x === 18 ? 10 : 0;
                assert.ok(Math.abs(scene.player.x - ((from.x + to.x) / 2 * scale + xOffset)) < 1e-8);
                scene.updatePlayerEscalator(duration / 2);
                assert.equal(scene.playerEscalator, null);
                assert.ok(Math.abs(scene.player.x - to.x * scale) < 1e-8);
                assert.ok(Math.abs(scene.player.y - (to.floorY - 11) * scale) < 1e-8);
                assert.equal(scene.player.animation, "player-idle");
            }
        }
    }
});

test("escalator entry requires a red marker and a grounded player", () => {
    assert.equal(findEscalatorTrip(129, 725, 1), null);
    assert.equal(findEscalatorTrip(18, 197, 1), null);
    assert.equal(findEscalatorTrip(56, 725, 1), null);
    assert.ok(findEscalatorTrip(24, 724, 1));
    const scene = new GameplayScene();
    scene.playerAirborne = true;
    assert.equal(scene.startPlayerEscalator(1), false);
});
