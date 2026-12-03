'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, plain } = require('./support/load');
const { makeStorage, makeUI } = require('./support/fakes');

/** A canvas that turns whatever is drawn on it into a recognisable data: URL. */
function fakeCanvas() {
    let drawn = null;
    return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (img) => { drawn = img; } }),
        toDataURL() { return `data:image/png;base64,KEPT-${drawn && drawn.src}-${this.width}x${this.height}`; }
    };
}

function fresh(stored, extra = {}) {
    const storage = makeStorage(stored ? { protogames_custom_themes: JSON.stringify(stored) } : {});
    const ui = makeUI();
    class FileReader {
        readAsText(file) { setTimeout(() => { this.result = file.text; this.onload(); }); }
    }
    const app = loadApp(['app/js/config.js', 'app/js/viewMath.js', 'app/js/state.js', 'app/js/themeManager.js'], {
        localStorage: storage,
        FileReader,
        window: { dispatchEvent() {} },
        CustomEvent: class {},
        document: { getElementById: () => null, createElement: () => fakeCanvas() },
        Textures: { registerImage() {}, unregister() {}, resetLabels() {}, dataUrlFor: () => null },
        Objects: { registerSet() {}, removeSet() {}, themes: () => [], list: () => [] },
        UI: Object.assign(ui, { initializePaletteSelector() {}, renderColorPalette() {} }),
        Renderer: { renderBoard() {} },
        FileManager: { autoSaveToLocalStorage() {} },
        Utils: {},
        setTimeout,
        clearTimeout,
        ...extra
    });
    return { app, storage, ThemeManager: app.run('ThemeManager'), Config: app.run('Config') };
}

const themeFile = (tiles) => ({ name: 'theme.json', type: 'application/json', text: JSON.stringify({ type: 'protogames-tile-theme', name: 'Test', tiles }) });
const swatches = (env) => env.Config.COLOR_PALETTES.find((p) => p.custom).colors;

test('an imported theme keeps real hex colours, expands short ones and defaults a missing one', async () => {
    const env = fresh();
    await env.ThemeManager.importFiles('tiles', [themeFile([{ label: 'A', hex: '#4B5D3A' }, { label: 'B', hex: '#abc' }, { label: 'C' }])]);
    assert.deepEqual(plain(swatches(env).map((c) => c.hex)), ['#4b5d3a', '#aabbcc', '#cccccc']);
});

test('a theme with a colour that is not hex (a url(), markup, a name) is refused', async () => {
    for (const hex of ['url(https://example.com/track.png)', 'red', '#12345', '#ggg000', '"><img src=x>', 42, {}]) {
        const env = fresh();
        await assert.rejects(() => env.ThemeManager.importFiles('tiles', [themeFile([{ label: 'A', hex }])]), /invalid colour/, String(hex));
        assert.equal(env.Config.COLOR_PALETTES.some((p) => p.custom), false);
        assert.equal(env.storage.getItem('protogames_custom_themes'), null, 'nothing is stored');
    }
});

test('themes stored by an older version with bad colours are cleaned when restored', async () => {
    const env = fresh({ tiles: [{ id: 'custom-old', name: 'Old', tiles: [{ label: 'X', hex: 'url(https://example.com/x)' }, { label: 'Y', hex: '#ABCDEF' }] }], items: [] });
    await env.ThemeManager.init();
    assert.deepEqual(plain(swatches(env).map((c) => c.hex)), ['#cccccc', '#abcdef']);
});

test('a white or near-white tile is bumped down from the top of the range, never wrapped round to black', async () => {
    const env = fresh();
    // #ffffff is the board's own fill, so it is taken; the second and third tiles collide with it and each other.
    await env.ThemeManager.importFiles('tiles', [themeFile([
        { label: 'Snow', hex: '#ffffff' }, { label: 'Snow 2', hex: '#fff' }, { label: 'Almost', hex: '#fffffe' }, { label: 'Ink', hex: '#000000' }
    ])]);
    const hexes = plain(swatches(env).map((c) => c.hex));
    assert.equal(new Set(hexes).size, 4, 'all four stay distinct');
    assert.ok(!hexes.slice(0, 3).includes('#000000'), `none of the whites became black: ${hexes}`);
    hexes.slice(0, 3).forEach((hex) => assert.ok(parseInt(hex.slice(1), 16) > 0xfffff0, `${hex} is still near white`));
    assert.ok(hexes.includes('#000000'), 'black itself is kept');
});

