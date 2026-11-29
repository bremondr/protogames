/**
 * PROTOGAMES TILE SHAPE PICKER
 * --------------------------------------------------------------
 * The "Tile shape" list of the Board Setup panel, with a picture of every choice: pointy and flat hexagons, squares,
 * triangles pointing up and down, and irregular tiles. The orientation is part of the choice, so the panel needs no
 * separate orientation fields. The pictures are the real generator at work (BoardPicker.previewMarkup on a small
 * board), so they show exactly what Generate will build.
 *
 * The native selects stay the source of truth (gridType, gridOrientation, triangleOrientation; the rest of the app
 * reads and listens to them): a choice sets them and sends their `change` events. It looks and works like the board
 * shape list (same classes, same keys).
 */
const TilePicker = (() => {
    const TILES = [
        { value: 'hex-pointy', name: 'Hexagons, pointy top', set: { gridType: 'hexagon', gridOrientation: 'pointy-top' }, preview: 'rectangle' },
        { value: 'hex-flat', name: 'Hexagons, flat top', set: { gridType: 'hexagon', gridOrientation: 'flat-top' }, preview: 'rectangle' },
        { value: 'square', name: 'Squares', set: { gridType: 'square' }, preview: 'rectangle' },
        { value: 'tri-up', name: 'Triangles, point up', set: { gridType: 'triangle', triangleOrientation: 'point-up' }, preview: 'triangle' },
        { value: 'tri-down', name: 'Triangles, point down', set: { gridType: 'triangle', triangleOrientation: 'point-down' }, preview: 'triangle' },
        { value: 'irregular', name: 'Irregular', set: { gridType: 'voronoi' }, preview: 'rectangle' }
    ];
    let host = null;
    let trigger = null;
    let list = null;
    let activeIndex = 0;
    const cache = new Map();

    const field = (name) => document.querySelector(`select[name="${name}"]`);

    /** The choice that matches the selects: a config-like object or the live form. */
    function valueOf(config) {
        if (config.gridType === 'square') return 'square';
        if (config.gridType === 'voronoi') return 'irregular';
        if (config.gridType === 'triangle') return config.triangleOrientation === 'point-down' ? 'tri-down' : 'tri-up';
        return config.orientation === 'flat-top' ? 'hex-flat' : 'hex-pointy';
    }

    const current = () => valueOf({ gridType: field('gridType')?.value, orientation: field('gridOrientation')?.value, triangleOrientation: field('triangleOrientation')?.value });
    const tileOf = (value) => TILES.find((t) => t.value === value) || TILES[0];

    function markupFor(tile) {
        if (!cache.has(tile.value)) {
            const choice = {
                tile: tile.set.gridType,
                orientation: tile.set.gridOrientation || 'pointy-top',
                triangleOrientation: tile.set.triangleOrientation || 'point-up',
                center: 'tile'
            };
            cache.set(tile.value, BoardPicker.previewMarkup(tile.preview, choice, (config, canvas, colors) => Geometry.generateGrid(config, canvas, colors)));
        }
        return cache.get(tile.value);
    }

    function setOpen(open) {
        if (!list) return;
        list.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            activeIndex = Math.max(0, TILES.findIndex((t) => t.value === current()));
            highlight();
            list.focus();
        }
    }

    function highlight() {
        Array.from(list.children).forEach((li, i) => li.classList.toggle('active', i === activeIndex));
        const item = list.children[activeIndex];
        if (item) list.setAttribute('aria-activedescendant', item.id);
    }

    function choose(value) {
        const tile = tileOf(value);
        // Orientations first, the tile shape last: listeners of the tile shape then see the whole choice.
        for (const name of ['gridOrientation', 'triangleOrientation', 'gridType']) {
            const select = field(name);
            const wanted = tile.set[name];
            if (!select || wanted === undefined || select.value === wanted) continue;
            select.value = wanted;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        refresh();
        setOpen(false);
        trigger.focus();
    }

    function refresh() {
        if (!host) return;
        const value = current();
        const tile = tileOf(value);
        trigger.innerHTML = `<span class="bp-trigger-picture">${markupFor(tile)}</span><span class="bp-trigger-name">${tile.name}</span><span class="bp-caret" aria-hidden="true"></span>`;
        list.textContent = '';
        TILES.forEach((t, i) => {
            const li = document.createElement('li');
            li.id = `tileShapeOption-${t.value}`;
            li.className = 'bp-option';
            li.setAttribute('role', 'option');
            li.setAttribute('aria-selected', String(t.value === value));
            li.innerHTML = `${markupFor(t)}<span class="bp-option-name">${t.name}</span>`;
            li.addEventListener('click', () => choose(t.value));
            li.addEventListener('pointermove', () => { if (activeIndex !== i) { activeIndex = i; highlight(); } });
            list.appendChild(li);
        });
        highlight();
    }

    function onTriggerKey(event) {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
            event.preventDefault();
            setOpen(true);
        }
    }

    function onListKey(event) {
        const step = (d) => { activeIndex = (activeIndex + d + TILES.length) % TILES.length; highlight(); };
        const keys = {
            ArrowDown: () => step(1),
            ArrowRight: () => step(1),
            ArrowUp: () => step(-1),
            ArrowLeft: () => step(-1),
            Home: () => { activeIndex = 0; highlight(); },
            End: () => { activeIndex = TILES.length - 1; highlight(); },
            Enter: () => choose(TILES[activeIndex].value),
            ' ': () => choose(TILES[activeIndex].value),
            Escape: () => { setOpen(false); trigger.focus(); },
            Tab: () => setOpen(false)
        };
        if (keys[event.key]) {
            if (event.key !== 'Tab') event.preventDefault();
            keys[event.key]();
        }
    }

    function init() {
        host = document.getElementById('tileShapePicker');
        if (!host || !field('gridType')) return;
        const labelId = host.dataset.labelledBy;
        trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.id = 'tileShapeTrigger';
        trigger.className = 'bp-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-labelledby', `${labelId} tileShapeTrigger`);
        list = document.createElement('ul');
        list.className = 'bp-list';
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-labelledby', labelId);
        list.tabIndex = -1;
        list.hidden = true;
        host.append(trigger, list);

        trigger.addEventListener('click', () => setOpen(list.hidden));
        trigger.addEventListener('keydown', onTriggerKey);
        list.addEventListener('keydown', onListKey);
        document.addEventListener('pointerdown', (event) => { if (!host.contains(event.target)) setOpen(false); });
        ['gridType', 'gridOrientation', 'triangleOrientation'].forEach((name) => field(name)?.addEventListener('change', refresh));
        // A file, link or showcase sets the selects without change events.
        const originalUpdate = UI.updateBoardControls;
        UI.updateBoardControls = function () {
            originalUpdate.apply(this, arguments);
            refresh();
        };
        refresh();
    }

    return { init, refresh, valueOf, TILES, nameOf: (value) => tileOf(value).name };
})();
