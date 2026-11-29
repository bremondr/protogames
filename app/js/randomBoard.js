/**
 * PROTOGAMES RANDOM BOARD (controls)
 * --------------------------------------------------------------
 * Board shape "random": a rectangle of the chosen tile shape cut to an outline that a seed generates (the tiles are
 * built in geometry/random.js). This file is the panel part: the map, lakes, size, roughness, land and seed fields
 * that take the place of the size fields while the shape is chosen, and the New seed button.
 *
 * The settings live in boardConfig (randomMap, seed, roughness, land, lakeMode, width; height follows from width).
 * The seed field (#seedField) is shared with irregular tiles.
 * The board centre does not apply. Triangles are cut from the plain triangle rectangle, so their orientation
 * setting does not apply either.
 *
 * Hooks in by wrapping UI.getBoardConfig and UI.updateBoardControls, like the country and radial boards. Loaded after ui.js.
 */
const RandomBoard = (() => {
    const LIMITS = GeometryRandom.LIMITS;
    const $ = (id) => document.getElementById(id);
    // Fields of the plain panel that mean nothing here; the panel's own logic shows or hides them for the other shapes.
    const HIDDEN_FIELDS = ['triangleOrientationField', 'centerField', 'radiusField', 'sizeField', 'rectangularFields'];
    const HINTS = {
        island: 'One landmass; only its largest piece is kept, so the board is always connected.',
        archipelago: 'Several islands; pieces smaller than three tiles are dropped.',
        lakes: 'An island with lakes inside it.'
    };
    const isRandom = () => document.querySelector('select[name="boardOutline"]')?.value === 'random';

    function readNumber(id, key) {
        const { min, max, fallback } = LIMITS[key];
        const n = Math.round(Number($(id)?.value));
        const value = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
        if ($(id) && String($(id).value) !== String(value)) $(id).value = value;
        return value;
    }

    const pressed = (groupId) => $(groupId)?.querySelector('[aria-pressed="true"]')?.dataset.value;

    function setPressed(groupId, value) {
        $(groupId)?.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
    }

    function readSettings() {
        return GeometryRandom.normalize({
            randomMap: pressed('randomMap'),
            lakeMode: pressed('randomLakeMode'),
            width: readNumber('randomAcross', 'width'),
            roughness: readNumber('randomRoughness', 'roughness'),
            land: readNumber('randomLand', 'land'),
            seed: readNumber('randomSeed', 'seed')
        });
    }

    function showValues() {
        if ($('randomRoughnessValue')) $('randomRoughnessValue').textContent = `${$('randomRoughness').value}%`;
        if ($('randomLandValue')) $('randomLandValue').textContent = `${$('randomLand').value}%`;
        const map = pressed('randomMap') || 'island';
        if ($('randomMapHint')) $('randomMapHint').textContent = HINTS[map];
        $('randomLakeField')?.classList.toggle('hidden', map !== 'lakes');
    }

    function applyVisibility() {
        const random = isRandom();
        $('randomFields')?.classList.toggle('hidden', !random);
        // The seed field serves irregular tiles too (voronoiBoard.js applies the same rule).
        $('seedField')?.classList.toggle('hidden', !(random || document.querySelector('select[name="gridType"]')?.value === 'voronoi'));
        if (random) HIDDEN_FIELDS.forEach((id) => $(id)?.classList.add('hidden'));
        showValues();
    }

    function wrapUI() {
        const originalGet = UI.getBoardConfig;
        UI.getBoardConfig = function () {
            const config = originalGet.apply(this, arguments);
            if (!config || config.boardShape !== 'random') return config;
            const settings = readSettings();
            return {
                ...config,
                ...settings,
                center: 'tile',
                triangleOrientation: Config.DEFAULT_BOARD_CONFIG.triangleOrientation,
                height: GeometryRandom.rowsFor(config.gridType, config.orientation, settings.width)
            };
        };
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function (config) {
            originalUpdate.apply(this, arguments);
            if (config && config.boardShape === 'random') {
                const s = GeometryRandom.normalize(config);
                setPressed('randomMap', s.randomMap);
                setPressed('randomLakeMode', s.lakeMode);
                if ($('randomAcross')) $('randomAcross').value = String(s.width);
                if ($('randomRoughness')) $('randomRoughness').value = String(s.roughness);
                if ($('randomLand')) $('randomLand').value = String(s.land);
                if ($('randomSeed')) $('randomSeed').value = String(s.seed);
            }
            applyVisibility();
        };
    }

    /** A new seed, then the board is generated with it (the usual "replace your board?" question comes first). */
    function newSeed() {
        if ($('randomSeed')) $('randomSeed').value = String(Math.floor(Math.random() * (LIMITS.seed.max + 1)));
        document.querySelector('[data-action="generate-board"]')?.click();
    }

    function init() {
        wrapUI();
        for (const groupId of ['randomMap', 'randomLakeMode']) {
            $(groupId)?.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
                setPressed(groupId, b.dataset.value);
                showValues();
            }));
        }
        $('randomRoughness')?.addEventListener('input', showValues);
        $('randomLand')?.addEventListener('input', showValues);
        $('randomNewSeed')?.addEventListener('click', newSeed);
        // A new board of this shape starts from a seed of its own rather than the same one every time.
        if ($('randomSeed')) $('randomSeed').value = String(Math.floor(Math.random() * (LIMITS.seed.max + 1)));
        // After UI's own handler, which would otherwise show the fields of the plain panel.
        document.querySelector('select[name="boardOutline"]')?.addEventListener('change', () => setTimeout(applyVisibility, 0));
        document.querySelector('select[name="gridType"]')?.addEventListener('change', () => setTimeout(applyVisibility, 0));
        applyVisibility();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { readSettings, applyVisibility };
})();
