export const floorYForNumber = number => 197 + (30 - number) * 48;
export const floorNumberAt = y => Math.max(1, Math.min(30, 30 - Math.round((y - 197) / 48)));

export function makeStageLayout(source, stage, seed) {
    let state = ((seed >>> 0) ^ Math.imul(stage, 2654435761)) >>> 0;
    const random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };
    const lowerX = [64, 96, 129, 162, 192];
    const exitX = lowerX[Math.floor(random() * lowerX.length)];
    const shafts = [
        {id: "upper", x: 129, top: 100, min: 149, max: 725},
        {id: "dark-entry", x: 129, top: 820, min: 869, max: 917},
        {id: "dark-left", x: 32, top: 868, min: 917, max: 1013},
        {id: "right", x: 224, top: 964, min: 1013, max: 1301},
        {id: "dark-center", x: 129, top: 1012, min: 1061, max: 1157},
        {id: "left", x: 32, top: 1060, min: 1109, max: 1301},
        ...lowerX.map((x, index) => ({id: `lower-${index}`, x,
            top: index === 0 ? 1300 : 1252, min: index === 0 ? 1349 : 1301,
            max: x === exitX ? 1637 : 1589}))
    ];
    const elevators = [];
    for (const shaft of shafts) {
        elevators.push({id: `${shaft.id}-0`, shaftId: shaft.id, x: shaft.x,
            y: shaft.min - 20.5});
        if (shaft.id.startsWith("lower") && shaft.x !== exitX
            && random() < 0.35 + Math.min(stage, 5) * 0.06) {
            const rear = shaft.min + 96 + Math.floor(random() * 2) * 48;
            elevators.push({id: `${shaft.id}-1`, shaftId: shaft.id, x: shaft.x,
                y: Math.min(rear, shaft.max - 48) - 20.5});
        }
    }
    const doors = source.doors.map((door, index) => ({...door, id: `door-${index}`, type: "blue"}));
    // Keep six objectives on floor 20 or below, preserving doorless floors.
    const bands = [[18, 20], [16, 17], [9, 10], [8, 8], [4, 6], [1, 3]];
    for (const [low, high] of bands) {
        const candidates = doors.filter(door => {
            const floor = floorNumberAt(door.y + 15);
            return floor >= low && floor <= high;
        });
        if (candidates.length) candidates[Math.floor(random() * candidates.length)].type = "red";
    }
    return {...source, doors, elevators, shafts, exitX};
}

export function isPermanentDarkFloor(floorY) {
    const floor = floorNumberAt(floorY);
    return floor >= 11 && floor <= 15;
}

export function isDropKick(previous, current, enemy, descending) {
    return descending && current.right > enemy.left && current.left < enemy.right
        && previous.bottom <= enemy.top && current.bottom >= enemy.top;
}
