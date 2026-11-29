/**
 * PROTOGAMES UI MODULE
 * --------------------------------------------------------------
 * Centralizes DOM lookups, helper methods for updating controls,
 * and lightweight notifications so other modules can stay focused
 * on logic rather than DOM bookkeeping.
 */
const UI = (() => {
    const elements = {};
    let notificationTimerId = null;

    function init() {
        elements.canvas = document.getElementById('gameCanvas');
        elements.paletteGrid = document.querySelector('.palette-grid');
        elements.paletteSelect = document.getElementById('paletteSelect');
        elements.eraserButton = document.getElementById('eraserButton');
        elements.paletteButtons = [];
        elements.gridTypeSelect = document.querySelector('select[name="gridType"]');
        elements.orientationSelect = document.querySelector('select[name="gridOrientation"]');
        elements.orientationField = document.getElementById('orientationField');
        elements.boardShapeSelect = document.querySelector('select[name="boardOutline"]');
        elements.widthInput = document.querySelector('input[name="boardWidth"]');
        elements.heightInput = document.querySelector('input[name="boardHeight"]');
        elements.widthLabel = document.getElementById('widthLabel');
        elements.heightLabel = document.getElementById('heightLabel');
        elements.radiusInput = document.querySelector('input[name="boardRadius"]');
        elements.radiusField = document.getElementById('radiusField');
        elements.radiusLabel = document.getElementById('radiusLabel');
        elements.sizeInput = document.querySelector('input[name="boardSize"]');
        elements.sizeField = document.getElementById('sizeField');
        elements.sizeLabel = document.getElementById('sizeLabel');
        elements.triangleOrientationSelect = document.querySelector('select[name="triangleOrientation"]');
        elements.triangleOrientationField = document.getElementById('triangleOrientationField');
        elements.centerSelect = document.querySelector('select[name="boardCenter"]');
        elements.centerField = document.getElementById('centerField');
        elements.radiusHint = document.getElementById('radiusHint');
        elements.rectangularFields = document.getElementById('rectangularFields');
        elements.generateButton = document.querySelector('[data-action="generate-board"]');
        elements.undoButton = document.querySelector('[data-action="undo"]');
        elements.redoButton = document.querySelector('[data-action="redo"]');
        elements.clearButton = document.querySelector('[data-action="clear-board"]');
        elements.loadInput = document.getElementById('loadProject');
        elements.notificationBar = document.getElementById('notificationBar');

        elements.boardShapeSelect?.addEventListener('change', refreshBoardForm);
        elements.gridTypeSelect?.addEventListener('change', () => {
            // Boards used to be built around a point for triangles and around a tile for the rest; that stays the start.
            if (elements.centerSelect) elements.centerSelect.value = elements.gridTypeSelect.value === 'triangle' ? 'point' : 'tile';
            refreshBoardForm();
        });
        [elements.orientationSelect, elements.triangleOrientationSelect, elements.centerSelect].forEach((el) => el?.addEventListener('change', refreshBoardForm));
        refreshBoardForm();
    }

    /** Brings every part of the board form (restrictions, visible fields, the picture list) in line with the choices. */
    function refreshBoardForm() {
        applyGridTypeRestrictions();
        applyBoardShapeVisibility();
        applyGridTypeVisibility();
        if (typeof BoardPicker !== 'undefined') BoardPicker.refresh();
    }

    /**
     * Populates the palette selector with available palettes.
     *
     * @param {string} selectedPaletteId - Palette id to select after rendering options.
     */
    function initializePaletteSelector(selectedPaletteId) {
        if (!elements.paletteSelect) return;
        const palettes = Config.getAllPalettes();
        elements.paletteSelect.innerHTML = '';
        palettes.forEach((palette) => {
            const option = document.createElement('option');
            option.value = palette.id;
            option.textContent = palette.name;
            option.title = palette.description;
            elements.paletteSelect.appendChild(option);
        });
        elements.paletteSelect.value = selectedPaletteId || Config.DEFAULT_PALETTE_ID;
    }

    /**
     * Renders swatches for the requested palette and returns the color that
     * should be considered selected (ensures the color exists in the palette).
     *
     * @param {string} paletteId - Palette identifier.
     * @param {string} preferredColor - Hex color to keep selected when possible.
     * @returns {{paletteId:string,color:string}} Resolved palette and color.
     */
    function renderColorPalette(paletteId, preferredColor) {
        if (!elements.paletteGrid) return { paletteId, color: preferredColor };
        const palette = Config.getPaletteById(paletteId) || Config.getDefaultPalette();
        const resolvedColor = resolvePaletteColor(palette, preferredColor);

        elements.paletteGrid.innerHTML = '';
        palette.colors.forEach((swatch) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'palette-swatch';
            button.dataset.color = swatch.hex;
            button.style.setProperty('--swatch-color', swatch.hex);
            button.setAttribute('aria-pressed', 'false');

            const swatchSpan = document.createElement('span');
            swatchSpan.className = 'swatch';
            swatchSpan.setAttribute('aria-hidden', 'true');
            const textureUrl = typeof Textures !== 'undefined' ? Textures.dataUrlFor(swatch.hex) : null;
            if (textureUrl) {
                swatchSpan.style.backgroundImage = `url(${textureUrl})`;
                swatchSpan.style.backgroundSize = Textures.isFeature(swatch.hex) ? 'cover' : '96px';
                swatchSpan.style.backgroundPosition = 'center';
            }

            const labelSpan = document.createElement('span');
            labelSpan.className = 'swatch-label';
            labelSpan.textContent = swatch.label;

            button.appendChild(swatchSpan);
            button.appendChild(labelSpan);
            elements.paletteGrid.appendChild(button);
        });

        elements.paletteButtons = Array.from(elements.paletteGrid.querySelectorAll('.palette-swatch'));
        setPaletteByColor(resolvedColor);

        if (elements.paletteSelect) {
            elements.paletteSelect.value = palette.id;
        }

        return { paletteId: palette.id, color: resolvedColor };
    }

    function resolvePaletteColor(palette, preferredColor) {
        const normalizedPreferred = preferredColor?.toLowerCase() || '';
        const match = palette.colors.find((entry) => entry.hex.toLowerCase() === normalizedPreferred);
        if (match) return match.hex;
        return palette.colors[0]?.hex || preferredColor || Config.DEFAULT_FILL;
    }

    function getElements() {
        return elements;
    }

    function showNotification(message, duration = Config.NOTIFICATION_DURATION) {
        if (!elements.notificationBar) return;
        elements.notificationBar.textContent = message;
        elements.notificationBar.classList.add('show');
        if (notificationTimerId) {
            clearTimeout(notificationTimerId);
        }
        notificationTimerId = window.setTimeout(() => {
            elements.notificationBar.classList.remove('show');
        }, duration);
    }

    // Share links refuse boards over 100 tiles a side (ShareLink.MAX_DIMENSION); a hex radius of 50 is already 7.5k tiles.
    const MAX_BOARD_SIDE = 100;
    const MAX_BOARD_RADIUS = 50;

    /**
     * Whole number from a board input, clamped to 1..max; empty or invalid input gives the default. The field
     * shows the value used. Number() rather than parseInt, so "1e2" is 100 (as the field itself reads it), not 1.
     */
    function readBoardNumber(input, fallback, max) {
        const text = String(input?.value ?? '').trim();
        const parsed = text === '' ? NaN : Math.trunc(Number(text));
        const value = Number.isFinite(parsed) ? Math.min(max, Math.max(1, parsed)) : fallback;
        if (input && String(value) !== input.value) input.value = value;
        return value;
    }

    const isCentral = (boardShape) => boardShape === 'hexagon' || boardShape === 'circle';

    /**
     * The size people type is the number of layers from the centre (1 is the centre alone). The saved radius counts
     * it from the first ring for hexagon and square tiles (radius 0 is one tile) and as the layer count for triangles
     * (radius 1 is the first layer of triangles around a point), as it always has.
     */
    const radiusFromLayers = (gridType, layers) => (gridType === 'triangle' ? layers : layers - 1);
    const layersFromRadius = (gridType, radius) => (gridType === 'triangle' ? radius : radius + 1);

    function getBoardConfig() {
        const boardShape = elements.boardShapeSelect?.value || Config.DEFAULT_BOARD_CONFIG.boardShape;
        const gridType = elements.gridTypeSelect?.value || Config.DEFAULT_BOARD_CONFIG.gridType;
        const orientation = elements.orientationSelect?.value || Config.DEFAULT_BOARD_CONFIG.orientation;
        const center = isCentral(boardShape) && elements.centerSelect?.value === 'point' ? 'point' : 'tile';
        const defaultLayers = layersFromRadius(Config.DEFAULT_BOARD_CONFIG.gridType, Config.DEFAULT_BOARD_CONFIG.radius);
        const layers = readBoardNumber(elements.radiusInput, defaultLayers, MAX_BOARD_RADIUS);
        const radius = radiusFromLayers(gridType, layers);
        const size = readBoardNumber(elements.sizeInput, Config.DEFAULT_BOARD_CONFIG.size, MAX_BOARD_SIDE);
        let width = readBoardNumber(elements.widthInput, Config.DEFAULT_BOARD_CONFIG.width, MAX_BOARD_SIDE);
        let height = readBoardNumber(elements.heightInput, Config.DEFAULT_BOARD_CONFIG.height, MAX_BOARD_SIDE);

        switch (boardShape) {
            case 'triangle':
                width = size;
                height = size;
                break;
            case 'hexagon':
            case 'circle':
                width = radius * 2 + (center === 'point' ? 2 : 1);
                height = width;
                break;
            default:
                break;
        }

        return {
            gridType,
            orientation,
            boardShape,
            width,
            height,
            radius,
            size,
            triangleOrientation: elements.triangleOrientationSelect?.value || Config.DEFAULT_BOARD_CONFIG.triangleOrientation,
            center,
            // A board generated here is a new board: it gets the current generator (a regenerated saved board keeps its own).
            generator: Config.GENERATOR_VERSION
        };
    }

    function updateBoardControls(config) {
        if (elements.gridTypeSelect) elements.gridTypeSelect.value = config.gridType;
        if (elements.orientationSelect) elements.orientationSelect.value = config.orientation;
        if (elements.boardShapeSelect) elements.boardShapeSelect.value = config.boardShape;
        if (elements.widthInput) elements.widthInput.value = config.width;
        if (elements.heightInput) elements.heightInput.value = config.height;
        if (elements.centerSelect) elements.centerSelect.value = config.center === 'point' ? 'point' : 'tile';
        if (elements.radiusInput) elements.radiusInput.value = layersFromRadius(config.gridType, config.radius ?? Config.DEFAULT_BOARD_CONFIG.radius);
        if (elements.sizeInput) elements.sizeInput.value = config.size ?? Config.DEFAULT_BOARD_CONFIG.size;
        if (elements.triangleOrientationSelect) {
            elements.triangleOrientationSelect.value = config.triangleOrientation || Config.DEFAULT_BOARD_CONFIG.triangleOrientation;
        }
        refreshBoardForm();
    }

    function setPaletteSelection(button) {
        elements.paletteButtons?.forEach((btn) => {
            const isSelected = btn === button && button !== null;
            btn.classList.toggle('selected', isSelected);
            btn.setAttribute('aria-pressed', String(isSelected));
        });
    }

    /**
     * Toggles eraser button visual state and clears palette selection when active.
     *
     * @param {boolean} active - Whether eraser is active.
     */
    function setEraserActive(active) {
        const isActive = Boolean(active);
        const btn = elements.eraserButton;
        if (btn) {
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', String(isActive));
        }
        if (isActive) {
            setPaletteSelection(null);
        }
    }

    function setPaletteByColor(color) {
        if (!elements.paletteButtons?.length) return;
        const normalized = color?.toLowerCase();
        const match =
            elements.paletteButtons.find((btn) => {
                const btnColor = (btn.dataset.color || getComputedStyle(btn).getPropertyValue('--swatch-color')).trim().toLowerCase();
                return btnColor === normalized;
            }) || elements.paletteButtons[0];
        if (match) {
            setPaletteSelection(match);
        }
    }

    /**
     * Toggles visibility of board-parameter inputs (radius, size, rectangle dimensions, etc.)
     * whenever the board outline changes, updating labels so the user always knows
     * what each control represents.
     */
    function applyBoardShapeVisibility() {
        const boardShape = elements.boardShapeSelect?.value || Config.DEFAULT_BOARD_CONFIG.boardShape;
        const gridType = elements.gridTypeSelect?.value || Config.DEFAULT_BOARD_CONFIG.gridType;
        const center = elements.centerSelect?.value === 'point' ? 'point' : 'tile';
        const showRadius = isCentral(boardShape);
        const showSize = boardShape === 'triangle';
        // Triangles point up or down: the whole triangle board, or the triangle a hexagon or circle board is built around.
        // The tile shape picker (tilePicker.js) sets the triangle orientation, so its field stays hidden.
        const showTriangleOrientation = false;

        elements.radiusField?.classList.toggle('hidden', !showRadius);
        elements.centerField?.classList.toggle('hidden', !showRadius);
        elements.sizeField?.classList.toggle('hidden', !showSize);
        elements.rectangularFields?.classList.toggle('hidden', showRadius || showSize || boardShape === 'infinite' || boardShape === 'country');
        elements.triangleOrientationField?.classList.toggle('hidden', !showTriangleOrientation);

        if (elements.radiusHint) elements.radiusHint.textContent = layersHint(gridType, center);
        if (elements.sizeLabel) {
            elements.sizeLabel.textContent =
                boardShape === 'triangle' ? 'Base Size (tiles along bottom edge)' : 'Size (tiles per side)';
        }
        if (elements.widthLabel) {
            elements.widthLabel.textContent = 'Width (columns)';
        }
        if (elements.heightLabel) {
            elements.heightLabel.textContent = 'Height (rows)';
        }
    }

    /** What layer 1 and the next layers are, for the tile shape and centre chosen. */
    function layersHint(gridType, center) {
        const tile = { hexagon: 'hexagon', square: 'square', triangle: 'triangle' }[gridType] || 'tile';
        if (center === 'tile') {
            return gridType === 'triangle'
                ? 'Layer 1 is the centre triangle alone; each layer adds the triangles that touch the last.'
                : `Layer 1 is the centre ${tile} alone; each layer adds a ring of ${tile}s around it.`;
        }
        const first = { hexagon: 'the three hexagons', square: 'the four squares', triangle: 'the six triangles' }[gridType] || 'the tiles';
        return `Layer 1 is ${first} that meet at the centre point; each layer adds the ring around the last.`;
    }

    /**
     * The orientation fields: the tile shape picker sets them, so the pointy/flat field shows only for triangles laid
     * out as a hexagon around a point.
     */
    function applyGridTypeVisibility() {
        const gridType = elements.gridTypeSelect?.value || Config.DEFAULT_BOARD_CONFIG.gridType;
        const boardShape = elements.boardShapeSelect?.value || Config.DEFAULT_BOARD_CONFIG.boardShape;
        const center = elements.centerSelect?.value === 'point' ? 'point' : 'tile';
        // Hexagon tiles are pointy or flat; triangles around a point are laid out as a pointy or a flat hexagon
        // (the circle of triangles is not rotated by it, so it gets no control).
        // The tile shape picker (tilePicker.js) sets pointy or flat hexagons. Only triangles laid out as a hexagon
        // around a point still need the field: that hexagon can be pointy or flat.
        const showOrientation = gridType === 'triangle' && boardShape === 'hexagon' && center === 'point';
        elements.orientationField?.classList.toggle('hidden', !showOrientation);
    }

    /**
     * Square tiles cannot fill a hexagon outline, so the hexagon board shape is switched off for them, and irregular tiles
     * have no infinite board (and a board that
     * had it falls back to a rectangle) instead of taking the tile shape away.
     */
    function applyGridTypeRestrictions() {
        const gridType = elements.gridTypeSelect?.value || Config.DEFAULT_BOARD_CONFIG.gridType;
        const options = Array.from(elements.boardShapeSelect?.options || []);
        // Irregular tiles need a board with an end: there is no infinite field of them.
        const disabledFor = (value) => (gridType === 'square' && value === 'hexagon') || (gridType === 'voronoi' && value === 'infinite');
        options.forEach((option) => {
            option.disabled = disabledFor(option.value);
        });
        if (disabledFor(elements.boardShapeSelect?.value)) {
            elements.boardShapeSelect.value = 'rectangle';
            applyBoardShapeVisibility();
        }
        applyGridTypeVisibility();
    }

    return {
        init,
        getElements,
        showNotification,
        getBoardConfig,
        updateBoardControls,
        setPaletteSelection,
        setPaletteByColor,
        setEraserActive,
        applyBoardShapeVisibility,
        applyGridTypeVisibility,
        applyGridTypeRestrictions,
        initializePaletteSelector,
        renderColorPalette
    };
})();
