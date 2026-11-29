/**
 * PROTOGAMES TRIM TOOL
 * --------------------------------------------------------------
 * The Trim tool of the tool column: click or drag over tiles to remove them; removed tiles show as dashed outlines,
 * and a click or drag over those brings them back. Its own size (like the brush's, separate from it) trims a patch of
 * tiles at once; its settings panel also has Restore all and the number of tiles trimmed. Works on every finite board
 * shape (not on infinite boards, which keep only the tiles drawn on anyway). Choosing any other tool ends it.
 *
 * What is removed is a list of tile ids, boardConfig.trimmed, applied by Geometry.generateGrid every time the board
 * is built, so trimming survives window resizes, project files and share links. A random board can also get tiles
 * back that its outline cut away: those are listed in boardConfig.restored and built by geometry/random.js.
 *
 * A stroke decides on pointer down whether it removes (it started on a tile) or brings back (it started on a dashed
 * outline), marks the tiles it crosses, and on pointer up regenerates the board once with its colours kept, moving the
 * view so the tiles stay where they were on screen. A removed tile loses nothing in the undo history: brought back, it
 * gets the paint of the last undo step.
 *
 * Hooks in with capture listeners on the canvas registered after ViewControls (so pan and pinch still win),
 * Renderer.onRender (the dashed outlines), the pg:toolchange event (another tool ends trimming) and a wrap of
 * UI.getBoardConfig (a new board starts untrimmed). Toolbar asks isActive() to highlight the right tool.
 * Loaded after toolbar.js, viewControls.js, countryBoard.js and randomBoard.js.
 */
