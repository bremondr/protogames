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
const BASE = { orientation: 'pointy-top', radius: 6, size: 8, triangleOrientation: 'point-up', center: 'tile', generator: 2, territorySeed: 4 };
const BOARDS = [
    { gridType: 'hexagon', boardShape: 'hexagon', width: 13, height: 13 },
    { gridType: 'hexagon', orientation: 'flat-top', boardShape: 'circle', width: 13, height: 13 },
    { gridType: 'square', boardShape: 'rectangle', width: 12, height: 10 },
    { gridType: 'triangle', boardShape: 'triangle', width: 10, height: 10 },
    { gridType: 'voronoi', boardShape: 'rectangle', width: 14, height: 12, seed: 2, irregularity: 80, relax: 2 },
    { gridType: 'hexagon', boardShape: 'random', width: 30, height: 30, seed: 5, randomMap: 'lakes', roughness: 60, land: 50, lakeMode: 'hole' },
    { gridType: 'hexagon', boardShape: 'radial', width: 11, height: 11, rings: 4, sectors: 8, hole: 1, sectorsGrow: true }
];
const build = (config, canvas = CANVAS) => Geometry.generateGrid({ ...BASE, ...config }, canvas, null);
const area = (vs) => Math.abs(vs.reduce((s, v, i) => { const w = vs[(i + 1) % vs.length]; return s + v.x * w.y - w.x * v.y; }, 0) / 2);
const totalArea = (tiles) => tiles.reduce((s, p) => s + area(p.vertices), 0);

test('territories cover exactly the tiles of the board, in one piece, with real neighbours', () => {
    for (const board of BOARDS) for (const territories of [3, 6, 10]) {
        const label = `${board.gridType} ${board.boardShape} ${territories}`;
        const cells = build(board);
        const groups = build({ ...board, territories });
        assert.ok(groups.length < cells.length && groups.length >= 1, label);
        // Corners closer than 1/32 of an edge are welded into one (tiny Voronoi edges), so allow a hair of difference.
        assert.ok(Math.abs(totalArea(groups) - totalArea(cells)) < totalArea(cells) * 1e-4, `${label}: same area`);
        assert.ok(groups.every((p) => p.type === 'territory' && p.id.startsWith('ter_')), label);
        assert.ok(groups.every((p) => p.vertices.length >= 3 && p.vertices.length <= 64), `${label}: at most 64 corners`);
        const adjacency = Geometry.buildAdjacency(groups);
        const cellsOnePiece = Geometry.floodFill(Geometry.buildAdjacency(cells), cells[0].id, () => true).length === cells.length;
        if (cellsOnePiece) assert.equal(Geometry.floodFill(adjacency, groups[0].id, () => true).length, groups.length, `${label}: one piece`);
        if (groups.length > 1 && cellsOnePiece) assert.ok(adjacency.neighbors.every((n) => n.length > 0), `${label}: every territory has a neighbour`);
        // A territory's id names one of its own cells, and its centre lies inside it.
        for (const p of groups) assert.ok(Geometry.isPointInPolygon(p.center, p.vertices), `${label}: ${p.id} centre inside`);
    }
});

test('the inner cell edges are drawn but never saved', () => {
    const groups = build({ ...BOARDS[0], territories: 6 });
    const inner = groups.reduce((s, p) => s + p.innerEdges.length, 0);
    const cells = build(BOARDS[0]);
    const shared = Geometry.buildAdjacency(cells).neighbors.reduce((s, n) => s + n.length, 0) / 2;
    const between = Geometry.buildAdjacency(groups).neighbors.length;
    assert.ok(inner > 0 && inner < shared, 'some cell edges are inside territories');
    assert.ok(between > 0);
    assert.equal(JSON.stringify(groups[0]).includes('innerEdges'), false, 'not in JSON');
});

