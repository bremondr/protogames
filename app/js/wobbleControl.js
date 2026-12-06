/**
 * PROTOGAMES CORNER WOBBLE (controls)
 * --------------------------------------------------------------
 * The "Corner wobble" slider of the board settings (boardConfig.jitter, 0..100; geometry/jitter.js moves the corners).
 * Jitter changes only how the tiles are drawn, never which tiles exist, so the slider applies to the board on screen
 * straight away and keeps its paint, instead of waiting for Generate Board. A board generated from the form takes the
 * slider's value too. Not shown for infinite boards.
 *
 * Hooks in by wrapping UI.getBoardConfig and UI.updateBoardControls. Loaded after ui.js and interactions.js.
 */
const WobbleControl = (() => {
    const $ = (id) => document.getElementById(id);
    const shape = () => document.querySelector('select[name="boardOutline"]')?.value;

    const read = () => GeometryJitter.amountOf({ jitter: $('boardJitter')?.value });

    function showValue() {
        if ($('boardJitterValue')) $('boardJitterValue').textContent = `${read()}%`;
        $('boardJitterField')?.classList.toggle('hidden', shape() === 'infinite');
    }

    /** Applies the slider to the board on screen, keeping colours, objects and the undo history. */
    function apply() {
        const { boardConfig, polygons } = AppState.getState();
        if (!polygons.length || boardConfig.boardShape === 'infinite') return;
        const jitter = read();
        if ((boardConfig.jitter || 0) === jitter) return;
        Interactions.generateBoard({ ...boardConfig, jitter: jitter || undefined }, { preserveColors: true, preserveHistory: true });
    }

    function wrapUI() {
        const originalGet = UI.getBoardConfig;
        UI.getBoardConfig = function () {
            const config = originalGet.apply(this, arguments);
            if (!config) return config;
            const jitter = config.boardShape === 'infinite' ? 0 : read();
            return { ...config, jitter: jitter || undefined };
        };
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function (config) {
            originalUpdate.apply(this, arguments);
            if ($('boardJitter')) $('boardJitter').value = String(GeometryJitter.amountOf(config || {}));
            showValue();
        };
    }

    function init() {
        wrapUI();
        $('boardJitter')?.addEventListener('input', showValue);
        $('boardJitter')?.addEventListener('change', apply);
        document.querySelector('select[name="boardOutline"]')?.addEventListener('change', () => setTimeout(showValue, 0));
        showValue();
    }

    document.addEventListener('DOMContentLoaded', init);

    return { apply };
})();
