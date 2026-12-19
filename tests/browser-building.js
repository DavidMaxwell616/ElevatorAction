export async function verifyBuilding(game, s) {
    const check = (value, message) => { if (!value) throw new Error(message); };
    const scale = s.mapScale;
    const clear = () => {
        for (const agent of [...s.enemies]) s.enemySystem.remove(agent, "fall");
        s.bullets.clear(true, true);
        s.cursors.left.isDown = s.cursors.right.isDown = s.cursors.down.isDown = false;
        s.playerAirborne = false; s.playerRoofElevator = null; s.playerEscalator = null;
        s.fallStartFeet = null; s.playerVelocityY = 0;
    };
    clear();
    const allLifts = s.elevators;
    for (const shaft of s.stageLayout.shafts) {
        const lift = {x: shaft.x * scale, y: (shaft.min - 20.5) * scale, displayHeight: 55 * scale};
        s.elevators = [lift];
        for (let step = 0; step < 40 && s.elevatorFloorY(lift) < (shaft.max - 1.01) * scale; step++) {
            const movement = s.getElevatorSafeMovement(lift, Math.min(48 * scale, shaft.max * scale - s.elevatorFloorY(lift)));
            check(movement > 0, `Shaft ${shaft.id} blocked at ${s.elevatorFloorY(lift) / scale}`);
            lift.y += movement;
        }
        check(s.elevatorFloorY(lift) >= (shaft.max - 1.01) * scale, `Shaft ${shaft.id} cannot reach its last floor`);
    }
    s.elevators = allLifts;
    const red = s.doors.filter(door => door.getData("doorType") === "red");
    const enter = door => {
        s.playerFloorY = s.getClosestFloorY(door.y + 15 * scale);
        s.player.body.reset(door.x, s.playerFloorY - 11 * scale);
        s.cursors.up._justDown = true;
        s.updatePlayer(0);
        check(s.building.room?.door === door && !s.player.visible, "Red-door entry failed");
    };
    const beforeFiles = s.score;
    enter(red[0]);
    const deadline = s.building.room.until;
    const bullet = s.spawnBullet(s.player.x + 30 * scale, s.player.y - 5 * scale, -1, "enemy", 0);
    bullet.x = s.player.x - 30 * scale;
    s.updateBullets();
    check(!s.playerDead, "Hidden player was hit");
    s.bullets.clear(true, true);
    s.building.updateRoom(deadline - 1, false);
    check(!!s.building.room, "Room exited before five seconds");
    s.building.updateRoom(deadline, false);
    check(!s.building.room && s.player.visible, "Room did not force exit after five seconds");
    check(s.score === beforeFiles + 500 && s.collectedFiles.size === 1, "File was not awarded once");
    check(!s.building.tryEnterDoor(), "Collected room can be farmed again");
    enter(red[1]);
    s.cursors.down._justDown = true;
    s.updatePlayer(0);
    check(!s.building.room && s.player.visible, "Early room exit failed");
    check(!s.building.canExit(), "Escape unlocked without all documents");

    const cab = s.elevators[0];
    s.playerFloorY = 197 * scale;
    s.player.body.reset(68 * scale, 186 * scale);
    const agent = {sprite: s.add.sprite(100 * scale, 185 * scale, "enemy", 0).setScale(scale),
        floorY: 197 * scale, state: "patrol", posture: "stand", direction: -1, velocityY: 0};
    s.enemies.push(agent);
    s.building.darkSections.clear();
    s.enemySystem.updateAgent(agent, 90000, 0.016);
    const normalDelay = agent.until - 90000;
    s.building.darkenLamp(s.lights[0]);
    agent.state = "patrol";
    s.enemySystem.updateAgent(agent, 91000, 0.016);
    check(agent.until - 91000 === normalDelay * 2, "Darkness did not slow enemy reaction");
    agent.sprite.x = 160 * scale; agent.state = "patrol";
    s.enemySystem.updateAgent(agent, 92000, 0.016);
    check(agent.state !== "aim", "Enemy sees too far into darkness");
    check(s.building.isDark(129 * scale, 917 * scale) && s.building.isDark(129 * scale, 1109 * scale), "Permanent dark floors missing");
    clear();

    cab.body.reset(129 * scale, (293 - 20.5) * scale);
    check(s.building.blocksMovement(110 * scale, 145 * scale, 175 * scale, 199 * scale), "Cable must block actor crossing");
    check(s.hasClearShot(110 * scale, 145 * scale, 181 * scale), "Cable incorrectly blocks bullets");
    cab.body.reset(129 * scale, (149 - 20.5) * scale);
    check(!s.building.blocksMovement(110 * scale, 145 * scale, 175 * scale, 199 * scale), "Elevator above should allow crossing");
    s.player.body.reset(112 * scale, 186 * scale);
    s.playerFloorY = 197 * scale;
    s.cursors.right.isDown = true; s.jumpKey._justDown = true;
    for (let i = 0; i < 12; i++) s.updatePlayer(0.05);
    s.cursors.right.isDown = false;
    check(s.player.x > 140 * scale && !s.playerDead, "Could not jump across an unobstructed shaft");
    clear();
    cab.body.reset(129 * scale, (197 - 20.5) * scale);
    cab.setData("targetFloor", undefined);
    s.playerFloorY = 197 * scale; s.player.body.reset(129 * scale, 186 * scale);
    s.requestElevator(cab, 1, "player");
    s.jumpKey._justDown = true; s.cursors.left.isDown = true;
    s.updatePlayer(0.05);
    check(s.playerAirborne && s.player.x < 129 * scale, "Jump from moving elevator is blocked");
    clear();
    cab.setData("targetFloor", undefined);
    cab.body.reset(129 * scale, (220 - 20.5) * scale);
    s.player.body.reset(129 * scale, 186 * scale); s.playerFloorY = 197 * scale;
    s.playerAirborne = true; s.playerVelocityY = 100 * scale; s.fallStartFeet = 199 * scale;
    for (let i = 0; i < 5 && s.playerAirborne; i++) s.updatePlayer(0.05);
    check(!s.playerDead && !s.playerAirborne && Math.abs(s.playerFloorY / scale - 220) < 0.01, "Short drop into cab failed");
    clear();
    cab.body.reset(129 * scale, (245 - 20.5) * scale);
    s.player.body.reset(120 * scale, 184 * scale); s.playerFloorY = 195 * scale;
    s.playerRoofElevator = cab;
    const roofY = s.player.y;
    s.requestElevator(cab, 1, "player");
    s.updateElevators(0.05);
    check(s.player.y > roofY, "Elevator roof did not support its passenger");
    clear();

    s.playerFloorY = 197 * scale; s.player.body.reset(68 * scale, 186 * scale);
    cab.body.reset(129 * scale, (197 - 20.5) * scale); cab.setData("targetFloor", undefined);
    const victim = {sprite: s.add.sprite(129 * scale, 233 * scale, "enemy", 0).setScale(scale),
        floorY: 245 * scale, state: "patrol", rider: null};
    s.enemies.push(victim);
    s.requestElevator(cab, 1, "player");
    for (let i = 0; i < 15 && s.enemies.includes(victim); i++) s.updateElevators(0.05);
    check(!s.enemies.includes(victim), "Crush did not remove agent");
    const beforeSlow = cab.y;
    s.updateElevators(0.05);
    check(cab.y - beforeSlow <= s.elevatorSpeed * 0.05 * 0.3 + 0.01, "Crush did not slow the cab");
    clear();

    for (const door of red.slice(2)) {
        enter(door);
        s.building.updateRoom(s.time.now, true);
    }
    check(s.building.remainingFiles === 0 && s.building.canExit(), "Completed files did not unlock exit");
    const oldStage = s.stage, oldSeed = s.layoutSeed, oldScore = s.score, oldLives = s.lives;
    const oldRooms = s.stageLayout.doors.filter(door => door.type === "red").map(door => door.id).join();
    s.playerFloorY = 1636 * scale;
    s.player.body.reset(s.stageLayout.exitX * scale, 1625 * scale);
    s.building.update(s.time.now);
    check(s.building.complete, "Escape did not complete stage");
    s.scene.resume();
    const until = performance.now() + 12000;
    while (performance.now() < until && !(s.stage === oldStage + 1 && s.playerReady)) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    check(s.stage === oldStage + 1 && s.playerReady, "Next stage did not start");
    s.scene.pause();
    check(s.lives === oldLives && s.score === oldScore + 1000 && s.layoutSeed === oldSeed, "Stage transition lost progress");
    check(s.collectedFiles.size === 0 && s.building.remainingFiles === 6, "Stage files did not reset");
    check(oldRooms !== s.stageLayout.doors.filter(door => door.type === "red").map(door => door.id).join(), "Red doors did not vary between stages");

    const newScale = s.mapScale;
    s.elevators[0].body.reset(129 * newScale, (149 - 20.5) * newScale);
    s.player.body.reset(129 * newScale, 186 * newScale); s.playerFloorY = 197 * newScale;
    s.playerAirborne = true; s.playerVelocityY = 0; s.fallStartFeet = 199 * newScale;
    const lives = s.lives;
    for (let i = 0; i < 25 && !s.playerDead; i++) s.updatePlayer(0.05);
    check(s.playerDead && s.lives === lives - 1, "One-floor shaft fall should cost one life");
    return {shafts: true, redRooms: true, timedExit: true, darkness: true, cables: true,
        movingCabJump: true, roof: true, shortCabDrop: true, crushSlowdown: true, progression: true, lethalFall: true};
}
