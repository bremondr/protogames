'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, GEOMETRY_SCRIPTS, plain } = require('./support/load');

const app = loadApp(GEOMETRY_SCRIPTS);
const { Geometry } = app.context;
const Random = app.context.GeometryRandom;
const CANVAS = { width: 800, height: 700 };
const random = (extra = {}) => ({
    gridType: 'hexagon', orientation: 'pointy-top', boardShape: 'random', width: 30, height: 30, radius: 5, size: 10,
    triangleOrientation: 'point-up', center: 'tile', generator: 2, seed: 1, randomMap: 'island', roughness: 60, land: 50,
    lakeMode: 'hole', ...extra
});
const build = (extra, canvas = CANVAS, colors = null) => Geometry.generateGrid(random(extra), canvas, colors);
const ids = (tiles) => tiles.map((p) => p.id).join(',');
const GRIDS = [['hexagon', 'pointy-top'], ['hexagon', 'flat-top'], ['square', 'pointy-top'], ['triangle', 'pointy-top']];

// Tile counts of the current generator. A change here changes saved boards: it needs a new generator version.
const GOLDEN = [
    ['hexagon', 'pointy-top', 'island', 1, 542],
    ['hexagon', 'pointy-top', 'island', 4242, 448],
    ['hexagon', 'pointy-top', 'archipelago', 1, 318],
    ['hexagon', 'pointy-top', 'archipelago', 4242, 414],
    ['hexagon', 'pointy-top', 'lakes', 1, 396],
    ['hexagon', 'pointy-top', 'lakes', 4242, 416],
    ['hexagon', 'flat-top', 'island', 1, 411],
    ['hexagon', 'flat-top', 'island', 4242, 343],
    ['hexagon', 'flat-top', 'archipelago', 1, 232],
    ['hexagon', 'flat-top', 'archipelago', 4242, 299],
    ['hexagon', 'flat-top', 'lakes', 1, 284],
    ['hexagon', 'flat-top', 'lakes', 4242, 312],
    ['square', 'pointy-top', 'island', 1, 466],
    ['square', 'pointy-top', 'island', 4242, 384],
    ['square', 'pointy-top', 'archipelago', 1, 263],
    ['square', 'pointy-top', 'archipelago', 4242, 344],
    ['square', 'pointy-top', 'lakes', 1, 340],
    ['square', 'pointy-top', 'lakes', 4242, 357],
    ['triangle', 'pointy-top', 'island', 1, 297],
    ['triangle', 'pointy-top', 'island', 4242, 248],
    ['triangle', 'pointy-top', 'archipelago', 1, 168],
    ['triangle', 'pointy-top', 'archipelago', 4242, 213],
    ['triangle', 'pointy-top', 'lakes', 1, 208],
    ['triangle', 'pointy-top', 'lakes', 4242, 230]
];

test('golden tile counts: the same seed and settings always give the same board', () => {
    for (const [gridType, orientation, randomMap, seed, count] of GOLDEN) {
        assert.equal(build({ gridType, orientation, randomMap, seed }).length, count, `${gridType} ${orientation} ${randomMap} seed ${seed}`);
    }
});

test('the board does not depend on the canvas: the same ids at every window size', () => {
    for (const [gridType, orientation] of GRIDS) for (const randomMap of Random.MAPS) {
        const a = build({ gridType, orientation, randomMap, seed: 99 });
        for (const canvas of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }, { width: 333, height: 1001 }]) {
            assert.equal(ids(build({ gridType, orientation, randomMap, seed: 99 }, canvas)), ids(a), `${gridType} ${randomMap} at ${canvas.width}x${canvas.height}`);
        }
    }
});