// ---- Start-up: pictures must not hold anything back ------------------------------------------------------

/** An Image whose address answers (or never does): "hang" never loads, "gone" fails, anything else loads. */
class FakeImage {
    constructor() { this.width = 1024; this.height = 512; }
    set src(value) {
        FakeImage.requested.push(value);
        this._src = value;
        if (!value || /hang/.test(value)) return;
        setTimeout(() => (/gone/.test(value) ? this.onerror() : this.onload()), 1);
    }
    get src() { return this._src; }
}
FakeImage.requested = [];

const stored = (...images) => ({ tiles: [{ id: 'custom-slow', name: 'Slow', tiles: images.map((image, i) => ({ label: `T${i}`, hex: `#12345${i}`, image })) }], items: [] });

test('init puts a stored theme\'s palette in place at once and does not wait for its pictures', async () => {
    const registered = [];
    let renders = 0;
    const env = fresh(stored('https://host/hang/a.png', 'https://host/hang/b.png'), {
        Image: FakeImage,
        Textures: { registerImage: (hex) => registered.push(hex), unregister() {}, resetLabels() {}, dataUrlFor: () => null },
        Renderer: { renderBoard: () => { renders++; } }
    });
    const started = Date.now();
    const done = env.ThemeManager.init({ imageTimeoutMs: 40 });
    // Synchronously after the call: the palette exists, so a project that uses these colours opens as itself.
    assert.ok(env.Config.COLOR_PALETTES.some((p) => p.id === 'custom-slow'), 'the palette is registered before any picture');
    assert.deepEqual(registered, []);
    await done;
    assert.ok(Date.now() - started < 1000, 'both hanging pictures were given up on after the timeout, in parallel');
    assert.deepEqual(registered, [], 'no texture: the tiles keep their flat colour');
    assert.ok(env.Config.COLOR_PALETTES.some((p) => p.id === 'custom-slow'));
});

test('pictures that arrive are applied and the view is redrawn; a failed or hanging one does not stop the others', async () => {
    const registered = [];
    let renders = 0;
    let swatches = 0;
    const env = fresh(stored('https://host/ok.png', 'https://host/gone.png', 'https://host/hang.png', 'data:image/png;base64,AAAA'), {
        Image: FakeImage,
        Textures: { registerImage: (hex) => registered.push(hex), unregister() {}, resetLabels() {}, dataUrlFor: () => null },
        Renderer: { renderBoard: () => { renders++; } },
        UI: Object.assign(makeUI(), { initializePaletteSelector() {}, renderColorPalette: () => { swatches++; } })
    });
    await env.ThemeManager.init({ imageTimeoutMs: 40 });
    assert.deepEqual(registered.sort(), ['#123450', '#123453']);
    assert.ok(renders >= 2, 'the board was redrawn as pictures arrived');
    assert.ok(swatches >= 2, 'and so were the swatches');
});

// ---- Pictures given as web addresses are fetched once and kept (register: A3-L26) ------------------------

const remoteRequests = () => FakeImage.requested.filter((src) => /^https?:/.test(src));
const storedThemes = (env) => JSON.parse(env.storage.getItem('protogames_custom_themes'));

