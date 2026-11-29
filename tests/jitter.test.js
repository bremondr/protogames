'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, GEOMETRY_SCRIPTS } = require('./support/load');

const app = loadApp(GEOMETRY_SCRIPTS);
const { Geometry } = app.context;
const BASE = { gridType: 'hexagon', orientation: 'pointy-top', radius: 4, size: 6, triangleOrientation: 'point-up', center: 'tile', generator: 2 };
const BOARDS = [
    { ...BASE, boardShape: 'rectangle', width: 8, height: 6 },
    { ...BASE, orientation: 'flat-top', boardShape: 'hexagon', width: 9, height: 9 },
    { ...BASE, gridType: 'square', boardShape: 'circle', width: 9, height: 9 },
    { ...BASE, gridType: 'triangle', boardShape: 'triangle', width: 6, height: 6 },
    { ...BASE, gridType: 'triangle', boardShape: 'rectangle', width: 9, height: 5 },
    { ...BASE, boardShape: 'radial', width: 11, height: 11, rings: 4, sectors: 8, hole: 1, sectorsGrow: true },
    { ...BASE, boardShape: 'random', width: 16, height: 16, seed: 3, randomMap: 'archipelago', roughness: 60, land: 60, lakeMode: 'hole' }
];
const CANVAS = { width: 800, height: 700 };
const signedArea = (vs) => vs.reduce((s, v, i) => { const w = vs[(i + 1) % vs.length]; return s + v.x * w.y - w.x * v.y; }, 0) / 2;
const build = (config, canvas = CANVAS) => Geometry.generateGrid({ ...config }, canvas, null);

/** Vertices relative to the board's bounding box, so boards fitted to different canvases can be compared. */
function normalized(tiles) {
    const xs = tiles.flatMap((p) => p.vertices.map((v) => v.x));
    const ys = tiles.flatMap((p) => p.vertices.map((v) => v.y));
    const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(...xs) - minX;
    return tiles.map((p) => p.vertices.map((v) => [(v.x - minX) / w, (v.y - minY) / w]));
}

test('jitter moves corners but keeps the tiles, their ids and their neighbours', () => {
    for (const config of BOARDS) {
        const plainBoard = build(config);
        const wobbly = build({ ...config, jitter: 100 });
        assert.deepEqual(wobbly.map((p) => p.id), plainBoard.map((p) => p.id), config.boardShape);
        const before = Geometry.buildAdjacency(plainBoard).neighbors.map((n) => n.length);
        const after = Geometry.buildAdjacency(wobbly).neighbors.map((n) => n.length);
        assert.deepEqual(after, before, `${config.gridType} ${config.boardShape}: same neighbours`);
        assert.notDeepEqual(normalized(wobbly), normalized(plainBoard), 'corners moved');
        for (let i = 0; i < wobbly.length; i++) {
            assert.equal(Math.sign(signedArea(wobbly[i].vertices)), Math.sign(signedArea(plainBoard[i].vertices)), `${wobbly[i].id} keeps its orientation`);
            assert.ok(Math.abs(signedArea(wobbly[i].vertices)) > Math.abs(signedArea(plainBoard[i].vertices)) * 0.15, `${wobbly[i].id} keeps a real area`);
        }
    }
});

test('the wobble is the same at every window size', () => {
    for (const config of BOARDS) {
        const a = normalized(build({ ...config, jitter: 70 }));
        for (const canvas of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }, { width: 1601, height: 1399 }]) {
            const b = normalized(build({ ...config, jitter: 70 }, canvas));
            a.forEach((vs, i) => vs.forEach(([x, y], j) => {
                assert.ok(Math.abs(x - b[i][j][0]) < 1e-6 && Math.abs(y - b[i][j][1]) < 1e-6, `${config.boardShape} at ${canvas.width}x${canvas.height}`);
            }));
        }
    }
});

test('no jitter, or 0, builds exactly the regular board; the seed changes the pattern', () => {
    const config = BOARDS[0];
    assert.deepEqual(normalized(build({ ...config, jitter: 0 })), normalized(build(config)));
    assert.notDeepEqual(normalized(build({ ...config, jitter: 50, seed: 1 })), normalized(build({ ...config, jitter: 50, seed: 2 })));
    assert.deepEqual(normalized(build({ ...config, jitter: 50, seed: 1 })), normalized(build({ ...config, jitter: 50, seed: 1 })));
});

test('a corner moves at most 0.3 x jitter of its shortest edge', () => {
    const tiles = build(BOARDS[0]);
    const copy = JSON.parse(JSON.stringify(tiles));
    app.context.GeometryJitter.applyJitter(copy, { jitter: 50 });
    const edge = Math.hypot(tiles[0].vertices[1].x - tiles[0].vertices[0].x, tiles[0].vertices[1].y - tiles[0].vertices[0].y);
    let most = 0;
    tiles.forEach((p, i) => p.vertices.forEach((v, j) => { most = Math.max(most, Math.hypot(v.x - copy[i].vertices[j].x, v.y - copy[i].vertices[j].y)); }));
    assert.ok(most <= 0.15 * edge + 1e-9, `moved ${most / edge} edges`);
    assert.ok(most > 0.1 * edge, 'and it does move');
});
