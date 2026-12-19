"""Run the game in headless Chrome using only Python's standard library.

Download Phaser to .tmp/phaser.js first. Override CHROME for another browser path.
The test serves that local copy instead of relying on the CDN during the run.
"""
import base64
import http.server
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import threading
import tempfile
import time
import urllib.request
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            html = (ROOT / "index.html").read_text().replace(
                "https://cdn.jsdelivr.net/npm/phaser@3/dist/phaser.js", "/.tmp/phaser.js"
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(html)
        else:
            super().do_GET()

    def log_message(self, *_args):
        pass


class CDP:
    def __init__(self, url):
        parsed = urlparse(url)
        self.sock = socket.create_connection((parsed.hostname, parsed.port), timeout=20)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {parsed.path} HTTP/1.1\r\nHost: {parsed.netloc}\r\n"
                           f"Upgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        response = b""
        while not response.endswith(b"\r\n\r\n"):
            response += self.sock.recv(1)
        assert response.startswith(b"HTTP/1.1 101 "), response
        self.sequence = 0
        self.errors = []

    def read(self, size):
        result = b""
        while len(result) < size:
            chunk = self.sock.recv(size - len(result))
            if not chunk:
                raise RuntimeError("Browser socket closed")
            result += chunk
        return result

    def call(self, method, params=None):
        self.sequence += 1
        data = json.dumps({"id": self.sequence, "method": method, "params": params or {}}).encode()
        mask = os.urandom(4)
        size = len(data)
        header = bytes([0x81, 0x80 | size]) if size < 126 else bytes([0x81, 0x80 | 126]) + struct.pack("!H", size)
        self.sock.sendall(header + mask + bytes(value ^ mask[i % 4] for i, value in enumerate(data)))
        while True:
            opcode, length = self.read(2)
            size = length & 127
            if size == 126:
                size = struct.unpack("!H", self.read(2))[0]
            elif size == 127:
                size = struct.unpack("!Q", self.read(8))[0]
            message = json.loads(self.read(size))
            if message.get("method") == "Runtime.exceptionThrown":
                self.errors.append(message["params"])
            if message.get("id") == self.sequence:
                if "error" in message:
                    raise RuntimeError(message["error"])
                return message.get("result", {})

    def evaluate(self, expression):
        result = self.call("Runtime.evaluate", {
            "expression": expression, "awaitPromise": True, "returnByValue": True
        })
        if "exceptionDetails" in result:
            raise AssertionError(result["exceptionDetails"])
        return result.get("result", {}).get("value")

    def until(self, expression, seconds=15):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if self.evaluate(expression):
                return
            time.sleep(0.1)
        raise AssertionError(f"Timed out: {expression}; errors={self.errors}")


def main():
    assert (ROOT / ".tmp/phaser.js").exists(), "Download Phaser to .tmp/phaser.js first"
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with socket.socket() as port_socket:
        port_socket.bind(("127.0.0.1", 0))
        port = port_socket.getsockname()[1]
    browser_path = os.environ.get("CHROME", r"C:\Program Files\Google\Chrome\Application\chrome.exe")
    profile = tempfile.mkdtemp(prefix="browser-", dir=ROOT / ".tmp")
    browser = subprocess.Popen([
        browser_path, "--headless=new", "--no-first-run", "--no-default-browser-check",
        "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
        "--autoplay-policy=no-user-gesture-required", "--window-size=1000,800",
        f"--remote-debugging-port={port}", f"--user-data-dir={profile}", "about:blank"
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        deadline = time.monotonic() + 15
        while True:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=2) as response:
                    tabs = json.load(response)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.1)
        cdp = CDP(next(tab["webSocketDebuggerUrl"] for tab in tabs if tab["type"] == "page"))
        cdp.call("Runtime.enable")
        cdp.call("Page.enable")
        cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{server.server_port}/"})
        cdp.until("typeof Phaser !== 'undefined' && !!document.querySelector('canvas')")
        cdp.evaluate("(async () => { window.game = (await import('/js/main.js')).game; return true; })()")
        cdp.until("game.scene.isActive('SplashScene') && game.textures.exists('splash-agent')")
        cdp.evaluate("game.scene.getScene('SplashScene').scene.start('GameScene'); true")
        cdp.until("game.scene.getScene('GameScene').playerReady === true")
        result = cdp.evaluate("""(() => {
            const s = game.scene.getScene('GameScene');
            s.scene.pause();
            window.sceneUnderTest = s;
            const check = (condition, message) => { if (!condition) throw new Error(message); };
            s.playerFloorY = 197 * s.mapScale;
            s.player.body.reset(68 * s.mapScale, 186 * s.mapScale);
            for (let now = 10000; now <= 30000; now += 5000) s.enemySystem.spawn(now);
            check(s.enemies.length === 3, 'Expected three-agent cap');
            const agent = s.enemies[0];
            agent.state = 'patrol'; agent.floorY = s.playerFloorY;
            agent.sprite.setPosition(92 * s.mapScale, 185 * s.mapScale).setAlpha(1).setFrame(0);
            s.player.play('player-idle');
            const bullet = s.spawnBullet(78 * s.mapScale, 184 * s.mapScale, 1, 'player', 0);
            bullet.x = 120 * s.mapScale;
            s.updateBullets();
            check(s.enemies.length === 2 && s.score === 100, 'One-hit player bullet');
            s.enemySystem.nextSpawnAt = 0;
            s.enemySystem.spawn(40000);
            check(s.enemies.length === 3, 'Slot should refill');
            const shot = s.spawnBullet(120 * s.mapScale, 184 * s.mapScale, -1, 'enemy', 0);
            shot.x = 60 * s.mapScale;
            s.updateBullets();
            check(s.playerDead, 'One-hit enemy bullet');
            check(s.lives === 2, 'First death should leave two lives');
            s.killPlayer();
            check(s.lives === 2, 'Repeated damage must not consume another life');
            return {cap: 3, score: s.score, playerDead: s.playerDead, lives: s.lives};
        })()""")
        print("Browser combat:", json.dumps(result))
        cdp.evaluate("sceneUnderTest.scene.resume(); true")
        for remaining in (2, 1):
            cdp.until(f"!sceneUnderTest.playerDead && sceneUnderTest.playerReady && sceneUnderTest.lives === {remaining}")
            assert cdp.evaluate("sceneUnderTest.score === 100 && sceneUnderTest.enemies.length === 0"), "Life restart lost score or retained enemies"
            cdp.evaluate("sceneUnderTest.killPlayer(); true")
        assert cdp.evaluate("sceneUnderTest.playerDead && sceneUnderTest.lives === 0"), "Third death must end the game"
        print("Browser lives: 3 -> 2 -> 1 -> 0, automatic respawns preserve score")
        time.sleep(0.1)
        cdp.call("Input.dispatchKeyEvent", {"type": "keyDown", "key": "r", "code": "KeyR", "windowsVirtualKeyCode": 82})
        cdp.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": "r", "code": "KeyR", "windowsVirtualKeyCode": 82})
        cdp.until("!sceneUnderTest.playerDead && sceneUnderTest.playerReady")
        cdp.evaluate("sceneUnderTest.scene.pause(); true")
        result = cdp.evaluate("""(() => {
            const s = sceneUnderTest;
            if (s.enemies.length !== 0 || s.score !== 0 || s.lives !== 3) throw new Error('Restart did not reset combat/lives');
            s.playerFloorY = 197 * s.mapScale;
            s.player.body.reset(68 * s.mapScale, 186 * s.mapScale);
            s.enemySystem.spawn(50000);
            const agent = s.enemies[0];
            agent.state = 'patrol'; agent.floorY = s.playerFloorY;
            agent.sprite.setPosition(165 * s.mapScale, 185 * s.mapScale).setAlpha(1);
            s.enemySystem.updateAgent(agent, 51000, 0.016);
            if (agent.state !== 'aim') throw new Error('Agent did not acquire firing lane');
            s.enemySystem.updateAgent(agent, 52000, 0.016);
            if (s.bullets.getLength() !== 1) throw new Error('Agent did not fire');
            s.cameras.main.setScroll(0, 120 * s.mapScale);
            return {restarted: true, agentState: agent.state};
        })()""")
        print("Browser restart/AI:", json.dumps(result))
        # Allow one render after the camera change without advancing gameplay.
        time.sleep(0.2)
        screenshot = cdp.call("Page.captureScreenshot", {"format": "png"})
        (ROOT / ".tmp/gameplay-smoke.png").write_bytes(base64.b64decode(screenshot["data"]))
        result = cdp.evaluate("""(() => {
            const s = sceneUnderTest, scale = s.mapScale;
            const check = (ok, message) => { if (!ok) throw new Error(message); };
            const clear = () => {
                for (const agent of [...s.enemies]) s.enemySystem.remove(agent, 'fall');
                s.bullets.clear(true, true);
            };
            const addAgent = (x, floor = 197) => {
                const agent = {sprite: s.add.sprite(x * scale, (floor - 12) * scale, 'enemy', 0).setScale(scale),
                    floorY: floor * scale, state: 'patrol', posture: 'stand', direction: -1,
                    rider: null, velocityY: 0};
                s.enemies.push(agent);
                return agent;
            };
            clear();
            s.cursors.down.isDown = true;
            s.updatePlayer(0);
            check(s.playerCrouching, 'Down should crouch outside the cab');
            let shot = s.spawnBullet(120 * scale, 181 * scale, -1, 'enemy', 0);
            shot.x = 60 * scale;
            s.updateBullets();
            check(!s.playerDead, 'Standing shot should clear a crouched player');
            clear();
            let agent = addAgent(92);
            s.enemySystem.setPosture(agent, 'crouch', 0);
            shot = s.spawnBullet(78 * scale, 181 * scale, 1, 'player', 0);
            shot.x = 120 * scale;
            s.updateBullets();
            check(s.enemies.length === 1, 'Standing shot should clear a crouched agent');
            s.bullets.clear(true, true);
            s.enemySystem.setPosture(agent, 'crouch', 0);
            shot = s.spawnBullet(78 * scale, 189 * scale, 1, 'player', 0);
            shot.x = 120 * scale;
            s.updateBullets();
            check(s.enemies.length === 0, 'Enemies must not evade a crouching shot');
            s.bullets.clear(true, true);
            agent = addAgent(92);
            shot = s.spawnBullet(78 * scale, 198 * scale, 1, 'player', 0);
            shot.x = 120 * scale;
            s.updateBullets();
            check(s.enemies.length === 0, 'Foot shot should kill an agent');
            const cab = s.elevators[0];
            cab.body.reset(129 * scale, (197 - 20.5) * scale);
            s.player.body.reset(129 * scale, 186 * scale);
            s.playerFloorY = 197 * scale;
            s.updatePlayer(0);
            check(!s.playerCrouching, 'Player must not crouch in a cab');
            agent = addAgent(129);
            agent.rider = cab;
            s.enemySystem.setPosture(agent, 'prone', 0);
            s.requestElevator(cab, 1, 'player');
            s.updateElevators(1);
            check(Math.abs(s.elevatorFloorY(cab) - 245 * scale) < 0.01, 'Elevator stop changed');
            check(Math.abs(agent.floorY - 245 * scale) < 0.01, 'Prone agent did not ride');
            check(Math.abs(s.playerFloorY - 245 * scale) < 0.01, 'Player did not ride');
            clear();
            s.cursors.down.isDown = false;
            s.player.body.reset(100 * scale, 160 * scale);
            s.playerFloorY = 197 * scale;
            s.playerAirborne = true;
            s.playerVelocityY = 90 * scale;
            s.fallStartFeet = 199 * scale;
            s.player.play('player-jump');
            agent = addAgent(101);
            const beforeKick = s.score;
            s.updatePlayer(0.05);
            check(s.playerAirborne && s.enemies.length === 0 && s.score === beforeKick + 150, 'Jump kick failed');
            s.player.body.reset(60 * scale, 186 * scale);
            s.playerAirborne = false;
            s.playerVelocityY = 0;
            agent = addAgent(81);
            const lamp = s.lights.find(l => Math.abs(l.x / scale - 81) < 1 && Math.abs(l.y / scale - 165) < 1);
            const beforeLamp = s.score;
            s.dropLamp(lamp);
            for (let i = 0; i < 40; i++) s.updateLamps(0.016);
            check(s.enemies.length === 0 && s.score === beforeLamp + 300, 'Falling lamp kill failed');
            agent = addAgent(129, 245);
            const beforeCrush = s.score;
            cab.body.reset(129 * scale, (197 - 20.5) * scale);
            cab.setData('targetFloor', undefined);
            s.requestElevator(cab, 1);
            s.updateElevators(1);
            check(s.enemies.length === 0 && s.score === beforeCrush + 300, 'Elevator crush failed');
            agent = addAgent(129);
            agent.state = 'fall';
            const beforeFall = s.score;
            s.enemySystem.updateAgent(agent, 60000, 1);
            check(s.enemies.length === 0 && s.score === beforeFall, 'Shaft fall must not score');
            return {postureLanes: true, cabRestrictions: true, riders: true, kick: true, lamp: true, crush: true, fall: true};
        })()""")
        print("Browser mechanics:", json.dumps(result))
        result = cdp.evaluate("""(() => {
            const s = sceneUnderTest, scale = s.mapScale;
            const results = [];
            const cab = s.elevators[0];
            for (const floor of [197, 245, 293]) {
                for (const direction of [-1, 1]) {
                    cab.body.reset(129 * scale, (floor - 20.5) * scale);
                    cab.setData('targetFloor', undefined);
                    s.player.body.reset(129 * scale, (floor - 11) * scale);
                    s.playerFloorY = floor * scale;
                    s.playerAirborne = false; s.playerVelocityY = 0;
                    s.cursors.left.isDown = direction < 0;
                    s.cursors.right.isDown = direction > 0;
                    for (let i = 0; i < 60; i++) s.updatePlayer(1 / 60);
                    if (direction * (s.player.x / scale - 129) < 60 || s.playerAirborne) {
                        throw new Error('Player could not leave elevator on floor ' + floor);
                    }
                    results.push({floor, direction, x: s.player.x / scale, y: s.player.y / scale,
                        airborne: s.playerAirborne, animation: s.player.anims.currentAnim.key});
                    for (let i = 0; i < 120; i++) s.updatePlayer(1 / 60);
                    if (s.player.anims.currentAnim.key !== 'player-idle') {
                        throw new Error('Player should idle when a wall blocks walking');
                    }
                }
            }
            s.cursors.left.isDown = false; s.cursors.right.isDown = false;
            return results;
        })()""")
        print("Browser walking:", json.dumps(result))
        result = cdp.evaluate("""(async () => {
            const s = sceneUnderTest, scale = s.mapScale, cab = s.elevators[0];
            s.enemySystem.update = () => {};
            s.player.body.reset(129 * scale, 186 * scale);
            s.playerFloorY = 197 * scale;
            s.playerAirborne = false; s.playerVelocityY = 0;
            cab.body.reset(129 * scale, (197 - 20.5) * scale);
            cab.setData('targetFloor', undefined);
            s.requestElevator(cab, 1, 'player');
            s.scene.resume();
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (Math.abs(s.playerFloorY / scale - 245) > 0.01) throw new Error('Live lift trip failed');
            s.cursors.left.isDown = true;
            await new Promise(resolve => setTimeout(resolve, 800));
            s.cursors.left.isDown = false;
            await new Promise(resolve => setTimeout(resolve, 100));
            const x = s.player.x / scale;
            if (x > 100 || s.playerAirborne || s.player.anims.currentAnim.key !== 'player-idle') {
                throw new Error('Live exit/release failed: ' + JSON.stringify({x, y: s.player.y / scale, anim: s.player.anims.currentAnim.key}));
            }
            s.scene.pause();
            return {x, animation: s.player.anims.currentAnim.key};
        })()""")
        print("Browser live elevator exit:", json.dumps(result))
        result = cdp.evaluate("""(() => {
            const s = sceneUnderTest, scale = s.mapScale, cab = s.elevators[0];
            const results = [];
            for (const direction of [-1, 1]) {
                s.player.body.reset(129 * scale, 666 * scale);
                s.playerFloorY = 677 * scale;
                s.playerAirborne = false; s.playerVelocityY = 0;
                cab.body.reset(129 * scale, (677 - 20.5) * scale);
                cab.setData('targetFloor', undefined);
                s.requestElevator(cab, 1, 'player');
                s.updateElevators(1);
                if (Math.abs(s.elevatorFloorY(cab) / scale - 724) > 0.01) {
                    throw new Error('Elevator did not stop flush at the first shaft bottom');
                }
                s.cursors.left.isDown = direction < 0;
                s.cursors.right.isDown = direction > 0;
                for (let i = 0; i < 60; i++) s.updatePlayer(1 / 60);
                const x = s.player.x / scale;
                if (direction * (x - 129) < 60 || s.playerAirborne) {
                    throw new Error('Door artwork blocked shaft-bottom exit: ' + JSON.stringify({direction, x, y: s.player.y / scale, floor: s.playerFloorY / scale, airborne: s.playerAirborne}));
                }
                results.push({direction, x, floor: s.playerFloorY / scale});
            }
            s.cursors.left.isDown = false; s.cursors.right.isDown = false;
            return results;
        })()""")
        print("Browser shaft-bottom exits:", json.dumps(result))
        result = cdp.evaluate("""(() => {
            const s = sceneUnderTest, scale = s.mapScale, cab = s.elevators[0];
            for (const agent of [...s.enemies]) s.enemySystem.remove(agent, 'fall');
            s.enemySystem.elevatorClaims.clear();
            s.playerFloorY = 197 * scale;
            s.player.body.reset(129 * scale, 186 * scale);
            cab.body.reset(129 * scale, (197 - 20.5) * scale);
            cab.setData('targetFloor', undefined);
            const makeAgent = floor => ({
                sprite: s.add.sprite(110 * scale, (floor - 12) * scale, 'enemy', 0).setScale(scale),
                floorY: floor * scale, state: 'patrol', posture: 'stand', direction: 1,
                rider: null, velocityY: 0
            });
            const far = makeAgent(341), near = makeAgent(245);
            s.enemies.push(far, near);
            s.enemySystem.dispatchElevators();
            if (cab.getData('targetFloor') !== undefined) throw new Error('Enemy called player-occupied cab');
            s.playerFloorY = 293 * scale;
            s.player.body.reset(68 * scale, 282 * scale);
            s.enemySystem.dispatchElevators();
            if (s.enemySystem.elevatorClaims.get(cab) !== near) throw new Error('Closest caller not selected');
            s.updateElevators(1);
            s.enemySystem.updateAgent(near, 80000, 1);
            if (near.rider !== cab) throw new Error('Caller failed to board');
            s.enemySystem.dispatchElevators();
            s.updateElevators(1);
            if (Math.abs(near.floorY - s.playerFloorY) > 0.01) throw new Error('Caller did not ride toward player');
            s.player.body.reset(cab.x, s.playerFloorY - 11 * scale);
            s.enemySystem.dispatchElevators();
            if (s.enemySystem.elevatorClaims.has(cab)) throw new Error('Player did not reclaim cab');
            return {closestCaller: true, boarded: true, reachedPlayerFloor: true, playerPriority: true};
        })()""")
        print("Browser enemy elevator pickup:", json.dumps(result))
        result = cdp.evaluate("""(async () => {
            const {ESCALATORS} = await import('/js/Escalators.js');
            const s = sceneUnderTest, scale = s.mapScale;
            for (const agent of [...s.enemies]) s.enemySystem.remove(agent, 'fall');
            s.bullets.clear(true, true);
            let trips = 0;
            for (const route of ESCALATORS) {
                for (const direction of [-1, 1]) {
                    const from = direction > 0 ? route.top : route.bottom;
                    const to = direction > 0 ? route.bottom : route.top;
                    s.playerFloorY = from.floorY * scale;
                    s.player.body.reset(from.x * scale, (from.floorY - 11) * scale);
                    s.playerAirborne = false; s.playerEscalator = null;
                    s.cursors.up._justDown = direction < 0;
                    s.cursors.down._justDown = direction > 0;
                    s.updatePlayer(0);
                    if (!s.playerEscalator || Number(s.player.frame.name) !== (direction > 0 ? 6 : 5)
                        || s.player.flipX !== (to.x > from.x)) throw new Error('Wrong escalator frame/facing');
                    for (let i = 0; i < 40 && s.playerEscalator; i++) s.updatePlayer(0.05);
                    if (s.playerEscalator || Math.abs(s.player.x / scale - to.x) > 0.01
                        || Math.abs(s.playerFloorY / scale - to.floorY) > 0.01
                        || Number(s.player.frame.name) !== 0 || !s.hasFloorAt(s.player.x, s.playerFloorY)) {
                        throw new Error('Escalator landing failed: ' + JSON.stringify({from, to, x: s.player.x / scale, y: s.player.y / scale}));
                    }
                    trips++;
                }
            }
            return {trips, frames: [5, 6], facing: true, floorSupport: true};
        })()""")
        print("Browser escalators:", json.dumps(result))
        result = cdp.evaluate("""(async () => {
            const {verifyBuilding} = await import('/tests/browser-building.js');
            return await verifyBuilding(game, sceneUnderTest);
        })()""")
        print("Browser building rules:", json.dumps(result))
        assert not cdp.errors, cdp.errors
        print("PASS: splash, intro, spawning, bullets, death, restart, and AI; no runtime exceptions")
    finally:
        if "cdp" in locals():
            try:
                cdp.call("Browser.close")
            except (OSError, RuntimeError):
                pass
        browser.terminate()
        browser.wait(timeout=10)
        server.shutdown()


if __name__ == "__main__":
    main()