test('an imported web-address picture is fetched once and kept as a data: URL, so later starts never fetch it', async () => {
    FakeImage.requested = [];
    const env = fresh(null, { Image: FakeImage });
    const r = await env.ThemeManager.importFiles('tiles', [themeFile([{ label: 'A', hex: '#4b5d3a', image: 'https://host/ok.png' }])]);
    assert.equal(r.lost, 0);
    assert.deepEqual(remoteRequests(), ['https://host/ok.png'], 'one request, at import');
    const kept = storedThemes(env).tiles[0].tiles[0].image;
    assert.equal(kept, 'data:image/png;base64,KEPT-https://host/ok.png-256x128', 'kept as a data: URL, scaled to 256 px on its long side');

    FakeImage.requested = [];
    const next = fresh(storedThemes(env), { Image: FakeImage });
    await next.ThemeManager.init({ imageTimeoutMs: 40 });
    assert.deepEqual(remoteRequests(), [], 'a later start does not contact the server');
});

test('a web-address picture that cannot be fetched is left out at import and the import says so', async () => {
    FakeImage.requested = [];
    const env = fresh(null, { Image: FakeImage });
    const r = await env.ThemeManager.importFiles('tiles', [themeFile([{ label: 'A', hex: '#4b5d3a', image: 'https://host/gone.png' }, { label: 'B', hex: '#4b5d3b' }])]);
    assert.equal(r.lost, 1);
    assert.equal(r.count, 2, 'the tile itself is kept, as a flat colour');
    assert.equal(storedThemes(env).tiles[0].tiles[0].image, null);
    assert.match(env.ThemeManager.lostNote(r.lost), /1 picture .* could not be fetched .*cross-origin/);
    assert.equal(env.ThemeManager.lostNote(0), '');

    const items = fresh(null, { Image: FakeImage });
    const file = { name: 'set.json', type: 'application/json', text: JSON.stringify({ name: 'Set', items: [{ label: 'Gone', image: 'https://host/gone.png' }, { label: 'Ok', image: 'https://host/ok.png' }] }) };
    const ri = await items.ThemeManager.importFiles('items', [file]);
    assert.equal(ri.lost, 1);
    assert.deepEqual(plain(storedThemes(items).items[0].items.map((it) => it.label)), ['Ok'], 'an item without its picture is dropped');
});

test('a theme stored with web addresses by an older version is converted once at start; what cannot be fetched is dropped', async () => {
    FakeImage.requested = [];
    const old = {
        tiles: [{ id: 'custom-old', name: 'Old', tiles: [{ label: 'A', hex: '#123450', image: 'https://host/ok.png' }, { label: 'B', hex: '#123451', image: 'https://host/gone.png' }] }],
        items: [{ id: 'custom-set', name: 'Set', items: [{ id: 'custom-set:a', label: 'A', image: 'https://host/ok-item.png' }, { id: 'custom-set:b', label: 'B', image: 'https://host/gone-item.png' }] }]
    };
    const env = fresh(old, { Image: FakeImage });
    await env.ThemeManager.init({ imageTimeoutMs: 40 });
    const saved = storedThemes(env);
    assert.match(saved.tiles[0].tiles[0].image, /^data:image\/png;base64,KEPT-https:\/\/host\/ok\.png/);
    assert.equal(saved.tiles[0].tiles[1].image, null);
    assert.deepEqual(plain(saved.items[0].items.map((it) => it.id)), ['custom-set:a']);
    assert.ok(env.app.context.UI.notes.some((n) => /2 theme pictures .* could not be fetched/.test(n)), 'the person is told');

    FakeImage.requested = [];
    const next = fresh(saved, { Image: FakeImage });
    await next.ThemeManager.init({ imageTimeoutMs: 40 });
    assert.deepEqual(remoteRequests(), [], 'the next start contacts no server');
});

test('offline, a stored theme with web addresses is left as it is for a later start', async () => {
    FakeImage.requested = [];
    const old = { tiles: [{ id: 'custom-old', name: 'Old', tiles: [{ label: 'A', hex: '#123450', image: 'https://host/ok.png' }] }], items: [] };
    const env = fresh(old, { Image: FakeImage, navigator: { onLine: false } });
    await env.ThemeManager.init({ imageTimeoutMs: 40 });
    assert.equal(env.storage.getItem('protogames_custom_themes'), JSON.stringify(old), 'nothing rewritten or dropped');
});