test('the grouping does not depend on the canvas; territorySeed regroups the same tiles', () => {
    for (const board of BOARDS) {
        const ids = build({ ...board, territories: 6 }).map((p) => p.id).join();
        for (const canvas of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) assert.equal(build({ ...board, territories: 6 }, canvas).map((p) => p.id).join(), ids, board.boardShape);
    }
    const a = build({ ...BOARDS[0], territories: 6, territorySeed: 1 });
    const b = build({ ...BOARDS[0], territories: 6, territorySeed: 2 });
    assert.notEqual(a.map((p) => p.id).join(), b.map((p) => p.id).join());
    assert.ok(Math.abs(totalArea(a) - totalArea(b)) < 1e-6 * totalArea(a));
});

test('bigger territories mean fewer of them; no territory lies inside another', () => {
    const counts = [3, 6, 10].map((territories) => build({ ...BOARDS[0], territories }).length);
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2], JSON.stringify(counts));
    for (const board of BOARDS.slice(0, 5)) {
        const groups = build({ ...board, territories: 3 });
        const { neighbors } = Geometry.buildAdjacency(groups);
        groups.forEach((p, i) => {
            if (neighbors[i].length !== 1) return;
            const cellsOf = build(board).filter((c) => Geometry.isPointInPolygon(c.center, p.vertices));
            const cellAdj = Geometry.buildAdjacency(build(board));
            const allCells = build(board);
            const touchesRim = cellsOf.some((c) => cellAdj.neighbors[allCells.findIndex((x) => x.id === c.id)].length < (board.gridType === 'square' ? 4 : board.gridType === 'triangle' ? 3 : 5));
            assert.ok(touchesRim, `${board.boardShape}: ${p.id} enclosed by one territory`);
        });
    }
});

test('trimming comes before grouping, and paint follows territory ids', () => {
    const cells = build(BOARDS[2]);
    const trimmed = build({ ...BOARDS[2], territories: 6, trimmed: [cells[0].id, cells[1].id] });
    assert.ok(Math.abs(totalArea(trimmed) - (totalArea(cells) - area(cells[0].vertices) - area(cells[1].vertices))) < 1e-6 * totalArea(cells));
    const groups = build({ ...BOARDS[2], territories: 6 });
    const painted = Geometry.generateGrid({ ...BASE, ...BOARDS[2], territories: 6 }, CANVAS, new Map([[groups[2].id, '#123456']]));
    assert.equal(painted[2].color, '#123456');
});

// ---- Files and links ----------------------------------------------------------------------------------

const fixtureProject = () => plain(PF.migrate(require('./fixtures/v0-legacy-project.protogames.json')));
function project(extra) {
    const boardConfig = { ...BASE, ...extra };
    const polygons = Geometry.generateGrid(boardConfig, CANVAS, null);
    polygons[1].color = '#1976d2';
    return plain(PF.createProject({ projectName: 'areas', appState: { ...fixtureProject().appState, boardConfig: plain(boardConfig), polygons: plain(polygons) }, now: 0 }));
}

test('territories are a valid project; bad settings are refused', () => {
    assert.doesNotThrow(() => PF.validate(project({ ...BOARDS[4], territories: 10 })));
    for (const [bad, message] of [[{ territories: 1 }, /territories/], [{ territories: 21 }, /territories/], [{ territories: 2.5 }, /territories/], [{ territorySeed: -1 }, /territorySeed/]]) {
        const p = project({ ...BOARDS[0], territories: 6 });
        Object.assign(p.appState.boardConfig, bad);
        assert.throws(() => PF.validate(p), message, JSON.stringify(bad));
    }
});

test('a link of a board with territories is version 7 and opens as the same board', () => {
    const { appState } = project({ ...BOARDS[0], territories: 6 });
    const data = plain(ShareLink.pack({ projectName: 'areas', boardConfig: appState.boardConfig, paletteId: appState.currentPaletteId, polygons: appState.polygons, formatVersion: PF.CURRENT_VERSION }));
    assert.equal(data.v, 7);
    const opened = plain(ShareLink.unpack(data, Geometry.generateGrid({ ...BASE, ...BOARDS[0], territories: 6 }, { width: 1200, height: 700 }, null)));
    assert.equal(opened.appState.polygons[1].color, '#1976d2');
    assert.equal(plain(PF.parse(opened)).appState.boardConfig.territories, 6);
});
