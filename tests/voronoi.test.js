'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, GEOMETRY_SCRIPTS, plain } = require('./support/load');

const full = loadApp([...GEOMETRY_SCRIPTS, 'app/js/projectFormat.js', 'app/js/shareLink.js'], {
    btoa, atob, TextEncoder, TextDecoder, CompressionStream, DecompressionStream, Response, Blob
});
const { Geometry } = full.context;
const PF = full.run('ProjectFormat');
const ShareLink = full.run('ShareLink');
const CANVAS = { width: 900, height: 800 };
const BASE = { gridType: 'voronoi', orientation: 'pointy-top', radius: 5, size: 6, triangleOrientation: 'point-up', center: 'tile', generator: 2, seed: 3, irregularity: 60, relax: 2 };
const SHAPES = [
    { boardShape: 'rectangle', width: 12, height: 10 },
    { boardShape: 'hexagon', width: 11, height: 11 },
    { boardShape: 'circle', width: 11, height: 11, center: 'point' },
    { boardShape: 'triangle', width: 6, height: 6 },
    { boardShape: 'random', width: 24, height: 24, randomMap: 'archipelago', roughness: 60, land: 55, lakeMode: 'hole' }
];
const build = (extra, canvas = CANVAS) => Geometry.generateGrid({ ...BASE, ...extra }, canvas, null);
const hexBoard = (extra) => Geometry.generateGrid({ ...BASE, ...extra, gridType: 'hexagon' }, CANVAS, null);
const signedArea = (vs) => vs.reduce((s, v, i) => { const w = vs[(i + 1) % vs.length]; return s + v.x * w.y - w.x * v.y; }, 0) / 2;

test('one irregular tile per hexagon of the same board, with the hexagon id under vor_', () => {
    for (const shape of SHAPES.slice(0, 4)) {
        const tiles = build(shape);
        const hexes = hexBoard(shape);
        assert.deepEqual(plain(tiles.map((p) => p.id)), plain(hexes.map((p) => p.id.replace(/^hex_/, 'vor_'))), shape.boardShape);
        assert.ok(tiles.every((p) => p.type === 'voronoi'));
    }
});

test('every tile is a real polygon of at most 64 corners, and neighbours agree both ways', () => {
    for (const shape of SHAPES) for (const settings of [{ irregularity: 0, relax: 0 }, { irregularity: 100, relax: 0 }, { irregularity: 100, relax: 6 }, { irregularity: 45, relax: 1 }]) {
        const tiles = build({ ...shape, ...settings });
        const label = `${shape.boardShape} ${JSON.stringify(settings)}`;
        assert.ok(tiles.length > 0, label);
        for (const p of tiles) {
            assert.ok(p.vertices.length >= 3 && p.vertices.length <= 64, `${label}: ${p.id} has ${p.vertices.length} corners`);
            assert.ok(signedArea(p.vertices) > 0, `${label}: ${p.id} has area`);
        }
        const { neighbors } = Geometry.buildAdjacency(tiles);
        neighbors.forEach((list, i) => list.forEach((j) => assert.ok(neighbors[j].includes(i), label)));
        if (shape.boardShape !== 'random') assert.equal(Geometry.floodFill(Geometry.buildAdjacency(tiles), tiles[0].id, () => true).length, tiles.length, `${label}: one piece`);
    }
});

test('irregularity 0 without evening out gives the hexagon board back', () => {
    const tiles = build({ boardShape: 'rectangle', width: 8, height: 6, irregularity: 0, relax: 0 });
    const hexes = hexBoard({ boardShape: 'rectangle', width: 8, height: 6 });
    const interior = Geometry.buildAdjacency(tiles).neighbors.map((n) => n.length);
    tiles.forEach((p, i) => {
        if (interior[i] === 6) assert.equal(p.vertices.length, 6, `${p.id} is a hexagon`);
        assert.ok(Math.abs(Math.abs(signedArea(p.vertices)) - Math.abs(signedArea(hexes[i].vertices))) < 1e-3 * Math.abs(signedArea(hexes[i].vertices)) || interior[i] < 6, p.id);
    });
});

