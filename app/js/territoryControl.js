/**
 * PROTOGAMES TERRITORIES (controls)
 * --------------------------------------------------------------
 * "Group into territories" in the board settings (boardConfig.territories and territorySeed; geometry/territories.js
 * does the grouping). The size is part of the form and applies with Generate Board. Reshuffle territories regroups
 * the board on screen with a new territorySeed (the tiles and the coast stay; the territories, and so their paint,
 * are new). New seed (random boards and irregular tiles) reshuffles the territories too. Not shown for infinite boards.
 *
 * Hooks in by wrapping UI.getBoardConfig and UI.updateBoardControls. Loaded after ui.js and randomBoard.js.
 */
const TerritoryControl = (() => {
    const $ = (id) => document.getElementById(id);
    const SEED_MAX = GeometryTerritories.LIMITS.territorySeed.max;
    const newSeed = () => Math.floor(Math.random() * (SEED_MAX + 1));
    const shape = () => document.querySelector('select[name="boardOutline"]')?.value;

    const readSize = () => GeometryTerritories.sizeOf({ territories: $('territorySize')?.value });
    const readSeed = () => {
        const n = Math.round(Number($('territorySeed')?.value));
        return Number.isFinite(n) ? Math.min(SEED_MAX, Math.max(0, n)) : 0;
    };

    function refresh() {
        $('territoryField')?.classList.toggle('hidden', shape() === 'infinite');
        const current = AppState.getState().boardConfig;
        $('territoryReshuffle')?.classList.toggle('hidden', !(current && current.territories > 0 && current.boardShape !== 'infinite'));
    }

    function reshuffle() {
        const config = AppState.getState().boardConfig;
        if (!config || !(config.territories > 0)) return;
        const run = () => {
            const territorySeed = newSeed();
            if ($('territorySeed')) $('territorySeed').value = String(territorySeed);
            Interactions.generateBoard({ ...config, territorySeed });
            UI.showNotification('Territories reshuffled');
        };
        if (!FileManager.hasUserWork()) { run(); return; }
        FileManager.confirmReplace(run, {
            message: 'Reshuffling makes new territories: the paint, objects and start markers on them and the undo history are cleared.',
            confirmLabel: 'Reshuffle'
        });
    }

    function wrapUI() {
        const originalGet = UI.getBoardConfig;
        UI.getBoardConfig = function () {
            const config = originalGet.apply(this, arguments);
            if (!config) return config;
            const territories = config.boardShape === 'infinite' ? 0 : readSize();
            return { ...config, territories: territories || undefined, territorySeed: territories ? readSeed() : undefined };
        };
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function (config) {
            originalUpdate.apply(this, arguments);
            const size = GeometryTerritories.sizeOf(config || {});
            if ($('territorySize')) $('territorySize').value = [...$('territorySize').options].some((o) => Number(o.value) === size) ? String(size) : '0';
            if ($('territorySeed') && config && Number.isInteger(config.territorySeed)) $('territorySeed').value = String(config.territorySeed);
            refresh();
        };
    }

    function init() {
        wrapUI();
        if ($('territorySeed')) $('territorySeed').value = String(newSeed());
        $('territoryReshuffle')?.addEventListener('click', reshuffle);
        // New seed generates the board straight away from its own click handler; the capture phase comes first.
        document.addEventListener('click', (event) => {
            if (event.target && event.target.id === 'randomNewSeed' && $('territorySeed')) $('territorySeed').value = String(newSeed());
        }, true);
        document.querySelector('select[name="boardOutline"]')?.addEventListener('change', () => setTimeout(refresh, 0));
        Renderer.onRender(() => refresh());
        refresh();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { reshuffle };
})();
