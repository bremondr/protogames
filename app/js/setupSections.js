/**
 * PROTOGAMES BOARD SETUP SECTIONS
 * --------------------------------------------------------------
 * The Board Setup panel in three fold-out sections, Tiles, Board and Extras, with Generate Board below them. One
 * section is open at a time (opening one closes the others). A new project opens on Tiles; a project that is opened
 * shows all three closed. Each heading carries a one-line summary of its settings, so a closed panel still says what
 * the board is made of.
 *
 * The sections are <details> elements in index.html; this file keeps them exclusive and fills the summaries from
 * UI.getBoardConfig. Loaded after every module that wraps UI.getBoardConfig.
 */
const SetupSections = (() => {
    const $ = (id) => document.getElementById(id);
    const SHAPE_NAMES = { hexagon: 'Hexagon', rectangle: 'Rectangle', triangle: 'Triangle', circle: 'Circle', infinite: 'Infinite canvas', country: 'Country', radial: 'Radial', random: 'Random' };
    const MAP_NAMES = { island: 'Island', archipelago: 'Archipelago', lakes: 'Island with lakes' };
    const sections = () => Array.from(document.querySelectorAll('details.setup-section'));

    function boardSummary(c) {
        const shape = SHAPE_NAMES[c.boardShape] || c.boardShape;
        switch (c.boardShape) {
            case 'hexagon':
            case 'circle':
                return `${shape}, ${c.gridType === 'triangle' ? c.radius : c.radius + 1} layers`;
            case 'triangle':
                return `${shape}, ${c.size} per side`;
            case 'rectangle':
                return `${shape}, ${c.width} × ${c.height}`;
            case 'country':
                return `${c.country || 'Country'}, ${c.width} across`;
            case 'radial':
                return `${shape}, ${c.rings} rings`;
            case 'random':
                // The map type says it is a random board, and the heading has little room.
                return `${MAP_NAMES[c.randomMap] || shape}, ${c.width} across`;
            default:
                return shape;
        }
    }

    function extrasSummary(c) {
        const parts = [];
        if (c.territories > 0) parts.push(`territories of ${c.territories}`);
        if (c.jitter > 0) parts.push(`wobble ${c.jitter}%`);
        if (!parts.length) return 'none';
        const text = parts.join(', ');
        return text[0].toUpperCase() + text.slice(1);
    }

    function refresh() {
        let config;
        try { config = UI.getBoardConfig(); } catch (error) { return; }
        if (!config) return;
        const set = (key, text) => { if ($(`setupSummary-${key}`)) $(`setupSummary-${key}`).textContent = text; };
        set('tiles', typeof TilePicker !== 'undefined' ? TilePicker.nameOf(TilePicker.valueOf(config)) : config.gridType);
        set('board', boardSummary(config));
        set('extras', extrasSummary(config));
    }

    /** Opens one section (and closes the others), or closes them all with null. */
    function open(key) {
        sections().forEach((d) => { d.open = d.dataset.section === key; });
    }

    function init() {
        sections().forEach((d) => d.addEventListener('toggle', () => {
            if (d.open) sections().forEach((other) => { if (other !== d) other.open = false; });
        }));
        const form = sections()[0]?.closest('form');
        form?.addEventListener('change', () => setTimeout(refresh, 0));
        form?.addEventListener('input', () => setTimeout(refresh, 0));
        form?.addEventListener('click', () => setTimeout(refresh, 0));
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function () {
            originalUpdate.apply(this, arguments);
            refresh();
        };
        window.addEventListener('pg:newproject', () => open('tiles'));
        open(null);
        refresh();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { open, refresh, boardSummary, extrasSummary };
})();