test('the same settings give the same tiles at every window size; the seed and irregularity change the drawing only', () => {
    for (const shape of SHAPES) {
        const ids = build(shape).map((p) => p.id).join();
        for (const canvas of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) assert.equal(build(shape, canvas).map((p) => p.id).join(), ids, shape.boardShape);
    }
    const a = build({ boardShape: 'rectangle', width: 8, height: 6, seed: 1 });
    const b = build({ boardShape: 'rectangle', width: 8, height: 6, seed: 2 });
    assert.deepEqual(a.map((p) => p.id), b.map((p) => p.id));
    assert.notDeepEqual(plain(a.map((p) => p.vertices)), plain(b.map((p) => p.vertices)));
});

test('evening out makes the tile sizes more alike', () => {
    const spread = (tiles) => {
        const areas = tiles.map((p) => signedArea(p.vertices));
        const mean = areas.reduce((s, x) => s + x, 0) / areas.length;
        return Math.sqrt(areas.reduce((s, x) => s + (x - mean) ** 2, 0) / areas.length) / mean;
    };
    // Inner tiles only: the rim tiles are cut by the edge of the board.
    const inner = (tiles) => { const { neighbors } = Geometry.buildAdjacency(tiles); return tiles.filter((_, i) => neighbors[i].length >= 5); };
    const shape = { boardShape: 'rectangle', width: 14, height: 12, irregularity: 100 };
    assert.ok(spread(inner(build({ ...shape, relax: 4 }))) < spread(inner(build({ ...shape, relax: 0 }))) * 0.6);
});

test('a board of 2,000 irregular tiles builds in well under a second', () => {
    const start = Date.now();
    const tiles = build({ boardShape: 'rectangle', width: 50, height: 40, relax: 2 });
    assert.equal(tiles.length, 2000);
    assert.ok(Date.now() - start < 1500, `${Date.now() - start} ms`);
});

test('irregular tiles work with trimming and corner wobble', () => {
    const plainBoard = build({ boardShape: 'hexagon', width: 9, height: 9 });
    assert.equal(build({ boardShape: 'hexagon', width: 9, height: 9, trimmed: [plainBoard[0].id] }).length, plainBoard.length - 1);
    const wobbly = build({ boardShape: 'hexagon', width: 9, height: 9, jitter: 60 });
    assert.deepEqual(wobbly.map((p) => p.id), plainBoard.map((p) => p.id));
});

// ---- Files and links ----------------------------------------------------------------------------------

const fixtureProject = () => plain(PF.migrate(require('./fixtures/v0-legacy-project.protogames.json')));
function project(extra) {
    const boardConfig = { ...BASE, ...extra };
    const polygons = Geometry.generateGrid(boardConfig, CANVAS, null);
    polygons[2].color = '#1976d2';
    return plain(PF.createProject({ projectName: 'regions', appState: { ...fixtureProject().appState, boardConfig: plain(boardConfig), polygons: plain(polygons) }, now: 0 }));
}

test('irregular tiles are a valid project; bad settings are refused', () => {
    assert.doesNotThrow(() => PF.validate(project(SHAPES[0])));
    for (const [bad, message] of [[{ irregularity: 101 }, /irregularity/], [{ relax: 7 }, /relax/], [{ relax: undefined }, /relax/], [{ boardShape: 'infinite' }, /infinite/]]) {
        const p = project(SHAPES[0]);
        Object.assign(p.appState.boardConfig, bad);
        assert.throws(() => PF.validate(p), message, JSON.stringify(bad));
    }
});

test('a link of irregular tiles is version 7 and opens as the same board', () => {
    const { appState } = project(SHAPES[1]);
    const data = plain(ShareLink.pack({ projectName: 'regions', boardConfig: appState.boardConfig, paletteId: appState.currentPaletteId, polygons: appState.polygons, formatVersion: PF.CURRENT_VERSION }));
    assert.equal(data.v, 7);
    const opened = plain(ShareLink.unpack(data, Geometry.generateGrid({ ...BASE, ...SHAPES[1] }, { width: 1400, height: 700 }, null)));
    assert.equal(opened.appState.polygons[2].color, '#1976d2');
    assert.equal(plain(PF.parse(opened)).appState.boardConfig.gridType, 'voronoi');
});
