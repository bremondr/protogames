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
const CANVAS = { width: 800, height: 700 };
const BASE = { gridType: 'hexagon', orientation: 'pointy-top', radius: 5, size: 10, triangleOrientation: 'point-up', center: 'tile', generator: 2 };
const rect = (extra = {}) => ({ ...BASE, boardShape: 'rectangle', width: 6, height: 5, ...extra });
const random = (extra = {}) => ({ ...BASE, boardShape: 'random', width: 20, height: 20, seed: 5, randomMap: 'island', roughness: 60, land: 50, lakeMode: 'hole', ...extra });
const ids = (tiles) => tiles.map((p) => p.id);

test('trimmed tiles are left out of every board shape that is built', () => {
    for (const config of [rect(), { ...BASE, boardShape: 'hexagon', width: 11, height: 11 }, { ...BASE, boardShape: 'circle', width: 11, height: 11 }, { ...BASE, gridType: 'triangle', boardShape: 'triangle', width: 10, height: 10 }, random()]) {
        const whole = Geometry.generateGrid(config, CANVAS, null);
        const cut = ids(whole).slice(2, 5);
        const trimmed = Geometry.generateGrid({ ...config, trimmed: cut }, CANVAS, null);
        assert.equal(trimmed.length, whole.length - 3, config.boardShape);
        assert.deepEqual(plain(ids(trimmed)), plain(ids(whole).filter((id) => !cut.includes(id))), 'the order of the others is kept');
    }
});

test('unknown ids are ignored and a board is never trimmed to nothing', () => {
    const whole = Geometry.generateGrid(rect(), CANVAS, null);
    assert.equal(Geometry.generateGrid(rect({ trimmed: ['nope', 'hex_99_99'] }), CANVAS, null).length, whole.length);
    assert.equal(Geometry.generateGrid(rect({ trimmed: ids(whole) }), CANVAS, null).length, whole.length);
});

test('a random board brings back restored tiles from outside its outline', () => {
    const island = Geometry.generateGrid(random(), CANVAS, null);
    const corner = 'hex_0_0';
    assert.ok(!ids(island).includes(corner), 'the corner of the rectangle is sea');
    const back = Geometry.generateGrid(random({ restored: [corner] }), CANVAS, null);
    assert.equal(back.length, island.length + 1);
    assert.ok(ids(back).includes(corner));
});

// ---- Files and links ----------------------------------------------------------------------------------

const fixtureProject = () => plain(PF.migrate(require('./fixtures/v0-legacy-project.protogames.json')));
function project(boardConfig) {
    const base = fixtureProject();
    const polygons = Geometry.generateGrid(boardConfig, CANVAS, null);
    polygons[1].color = '#1976d2';
    return plain(PF.createProject({ projectName: 'cut', appState: { ...base.appState, boardConfig: plain(boardConfig), polygons: plain(polygons) }, now: 0 }));
}

test('trimmed and restored lists are checked in project files', () => {
    assert.doesNotThrow(() => PF.validate(project(rect({ trimmed: ['hex_0_0'] }))));
    assert.doesNotThrow(() => PF.validate(project(random({ trimmed: ['hex_9_9'], restored: ['hex_0_0'] }))));
    const bad = [
        [rect({ trimmed: 'hex_0_0' }), /trimmed/],
        [rect({ trimmed: [3] }), /trimmed/],
        [rect({ trimmed: [''] }), /trimmed/],
        [rect({ trimmed: Array.from({ length: 5001 }, (_, i) => `x${i}`) }), /trimmed/],
        [rect({ restored: ['hex_0_0'] }), /restored/]
    ];
    for (const [config, message] of bad) {
        const p = project(rect());
        p.appState.boardConfig = plain(config);
        assert.throws(() => PF.validate(p), message);
    }
});

test('a link of a trimmed board is version 7 and opens as the same trimmed board; an older version is refused', () => {
    const config = rect({ trimmed: ['hex_0_0', 'hex_2_3'] });
    const { appState } = project(config);
    const data = plain(ShareLink.pack({ projectName: 'cut', boardConfig: appState.boardConfig, paletteId: appState.currentPaletteId, polygons: appState.polygons, formatVersion: PF.CURRENT_VERSION }));
    assert.equal(data.v, 7);
    assert.deepEqual(data.c.trimmed, ['hex_0_0', 'hex_2_3']);
    const blank = Geometry.generateGrid(config, { width: 1300, height: 900 }, null);
    const opened = plain(ShareLink.unpack(data, blank));
    assert.equal(opened.appState.polygons.length, 28);
    assert.equal(opened.appState.polygons[1].color, '#1976d2');
    assert.deepEqual(plain(PF.parse(opened)).appState.boardConfig.trimmed, ['hex_0_0', 'hex_2_3']);
    data.v = 6;
    assert.throws(() => ShareLink.unpack(data, blank), /Unrecognised link/);
    data.v = 7;
    data.c.trimmed = [1, 2];
    assert.throws(() => ShareLink.unpack(data, blank), /trimmed/);
});

test('an untrimmed rectangle link stays version 1', () => {
    const { appState } = project(rect());
    assert.equal(plain(ShareLink.pack({ projectName: 'cut', boardConfig: appState.boardConfig, paletteId: appState.currentPaletteId, polygons: appState.polygons, formatVersion: PF.CURRENT_VERSION })).v, 1);
});
