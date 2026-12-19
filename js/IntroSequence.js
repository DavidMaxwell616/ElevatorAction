export const INTRO_DURATION = 12000;
export const ACTION_LETTER_EDGES = [0, 24, 48, 72, 88, 112, 155];
export const ELEVATOR_Y_LIMITS = { top: 24, bottom: 136 };
export const ELEVATOR_Y_SPEED = 100;

// Source-layout coordinates; the splash container handles viewport scaling.
export function elevatorLetterY(index, elapsed, restingY = 56) {
    const seconds = Math.max(0, elapsed) / 1000;
    const bottom = ELEVATOR_Y_LIMITS.bottom;
    const start = -32 - index * 10;
    const turn = (bottom - start) / ELEVATOR_Y_SPEED;
    if (seconds <= turn) return start + seconds * ELEVATOR_Y_SPEED;
    if (index % 2 === 0) return Math.max(restingY, bottom - (seconds - turn) * ELEVATOR_Y_SPEED);
    const peak = -40;
    const riseDuration = (bottom - peak) / ELEVATOR_Y_SPEED;
    if (seconds <= turn + riseDuration) return bottom - (seconds - turn) * ELEVATOR_Y_SPEED;
    return Math.min(restingY, peak + (seconds - turn - riseDuration) * ELEVATOR_Y_SPEED);
}

export function actionLetterVisible(index, elapsed) {
    return elapsed >= 8900 + index * 500;
}
