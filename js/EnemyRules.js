// Gameplay tuning for this clone, rather than measured arcade ROM timings.
export const MAX_ENEMIES = 3;
export const KILL_SCORES = { bullet: 100, kick: 150, lamp: 300, crush: 300, fall: 0 };

export function difficultyForStage(stage = 1) {
    const level = Math.max(1, Math.floor(Number(stage) || 1));
    return {
        spawnDelay: Math.max(750, 2100 - (level - 1) * 150),
        drawDelay: Math.max(180, 700 - (level - 1) * 65),
        cooldown: Math.max(550, 1500 - (level - 1) * 100),
        speed: Math.min(54, 27 + (level - 1) * 3),
        bulletSpeed: Math.min(190, 115 + (level - 1) * 10),
        prone: false
    };
}

export function canSpawn(count, ready, now, nextSpawnAt) {
    return ready && count < MAX_ENEMIES && now >= nextSpawnAt;
}

// Swept horizontal shot against a visible actor's bounds. Returns the first
// contact along the shot, including shots through feet and at low frame rates.
export function shotContact(fromX, toX, y, bounds, radius = 0) {
    if (y + radius < bounds.top || y - radius > bounds.bottom) return null;
    const left = bounds.left - radius;
    const right = bounds.right + radius;
    if (Math.max(fromX, toX) < left || Math.min(fromX, toX) > right) return null;
    return toX >= fromX ? Math.max(fromX, left) : Math.min(fromX, right);
}

export function rectanglesOverlap(a, b) {
    return a.left < b.right && a.right > b.left
        && a.top < b.bottom && a.bottom > b.top;
}
