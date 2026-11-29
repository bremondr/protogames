/**
 * PROTOGAMES IRREGULAR TILES (controls)
 * --------------------------------------------------------------
 * Tile shape "voronoi" (shown as Irregular): the irregularity and even-out sliders, and the shared seed field, while
 * that tile shape is chosen. The cells are built in geometry/voronoi.js from the hexagon board of the chosen shape,
 * so the board shape fields (size, centre, orientation) apply as for hexagons.
 *
 * Settings in boardConfig: irregularity, relax, seed. Hooks in by wrapping UI.getBoardConfig and UI.updateBoardControls.
 * Loaded after randomBoard.js (which owns the seed field's controls).
 */
const VoronoiBoard = (() => {
    const LIMITS = GeometryVoronoi.LIMITS;
    const $ = (id) => document.getElementById(id);
    const isVoronoi = () => document.querySelector('select[name="gridType"]')?.value === 'voronoi';
    const isRandomShape = () => document.querySelector('select[name="boardOutline"]')?.value === 'random';

    function readNumber(id, key) {
        const { min, max, fallback } = key === 'seed' ? GeometryRandom.LIMITS.seed : LIMITS[key];
        const n = Math.round(Number($(id)?.value));
        const value = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
        if ($(id) && String($(id).value) !== String(value)) $(id).value = value;
        return value;
    }

    function showValues() {
        if ($('voronoiIrregularityValue')) $('voronoiIrregularityValue').textContent = `${$('voronoiIrregularity').value}%`;
        if ($('voronoiRelaxValue')) $('voronoiRelaxValue').textContent = $('voronoiRelax').value;
    }

    function applyVisibility() {
        $('voronoiFields')?.classList.toggle('hidden', !isVoronoi());
        $('seedField')?.classList.toggle('hidden', !(isVoronoi() || isRandomShape()));
        showValues();
    }

    function wrapUI() {
        const originalGet = UI.getBoardConfig;
        UI.getBoardConfig = function () {
            const config = originalGet.apply(this, arguments);
            if (!config || config.gridType !== 'voronoi') return config;
            return {
                ...config,
                irregularity: readNumber('voronoiIrregularity', 'irregularity'),
                relax: readNumber('voronoiRelax', 'relax'),
                seed: readNumber('randomSeed', 'seed')
            };
        };
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function (config) {
            originalUpdate.apply(this, arguments);
            if (config && config.gridType === 'voronoi') {
                const s = GeometryVoronoi.normalize(config);
                if ($('voronoiIrregularity')) $('voronoiIrregularity').value = String(s.irregularity);
                if ($('voronoiRelax')) $('voronoiRelax').value = String(s.relax);
                if ($('randomSeed')) $('randomSeed').value = String(s.seed);
            }
            applyVisibility();
        };
    }

    function init() {
        wrapUI();
        $('voronoiIrregularity')?.addEventListener('input', showValues);
        $('voronoiRelax')?.addEventListener('input', showValues);
        document.querySelector('select[name="gridType"]')?.addEventListener('change', () => setTimeout(applyVisibility, 0));
        document.querySelector('select[name="boardOutline"]')?.addEventListener('change', () => setTimeout(applyVisibility, 0));
        applyVisibility();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { applyVisibility };
})();
