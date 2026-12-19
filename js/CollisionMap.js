// Only the two gray structural colors are solid. The reference foreground also
// contains blue doors, teal panels, lamps, and dark background artwork.
export function isStructuralPixel(red, green, blue, alpha) {
    if (alpha <= 128) return false;
    return [[177, 175, 177], [214, 212, 213]].some(color =>
        Math.abs(red - color[0]) <= 2
        && Math.abs(green - color[1]) <= 2
        && Math.abs(blue - color[2]) <= 2);
}

export function buildCollisionMap({ width, height, data }) {
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < pixels.length; i++) {
        const offset = i * 4;
        pixels[i] = Number(isStructuralPixel(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]));
    }
    return { width, height, pixels };
}
