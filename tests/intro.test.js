import test from "node:test";
import assert from "node:assert/strict";
import { INTRO_DURATION, actionLetterVisible, elevatorLetterY } from "../js/IntroSequence.js";

test("elevator letters enter diagonally, rise individually, and settle", () => {
    assert.ok(elevatorLetterY(0, 0) < 0);
    assert.ok(elevatorLetterY(0, 2000) > elevatorLetterY(1, 2000));
    assert.ok(elevatorLetterY(0, 4000) < elevatorLetterY(0, 3500));
    assert.equal(elevatorLetterY(0, 5000), 56);
    assert.notEqual(elevatorLetterY(1, 5000), 56);
    for (let index = 0; index < 8; index++) {
        assert.equal(elevatorLetterY(index, INTRO_DURATION), 56);
        assert.equal(elevatorLetterY(index, 8900), 56);
        assert.equal(elevatorLetterY(index, INTRO_DURATION * 2), 56);
    }
});

test("action appears one letter at a time after elevator settles", () => {
    for (let index = 0; index < 6; index++) {
        const reveal = 8900 + index * 500;
        assert.equal(actionLetterVisible(index, reveal - 1), false);
        assert.equal(actionLetterVisible(index, reveal), true);
    }
});
