// Coordinates of the red entry/exit markers in the reference map.
export const ESCALATORS = [
    ...[677, 725, 773].map(floorY => ({
        top: { x: 18, floorY }, bottom: { x: 56, floorY: floorY + 48 }
    })),
    ...[677, 725, 773, 821].map(floorY => ({
        top: { x: 240, floorY }, bottom: { x: 200, floorY: floorY + 48 }
    }))
];

export function findEscalatorTrip(x, floorY, direction) {
    if (direction !== 1 && direction !== -1) return null;
    for (const route of ESCALATORS) {
        const from = direction > 0 ? route.top : route.bottom;
        const to = direction > 0 ? route.bottom : route.top;
        if (Math.abs(x - from.x) <= 8 && Math.abs(floorY - from.floorY) <= 3) {
            return { from, to, direction };
        }
    }
    return null;
}
