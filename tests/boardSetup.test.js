'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, GEOMETRY_SCRIPTS, plain } = require('./support/load');

// The panel modules register DOMContentLoaded handlers when they load; nothing else of the page is touched.
const documentStub = { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const state = { boardConfig: {} };
const app = loadApp([...GEOMETRY_SCRIPTS, 'app/js/tilePicker.js', 'app/js/setupSections.js', 'app/js/trimBoard.js'], {
    document: documentStub,
    AppState: { getState: () => state }
});
const TilePicker = app.run('TilePicker');
const SetupSections = app.run('SetupSections');
const TrimBoard = app.run('TrimBoard');

test('the tile picker has one entry per tile shape and orientation, and reads them back from the settings', () => {
    assert.deepEqual(plain(TilePicker.TILES.map((t) => t.value)), ['hex-pointy', 'hex-flat', 'square', 'tri-up', 'tri-down', 'irregular']);
    for (const tile of TilePicker.TILES) {
        const config = { gridType: tile.set.gridType, orientation: tile.set.gridOrientation || 'pointy-top', triangleOrientation: tile.set.triangleOrientation || 'point-up' };
        assert.equal(TilePicker.valueOf(config), tile.value, tile.value);
    }
    assert.equal(TilePicker.valueOf({ gridType: 'voronoi', orientation: 'flat-top' }), 'irregular');
    assert.equal(TilePicker.valueOf({}), 'hex-pointy', 'an old board without settings is pointy hexagons');
});

test('the closed sections say what the board is made of', () => {
    const board = (c) => SetupSections.boardSummary({ gridType: 'hexagon', radius: 5, size: 10, width: 20, height: 12, ...c });
    assert.equal(board({ boardShape: 'hexagon' }), 'Hexagon, 6 layers');
    assert.equal(board({ boardShape: 'circle', gridType: 'triangle', radius: 4 }), 'Circle, 4 layers');
    assert.equal(board({ boardShape: 'rectangle' }), 'Rectangle, 20 × 12');
    assert.equal(board({ boardShape: 'triangle' }), 'Triangle, 10 per side');
    assert.equal(board({ boardShape: 'random', randomMap: 'lakes', width: 24 }), 'Island with lakes, 24 across');
    assert.equal(board({ boardShape: 'country', country: 'Czechia', width: 24 }), 'Czechia, 24 across');
    assert.equal(board({ boardShape: 'radial', rings: 4 }), 'Radial, 4 rings');
    assert.equal(SetupSections.extrasSummary({}), 'none');
    assert.equal(SetupSections.extrasSummary({ territories: 6, jitter: 40 }), 'Territories of 6, wobble 40%');
    assert.equal(SetupSections.extrasSummary({ jitter: 15 }), 'Wobble 15%');
});

test('trimming a patch of tiles and bringing tiles back updates both lists (an empty list is left out)', () => {
    state.boardConfig = { boardShape: 'random', trimmed: ['hex_1_1'], restored: ['hex_0_0'] };
    assert.deepEqual(plain(TrimBoard.toggled(['hex_2_2', 'hex_0_0', 'hex_3_3'], true)), { trimmed: ['hex_1_1', 'hex_2_2', 'hex_3_3'] },
        'a restored tile that is removed again just stops being restored');
    assert.deepEqual(plain(TrimBoard.toggled(['hex_1_1', 'hex_9_9'], false)), { restored: ['hex_0_0', 'hex_9_9'] },
        'a trimmed tile comes back; a tile the outline cut away is restored');
    state.boardConfig = { boardShape: 'rectangle' };
    assert.deepEqual(plain(TrimBoard.toggled(['hex_9_9'], false)), {}, 'only random boards restore tiles');
});