test('another seed gives another board; tiles keep the ids of the rectangle they are cut from', () => {
    for (const [gridType, orientation] of GRIDS) {
        const rect = Geometry.generateGrid({ ...random({ gridType, orientation }), boardShape: 'rectangle', height: Random.rowsFor(gridType, orientation, 30) }, CANVAS, null);
        const all = new Set(rect.map((p) => p.id));
        const a = build({ gridType, orientation, seed: 1 });
        const b = build({ gridType, orientation, seed: 2 });
        assert.notEqual(ids(a), ids(b), gridType);
        for (const p of [...a, ...b]) assert.ok(all.has(p.id), `${gridType}: ${p.id} is a rectangle tile`);
        assert.equal(new Set(a.map((p) => p.id)).size, a.length, 'ids are unique');
    }
});

test('an island is one connected piece; an archipelago has no piece smaller than three tiles', () => {
    for (const [gridType, orientation] of GRIDS) for (const seed of [1, 2, 3, 4, 5]) {
        const island = build({ gridType, orientation, seed });
        assert.equal(Geometry.floodFill(Geometry.buildAdjacency(island), island[0].id, () => true).length, island.length, `${gridType} seed ${seed}`);
        const arch = build({ gridType, orientation, seed, randomMap: 'archipelago' });
        const adjacency = Geometry.buildAdjacency(arch);
        const seen = new Set();
        for (const p of arch) {
            if (seen.has(p.id)) continue;
            const piece = Geometry.floodFill(adjacency, p.id, () => true);
            piece.forEach((id) => seen.add(id));
            assert.ok(piece.length >= 3, `${gridType} seed ${seed}: piece of ${piece.length}`);
        }
    }
});

test('lakes: holes are cut out; water lakes stay and a new board paints them with the palette water', () => {
    const plainIsland = build({ randomMap: 'lakes', seed: 7 });
    const water = build({ randomMap: 'lakes', seed: 7, lakeMode: 'water' });
    assert.ok(water.length > plainIsland.length, 'water mode keeps the lake tiles');
    const holeIds = new Set(plainIsland.map((p) => p.id));
    const lakes = water.filter((p) => !holeIds.has(p.id));
    const landscapeWater = app.run("Config.COLOR_PALETTES.find((p) => p.id === 'landscape').colors.find((c) => c.label === 'Water').hex");
    assert.ok(lakes.every((p) => p.color === landscapeWater), 'every lake is water');
    // A lake is inside the island: every tile around it is on the board.
    const adjacency = Geometry.buildAdjacency(water);
    const rows = Random.rowsFor('hexagon', 'pointy-top', 30);
    for (const lake of lakes) {
        const [, row, col] = lake.id.split('_').map(Number);
        assert.ok(row > 0 && col > 0 && row < rows - 1 && col < 29, `${lake.id} is not on the rim`);
        assert.equal(adjacency.neighbors[adjacency.index.get(lake.id)].length, 6, `${lake.id} is surrounded`);
    }
    // A regenerated board (a colour map from the board on screen) keeps the colours it has: an erased lake stays erased.
    const blank = app.run('Config.DEFAULT_FILL');
    const again = build({ randomMap: 'lakes', seed: 7, lakeMode: 'water' }, CANVAS, new Map(water.map((p) => [p.id, blank])));
    assert.ok(again.every((p) => p.color === blank));
});

test('settings are kept inside their limits, and a board is never empty', () => {
    assert.deepEqual(plain(Random.normalize({ seed: -5, roughness: 900, land: '30', width: 2, randomMap: 'moon', lakeMode: 'lava' })), {
        randomMap: 'island', seed: 0, roughness: 100, land: 30, lakeMode: 'hole', width: 4
    });
    for (const randomMap of Random.MAPS) {
        assert.ok(build({ randomMap, land: 0, roughness: 100 }).length >= 1, `${randomMap} with no land`);
        assert.ok(build({ randomMap, land: 100, roughness: 0 }).length > 0);
        assert.ok(build({ randomMap, width: 4 }).length >= 1);
        assert.ok(build({ randomMap, width: 80 }).length > 0);
    }
});

