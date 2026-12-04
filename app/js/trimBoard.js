/**
 * PROTOGAMES TRIM BOARD
 * --------------------------------------------------------------
 * Trim mode: click tiles on the board to remove them; removed tiles show as dashed outlines and a click brings one
 * back. Works on every finite board shape (not on infinite boards, which keep only the tiles drawn on anyway).
 *
 * What is removed is a list of tile ids, boardConfig.trimmed, applied by Geometry.generateGrid every time the board
 * is built, so trimming survives window resizes, project files and share links. A random board can also get tiles
 * back that its outline cut away: those are listed in boardConfig.restored and built by geometry/random.js.
 *
 * Each click regenerates the board with its colours kept and moves the view so the tiles stay where they were on
 * screen. A removed tile loses nothing in the undo history: brought back, it gets the paint of the last undo step.
 *
 * Hooks in with a capture listener on the canvas registered after ViewControls (so pan and pinch still win),
 * Renderer.onRender (the dashed outlines) and a wrap of UI.getBoardConfig (a new board starts untrimmed).
 * Loaded after viewControls.js, countryBoard.js and randomBoard.js.
 */
const TrimBoard = (() => {
    const $ = (id) => document.getElementById(id);
    // A pointer that moves further than this (in canvas pixels) between down and up is not a click.
    const CLICK_SLOP = 10;
    let active = false;
    let ghosts = [];
    let ghostsFor = null; // the polygons array the outlines were computed for
    let down = null;

    const state = () => AppState.getState();
    const isInfinite = () => state().boardConfig.boardShape === 'infinite';
    const list = (key) => (Array.isArray(state().boardConfig[key]) ? state().boardConfig[key] : []);

    // ---- The full board, for the dashed outlines ---------------------------------------------------------

    /** Settings that build every tile the board could have: no trimming, and the whole rectangle of a random board. */
    function fullConfig(config) {
        const full = { ...config, trimmed: undefined, restored: undefined };
        if (config.boardShape === 'random') return { ...full, boardShape: 'rectangle' };
        return full;
    }

    function boxOf(p) {
        const xs = p.vertices.map((v) => v.x);
        const ys = p.vertices.map((v) => v.y);
        return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    }

    /**
     * The tiles of the full board that are not on the board, moved into the board's coordinates. The full board is
     * fitted to the canvas on its own, so it is lined up with the real one through a tile both have.
     */
    function computeGhosts() {
        const { boardConfig, polygons, canvas } = state();
        ghostsFor = polygons;
        if (!polygons.length || !canvas) return [];
        const full = Geometry.generateGrid(fullConfig(boardConfig), canvas, null);
        const onBoard = new Map(polygons.map((p) => [p.id, p]));
        const ref = full.find((p) => onBoard.has(p.id));
        if (!ref) return [];
        const a = boxOf(ref);
        const b = boxOf(onBoard.get(ref.id));
        const scale = (b.maxX - b.minX) / Math.max(1e-9, a.maxX - a.minX);
        const move = (v) => ({ x: (v.x - a.minX) * scale + b.minX, y: (v.y - a.minY) * scale + b.minY });
        return full.filter((p) => !onBoard.has(p.id)).map((p) => {
            const vertices = p.vertices.map(move);
            return { id: p.id, vertices, center: move(p.center), bounds: boxOf({ vertices }) };
        });
    }

    function currentGhosts() {
        if (ghostsFor !== state().polygons) ghosts = computeGhosts();
        return ghosts;
    }

    function drawGhosts() {
        if (!active) return;
        const { ctx, view } = state();
        if (!ctx) return;
        const items = currentGhosts();
        if (!items.length) return;
        ctx.save();
        ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
        ctx.setLineDash([4 / view.scale, 4 / view.scale]);
        ctx.lineWidth = 1 / view.scale;
        ctx.strokeStyle = 'rgba(95, 107, 124, 0.75)';
        // A faint fill too: a removed tile inside the board has its outline under its neighbours' edges.
        ctx.fillStyle = 'rgba(95, 107, 124, 0.12)';
        for (const p of items) {
            ctx.beginPath();
            p.vertices.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
        ctx.restore();
    }

    // ---- Removing and restoring ----------------------------------------------------------------------------

    /** The new trimmed / restored lists after toggling one tile. */
    function toggled(id, onBoard) {
        const config = state().boardConfig;
        let trimmed = list('trimmed').filter((t) => t !== id);
        let restored = list('restored').filter((t) => t !== id);
        if (onBoard) {
            // Removing: a tile that was only there because it was restored just stops being restored.
            if (!list('restored').includes(id)) trimmed.push(id);
        } else if (!list('trimmed').includes(id) && config.boardShape === 'random') {
            // Bringing back a tile the random outline cut away (not one that was trimmed).
            restored.push(id);
        }
        trimmed = [...new Set(trimmed)].sort();
        restored = [...new Set(restored)].sort();
        return { trimmed: trimmed.length ? trimmed : undefined, restored: restored.length ? restored : undefined };
    }

    /** Rebuilds the board with new lists and keeps a tile that stays at the same place and size on screen. */
    function rebuild(lists, keepId) {
        const before = state().polygons.find((p) => p.id === keepId);
        const box = before && boxOf(before);
        const view = { ...state().view };
        const config = { ...state().boardConfig, ...lists };
        Interactions.generateBoard(config, { preserveColors: true, preserveHistory: true });
        const after = box && state().polygons.find((p) => p.id === keepId);
        if (after) {
            const nb = boxOf(after);
            const scale = view.scale * ((box.maxX - box.minX) / Math.max(1e-9, nb.maxX - nb.minX));
            AppState.setView({ scale, x: view.x + box.minX * view.scale - nb.minX * scale, y: view.y + box.minY * view.scale - nb.minY * scale });
        }
        ghostsFor = null;
        Renderer.renderBoard();
        refreshControls();
    }

    function toggleAt(point) {
        const { polygons } = state();
        const tile = Geometry.findPolygonAtPoint(point, polygons);
        if (tile) {
            if (polygons.length <= 1) {
                UI.showNotification('The last tile of a board cannot be removed.');
                return;
            }
            const keep = polygons.find((p) => p.id !== tile.id);
            rebuild(toggled(tile.id, true), keep.id);
            return;
        }
        const ghost = currentGhosts().find((g) => Geometry.isPointInPolygon(point, g.vertices));
        if (ghost) rebuild(toggled(ghost.id, false), polygons[0].id);
    }

    function restoreAll() {
        if (!list('trimmed').length && !list('restored').length) return;
        rebuild({ trimmed: undefined, restored: undefined }, state().polygons[0]?.id);
        UI.showNotification('All tiles restored');
    }

    // ---- Pointer -------------------------------------------------------------------------------------------

    function canvasPoint(event) {
        const canvas = state().canvas;
        const rect = canvas.getBoundingClientRect();
        return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
    }

    function onPointerDown(event) {
        if (!active || state().playtest) return;
        // Only the primary button; ViewControls has already taken pans and pinches.
        if (event.button > 0) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        down = { id: event.pointerId, at: canvasPoint(event) };
    }

    function onPointerUp(event) {
        if (!active || !down || event.pointerId !== down.id) return;
        event.stopImmediatePropagation();
        const at = canvasPoint(event);
        const start = down;
        down = null;
        if (Math.hypot(at.x - start.at.x, at.y - start.at.y) > CLICK_SLOP) return;
        toggleAt(ViewMath.toWorld(state().view, at.x, at.y));
    }

    // ---- Mode ----------------------------------------------------------------------------------------------

    function refreshControls() {
        $('trimBoardToggle')?.setAttribute('aria-pressed', String(active));
        if ($('trimBoardToggle')) $('trimBoardToggle').textContent = active ? 'Done' : 'Trim board';
        $('trimBoardRestore')?.classList.toggle('hidden', !active);
        $('trimBoardField')?.classList.toggle('hidden', isInfinite());
        if ($('trimBoardHint')) {
            const removed = list('trimmed').length;
            $('trimBoardHint').textContent = active
                ? 'Click a tile to remove it. Dashed outlines are tiles that are not on the board: click one to bring it back.'
                : removed ? `${removed} tile${removed === 1 ? '' : 's'} trimmed away.` : 'Remove single tiles from the board by hand.';
        }
        state().canvas?.classList.toggle('trimming', active);
    }

    function setActive(on) {
        if (on && (isInfinite() || state().playtest)) return;
        active = Boolean(on);
        down = null;
        ghostsFor = null;
        refreshControls();
        Renderer.renderBoard();
    }

    function wrapUI() {
        // A board made from the form is a new board: nothing trimmed.
        const originalGet = UI.getBoardConfig;
        UI.getBoardConfig = function () {
            const config = originalGet.apply(this, arguments);
            return config ? { ...config, trimmed: undefined, restored: undefined } : config;
        };
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function () {
            originalUpdate.apply(this, arguments);
            refreshControls();
        };
    }

    function init() {
        wrapUI();
        // After Main's start-up (also a DOMContentLoaded handler), so ViewControls' capture listeners come first.
        setTimeout(() => {
            const canvas = $('gameCanvas');
            canvas?.addEventListener('pointerdown', onPointerDown, { capture: true });
            canvas?.addEventListener('pointerup', onPointerUp, { capture: true });
            canvas?.addEventListener('pointercancel', () => { down = null; }, { capture: true });
        }, 0);
        Renderer.onRender(() => {
            drawGhosts();
            // Leaving for playtest, or a board that became infinite, ends trimming.
            if (active && (state().playtest || isInfinite())) setActive(false);
        });
        $('trimBoardToggle')?.addEventListener('click', () => setActive(!active));
        $('trimBoardRestore')?.addEventListener('click', restoreAll);
        document.querySelector('[data-action="generate-board"]')?.addEventListener('click', () => { if (active) setActive(false); });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && active && !document.querySelector('dialog[open]')) setActive(false);
        });
        refreshControls();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { isActive: () => active, setActive, toggled, fullConfig };
})();