const TrimBoard = (() => {
    const $ = (id) => document.getElementById(id);
    const SIZE_KEY = 'protogames.trimSize';
    let active = false;
    let popoverOpen = false;
    let ghosts = [];
    let adjacency = null; // over the board's tiles and the outlines together, for the size
    let ghostsFor = null; // the polygons array the outlines were computed for
    let stroke = null; // { pointerId, mode: 'remove' | 'restore', ids: Set }
    let size = 1;
    let changingTool = false;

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
        if (ghostsFor !== state().polygons) {
            ghosts = computeGhosts();
            adjacency = Geometry.buildAdjacency([...state().polygons, ...ghosts]);
        }
        return ghosts;
    }

    function drawGhosts() {
        if (!active) return;
        const { ctx, view } = state();
        if (!ctx) return;
        const items = currentGhosts();
        if (!items.length && !(stroke && stroke.ids.size)) return;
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
        // The tiles the current stroke will remove (red) or bring back (blue).
        if (stroke && stroke.ids.size) {
            const byId = new Map([...state().polygons, ...items].map((p) => [p.id, p]));
            ctx.setLineDash([]);
            ctx.fillStyle = stroke.mode === 'remove' ? 'rgba(214, 69, 69, 0.45)' : 'rgba(47, 111, 237, 0.4)';
            for (const id of stroke.ids) {
                const p = byId.get(id);
                if (!p) continue;
                ctx.beginPath();
                p.vertices.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
                ctx.closePath();
                ctx.fill();
            }
        }
        ctx.restore();
    }

    // ---- Removing and restoring ----------------------------------------------------------------------------

    /**
     * The new trimmed / restored lists after removing tiles that are on the board (onBoard true) or bringing back
     * outlines (onBoard false).
     */
    function toggled(ids, onBoard) {
        const config = state().boardConfig;
        const wasTrimmed = new Set(list('trimmed'));
        const wasRestored = new Set(list('restored'));
        const trimmed = new Set(wasTrimmed);
        const restored = new Set(wasRestored);
        for (const id of [].concat(ids)) {
            trimmed.delete(id);
            restored.delete(id);
            if (onBoard) {
                // Removing: a tile that was only there because it was restored just stops being restored.
                if (!wasRestored.has(id)) trimmed.add(id);
            } else if (!wasTrimmed.has(id) && config.boardShape === 'random') {
                // Bringing back a tile the random outline cut away (not one that was trimmed).
                restored.add(id);
            }
        }
        const sorted = (set) => (set.size ? [...set].sort() : undefined);
        return { trimmed: sorted(trimmed), restored: sorted(restored) };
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

    /** The tiles of one kind (on the board, or outlines) within the tool's size of the tile with this id. */
    function patch(id, onBoard) {
        currentGhosts();
        const kind = new Set((onBoard ? state().polygons : ghosts).map((p) => p.id));
        return Geometry.neighborhood(adjacency, id, size - 1).filter((t) => kind.has(t));
    }

    function hitAt(point) {
        const tile = Geometry.findPolygonAtPoint(point, state().polygons);
        if (tile) return { id: tile.id, onBoard: true };
        const ghost = currentGhosts().find((g) => Geometry.isPointInPolygon(point, g.vertices));
        return ghost ? { id: ghost.id, onBoard: false } : null;
    }

    function finishStroke() {
        const done = stroke;
        stroke = null;
        if (!done || !done.ids.size) { Renderer.renderBoard(); return; }
        const { polygons } = state();
        if (done.mode === 'remove') {
            const keep = polygons.find((p) => !done.ids.has(p.id));
            if (!keep) {
                UI.showNotification('The last tile of a board cannot be removed.');
                Renderer.renderBoard();
                return;
            }
            rebuild(toggled([...done.ids], true), keep.id);
        } else {
            rebuild(toggled([...done.ids], false), polygons[0].id);
        }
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

    function worldPoint(event) {
        const at = canvasPoint(event);
        return ViewMath.toWorld(state().view, at.x, at.y);
    }

    function onPointerDown(event) {
        if (!active || state().playtest) return;
        // Only the primary button; ViewControls has already taken pans and pinches.
        if (event.button > 0) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        const hit = hitAt(worldPoint(event));
        if (!hit) return;
        stroke = { pointerId: event.pointerId, mode: hit.onBoard ? 'remove' : 'restore', ids: new Set(patch(hit.id, hit.onBoard)) };
        try { event.target.setPointerCapture(event.pointerId); } catch (error) { /* synthetic events */ }
        Renderer.renderBoard();
    }

    function onPointerMove(event) {
        if (!active || !stroke || event.pointerId !== stroke.pointerId) return;
        event.stopImmediatePropagation();
        const hit = hitAt(worldPoint(event));
        if (!hit || hit.onBoard !== (stroke.mode === 'remove') || stroke.ids.has(hit.id)) return;
        patch(hit.id, hit.onBoard).forEach((id) => stroke.ids.add(id));
        Renderer.requestRender();
    }

    function onPointerUp(event) {
        if (!active || !stroke || event.pointerId !== stroke.pointerId) return;
        event.stopImmediatePropagation();
        finishStroke();
    }

    function onPointerCancel() {
        if (!stroke) return;
        stroke = null;
        Renderer.renderBoard();
    }

    // ---- Tool and settings panel ---------------------------------------------------------------------------

    function loadSize() {
        try {
            const n = Number(localStorage.getItem(SIZE_KEY));
            if (Number.isInteger(n) && n >= Config.BRUSH_SIZE_MIN && n <= Config.BRUSH_SIZE_MAX) size = n;
        } catch (error) { /* storage blocked: start at 1 */ }
    }

    function changeSize(delta) {
        size = Math.min(Config.BRUSH_SIZE_MAX, Math.max(Config.BRUSH_SIZE_MIN, size + delta));
        try { localStorage.setItem(SIZE_KEY, String(size)); } catch (error) { /* not remembered */ }
        refreshControls();
    }

    function refreshControls() {
        const infinite = isInfinite();
        $('trimGroup')?.classList.toggle('hidden', infinite);
        $('trimButton')?.classList.toggle('active', active);
        $('trimButton')?.setAttribute('aria-pressed', String(active));
        $('trimChevron')?.setAttribute('aria-expanded', String(popoverOpen));
        $('trimChevron')?.classList.toggle('open', popoverOpen);
        $('trimChevronIcon')?.classList.toggle('flipped', popoverOpen);
        $('trimPopover')?.classList.toggle('open', popoverOpen);
        if ($('trimPopover') && $('trimGroup')) $('trimPopover').style.top = `${$('trimGroup').offsetTop}px`;
        if ($('trimSizeValue')) $('trimSizeValue').textContent = String(size);
        if ($('trimSmaller')) $('trimSmaller').disabled = size <= Config.BRUSH_SIZE_MIN;
        if ($('trimLarger')) $('trimLarger').disabled = size >= Config.BRUSH_SIZE_MAX;
        const removed = list('trimmed').length;
        const added = list('restored').length;
        if ($('trimCount')) {
            const parts = [];
            if (removed) parts.push(`${removed} tile${removed === 1 ? '' : 's'} trimmed away`);
            if (added) parts.push(`${added} added back`);
            $('trimCount').textContent = parts.length ? `${parts.join(', ')}.` : 'Nothing trimmed yet.';
        }
        if ($('trimRestore')) $('trimRestore').disabled = !removed && !added;
        state().canvas?.classList.toggle('trimming', active);
    }

    function setPopover(open) {
        popoverOpen = Boolean(open) && !isInfinite();
        if (popoverOpen && typeof Toolbar !== 'undefined' && Toolbar.closePopovers) Toolbar.closePopovers();
        refreshControls();
    }

    function setActive(on) {
        if (on && (isInfinite() || state().playtest)) return;
        if (on && !active) {
            // Leave whatever tool was on (the eraser, objects, start markers) for plain painting underneath.
            changingTool = true;
            Interactions.selectColorTool();
            changingTool = false;
        }
        active = Boolean(on);
        stroke = null;
        ghostsFor = null;
        refreshControls();
        if (typeof Toolbar !== 'undefined') Toolbar.sync();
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
        loadSize();
        // After Main's start-up (also a DOMContentLoaded handler), so ViewControls' capture listeners come first.
        setTimeout(() => {
            const canvas = $('gameCanvas');
            canvas?.addEventListener('pointerdown', onPointerDown, { capture: true });
            canvas?.addEventListener('pointermove', onPointerMove, { capture: true });
            canvas?.addEventListener('pointerup', onPointerUp, { capture: true });
            canvas?.addEventListener('pointercancel', onPointerCancel, { capture: true });
            refreshControls();
        }, 0);
        Renderer.onRender(() => {
            drawGhosts();
            // Leaving for playtest, or a board that became infinite, ends trimming.
            if (active && (state().playtest || isInfinite())) setActive(false);
        });
        // Any other tool (brush, a swatch, the eraser, objects, start markers) ends trimming.
        window.addEventListener('pg:toolchange', () => { if (active && !changingTool) setActive(false); });
        $('trimButton')?.addEventListener('click', () => setActive(!active));
        $('trimChevron')?.addEventListener('click', () => setPopover(!popoverOpen));
        $('trimSmaller')?.addEventListener('click', () => changeSize(-1));
        $('trimLarger')?.addEventListener('click', () => changeSize(1));
        $('trimRestore')?.addEventListener('click', restoreAll);
        document.addEventListener('pointerdown', (event) => {
            if (popoverOpen && !event.target.closest('#trimPopover, #trimGroup')) setPopover(false);
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape' || event.defaultPrevented || (typeof FocusUtils !== 'undefined' && FocusUtils.layerOpen())) return;
            if (stroke) { onPointerCancel(); event.preventDefault(); }
            else if (popoverOpen) { setPopover(false); event.preventDefault(); }
            else if (active) { setActive(false); event.preventDefault(); }
        }, true);
        refreshControls();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { isActive: () => active, setActive, toggle: () => setActive(!active), toggled, fullConfig, closePopover: () => setPopover(false) };
})();