test('more land gives a bigger island, and the stored height follows the width', () => {
    assert.ok(build({ land: 80 }).length > build({ land: 20 }).length);
    const config = random({ width: 20 });
    Geometry.generateGrid(config, CANVAS, null);
    assert.equal(config.height, Random.rowsFor('hexagon', 'pointy-top', 20));
    assert.equal(Random.rowsFor('square', 'pointy-top', 20), 20);
});

// ---- Project files and share links ----------------------------------------------------------

const full = loadApp([...GEOMETRY_SCRIPTS, 'app/js/projectFormat.js', 'app/js/shareLink.js'], {
    btoa, atob, TextEncoder, TextDecoder, CompressionStream, DecompressionStream, Response, Blob
});
const PF = full.run('ProjectFormat');
const ShareLink = full.run('ShareLink');
const fixtureProject = () => plain(PF.migrate(require('./fixtures/v0-legacy-project.protogames.json')));

function randomProject(extra = {}) {
    const base = fixtureProject();
    const boardConfig = random(extra);
    const polygons = full.context.Geometry.generateGrid(boardConfig, CANVAS, null);
    polygons[3].color = '#1976d2';
    polygons[5].object = 'castle';
    return plain(PF.createProject({ projectName: 'isle', appState: { ...base.appState, boardConfig: plain(boardConfig), polygons: plain(polygons) }, now: 0 }));
}

test('a random board is a current project file: it validates and survives parse unchanged', () => {
    const project = randomProject({ randomMap: 'lakes', lakeMode: 'water' });
    assert.equal(project.version, PF.CURRENT_VERSION);
    assert.equal(PF.CURRENT_VERSION, 10);
    assert.doesNotThrow(() => PF.validate(project));
    const loaded = plain(PF.parse(JSON.stringify(project)));
    assert.equal(loaded.appState.boardConfig.boardShape, 'random');
    assert.equal(loaded.appState.boardConfig.seed, 1);
    assert.equal(loaded.appState.polygons.length, project.appState.polygons.length);
});

test('random settings outside their limits are refused with a message that names the setting', () => {
    for (const bad of [{ seed: -1 }, { seed: 1000000 }, { seed: 1.5 }, { roughness: 101 }, { land: -1 }, { width: 3 }, { width: 81 }, { randomMap: 'moon' }, { lakeMode: 'lava' }]) {
        const [key] = Object.keys(bad);
        const project = randomProject();
        Object.assign(project.appState.boardConfig, bad);
        assert.throws(() => PF.validate(project), (e) => e.name === 'ProjectFormatError' && new RegExp(key === 'randomMap' ? 'map' : key === 'lakeMode' ? 'lakes' : key).test(e.message), JSON.stringify(bad));
    }
    const missing = randomProject();
    delete missing.appState.boardConfig.seed;
    assert.throws(() => PF.validate(missing), /seed/);
});

test('v9 to v10 changes nothing but the version', () => {
    const v9 = fixtureProject();
    v9.version = 9;
    const next = plain(PF.MIGRATIONS[9](v9));
    assert.equal(next.version, 10);
    assert.deepEqual({ ...next, version: 9 }, v9);
});

test('a link of a random board is version 7 and comes back as the same board; an older version is refused', () => {
    const { appState } = randomProject({ seed: 31337, randomMap: 'archipelago' });
    const data = plain(ShareLink.pack({ projectName: 'isle', boardConfig: appState.boardConfig, paletteId: appState.currentPaletteId, polygons: appState.polygons, formatVersion: PF.CURRENT_VERSION }));
    assert.equal(data.v, 7);
    const blank = full.context.Geometry.generateGrid(random({ seed: 31337, randomMap: 'archipelago' }), { width: 1200, height: 900 }, null);
    const opened = plain(ShareLink.unpack(data, blank));
    assert.equal(opened.appState.polygons[3].color, '#1976d2');
    assert.equal(opened.appState.polygons[5].object, 'castle');
    assert.equal(plain(PF.parse(opened)).appState.boardConfig.seed, 31337);
    data.v = 6;
    assert.throws(() => ShareLink.unpack(data, blank), /Unrecognised link/);
});
