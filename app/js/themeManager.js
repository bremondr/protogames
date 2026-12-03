/**
 * PROTOGAMES THEME MANAGER
 * Imports custom tile themes (palettes with optional texture images) and item
 * sets (placeable object images). Accepts JSON files or plain images.
 * Imported themes persist in localStorage.
 *
 * Tile theme JSON:
 *   { "type": "protogames-tile-theme", "name": "Swamp",
 *     "tiles": [ { "label": "Bog", "hex": "#4b5d3a", "image": "data:image/png;base64,… | https://…" } ] }
 * Item set JSON:
 *   { "type": "protogames-item-set", "name": "Sci-fi",
 *     "items": [ { "label": "Outpost", "image": "data:image/png;base64,… | https://…" } ] }
 *
 * A picture given as a web address is fetched once, when the theme is imported (or, for a theme stored by an older
 * version, at the next start), and kept as a data: URL. The theme author's server is not contacted again.
 */
const ThemeManager = (() => {
    const KEY = 'protogames_custom_themes';
    // A remote texture that has not arrived after this long is given up on (the tile keeps its flat colour).
    const IMAGE_TIMEOUT_MS = 5000;
    // A picture fetched from a web address is kept at most this many pixels on its long side: the app draws
    // textures at 128 px and objects at 256 px, so nothing visible is lost and the stored theme stays small.
    const KEPT_IMAGE_MAX = 256;
    let imageTimeoutMs = IMAGE_TIMEOUT_MS;
    let store = { tiles: [], items: [] };

    const slug = (s) => String(s || 'theme').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
    const uid = (base, taken) => { let id = base, n = 2; while (taken.has(id)) id = `${base}-${n++}`; return id; };
    const isRemote = (src) => !/^(data|blob):/i.test(String(src));
    const labelFromFile = (name) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    function readFile(file, as) {
        return new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(r.result);
            r.onerror = rej;
            as === 'text' ? r.readAsText(file) : r.readAsDataURL(file);
        });
    }
    function loadImage(src) {
        return new Promise((res, rej) => {
            const i = new Image();
            i.crossOrigin = 'anonymous';
            // Only addresses on the network can hang; a file the person just chose is local.
            const remote = isRemote(src);
            const timer = remote ? setTimeout(() => { i.onload = i.onerror = null; i.src = ''; rej(new Error('The image took too long to load')); }, imageTimeoutMs) : null;
            i.onload = () => { clearTimeout(timer); res(i); };
            i.onerror = () => { clearTimeout(timer); rej(new Error('Could not load image')); };
            i.src = src;
        });
    }
    /**
     * A picture as it is kept with a theme: a data: URL is kept as it is; a web address is fetched now and turned
     * into a data: URL (at most KEPT_IMAGE_MAX px). Rejects when the address cannot be loaded, times out, or its
     * server does not allow cross-origin use (CORS), which the browser needs before the app may read the picture.
     */
    async function keepImage(src) {
        if (!src || !isRemote(src)) return src || null;
        const img = await loadImage(src);
        const k = Math.min(1, KEPT_IMAGE_MAX / Math.max(img.width, img.height, 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
    }
    /** keepImage for every entry (side by side); an entry whose picture cannot be kept loses it. Returns how many did. */
    async function keepImages(entries) {
        let lost = 0;
        await Promise.all(entries.filter((e) => e && e.image && isRemote(e.image)).map(async (e) => {
            try { e.image = await keepImage(e.image); } catch (err) { e.image = null; lost++; }
        }));
        return lost;
    }
    /**
     * Themes stored by a version that kept web addresses: fetch each one a last time and keep the picture, or drop
     * the address, so it is not fetched on every start. Offline, nothing is tried (and nothing dropped) until a later start.
     */
    async function keepStoredImages() {
        const entries = [...store.tiles.flatMap((t) => t.tiles), ...store.items.flatMap((set) => set.items || [])];
        if (!entries.some((e) => e && e.image && isRemote(e.image))) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        const lost = await keepImages(entries);
        store.items.forEach((set) => { if (Array.isArray(set.items)) set.items = set.items.filter((it) => it && it.image); });
        persist();
        if (lost) UI?.showNotification(`${lost === 1 ? '1 theme picture' : `${lost} theme pictures`} given as a web address could not be fetched and ${lost === 1 ? 'was' : 'were'} removed; those tiles keep their flat colour.`);
    }
    function averageHex(img) {
        const c = document.createElement('canvas'); c.width = 16; c.height = 16;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
        const d = x.getImageData(0, 0, 16, 16).data; let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 20) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        n = n || 1;
        return '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
    }
    /**
     * A tile colour is its identity and ends up in CSS (--swatch-color), saved files and share links,
     * so only real hex colours are accepted. Returns "#rrggbb", or null for anything else.
     */
    function cleanHex(value) {
        const text = typeof value === 'string' ? value.trim() : '';
        if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
        const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
        return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase() : null;
    }
    // Ensure palette hexes are unique across all palettes (hex is the tile's identity).
    function uniqueHex(hex, used) {
        let h = cleanHex(hex);
        if (!h) throw new Error('A tile colour is not a hex colour like #4b5d3a.');
        // Taken: try the next colour up, and from the top of the range (white) on, the ones below the original (not black).
        const start = parseInt(h.slice(1), 16);
        let n = start;
        let step = 1;
        while (used.has(h)) {
            n += step;
            if (n > 0xffffff) { step = -1; n = start - 1; }
            h = '#' + n.toString(16).padStart(6, '0');
        }
        used.add(h);
        return h;
    }
    function usedHexes() {
        const s = new Set([String(Config.DEFAULT_FILL).toLowerCase()]);
        Config.COLOR_PALETTES.forEach((p) => p.colors.forEach((c) => s.add(c.hex.toLowerCase())));
        return s;
    }

    function registerPalette(theme) {
        Config.COLOR_PALETTES.push({ id: theme.id, name: theme.name, description: 'Imported theme', custom: true, colors: theme.tiles.map(({ label, hex }) => ({ label, hex })) });
        Textures.resetLabels();
    }
    /** Loads a theme's textures side by side; one that fails or times out keeps its flat colour. */
    function loadTextures(theme, onEach) {
        return Promise.all(theme.tiles.filter((t) => t.image).map(async (t) => {
            try { Textures.registerImage(t.hex, await loadImage(t.image)); } catch (e) { return; /* keep flat color */ }
            if (onEach) onEach();
        }));
    }
    async function loadItems(set) {
        const loaded = await Promise.all(set.items.map(async (it) => {
            try { return { id: it.id, label: it.label, img: await loadImage(it.image) }; } catch (e) { return null; /* skip */ }
        }));
        Objects.registerSet({ id: set.id, name: set.name, items: loaded.filter(Boolean) });
    }
    async function applyTileTheme(theme) {
        await loadTextures(theme);
        registerPalette(theme);
    }
    async function applyItemSet(set) {
        await loadItems(set);
    }

    function persist() {
        try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch (e) { return false; }
    }
    function refreshPaletteSelect() {
        const s = AppState.getState();
        UI.initializePaletteSelector(s.currentPaletteId);
    }
    function emit() { window.dispatchEvent(new CustomEvent('pg:themeschange')); }

    /** What shows the themes' pictures: the swatches (textures) and the board (textures and items). */
    function refreshView() {
        const s = AppState.getState();
        UI.renderColorPalette(s.currentPaletteId, s.currentColor);
        Renderer.renderBoard();
        emit();
    }

    /**
     * Restores the saved themes. Their palettes are in place when the call returns (so a project that uses a theme's
     * colours opens correctly at once); the pictures come from addresses that may be slow or gone, so they load in
     * the background, side by side, each given up after a few seconds, and the view is redrawn as they arrive.
     * The returned promise settles when all of them have.
     */
    async function init({ imageTimeoutMs: timeout } = {}) {
        imageTimeoutMs = timeout || IMAGE_TIMEOUT_MS;
        try { store = JSON.parse(localStorage.getItem(KEY)) || store; } catch (e) { /* ignore */ }
        store.tiles = Array.isArray(store.tiles) ? store.tiles : []; store.items = Array.isArray(store.items) ? store.items : [];
        // Themes saved before colours were checked: anything that is not a hex colour falls back to grey.
        store.tiles.forEach((t) => { if (t && Array.isArray(t.tiles)) t.tiles.forEach((tile) => { tile.hex = cleanHex(tile.hex) || '#cccccc'; }); });
        store.tiles = store.tiles.filter((t) => t && Array.isArray(t.tiles));
        store.tiles.forEach(registerPalette);
        refreshPaletteSelect();
        if (store.tiles.length) {
            const s = AppState.getState();
            UI.renderColorPalette(s.currentPaletteId, s.currentColor);
        }
        emit();
        await keepStoredImages();
        const jobs = [
            ...store.tiles.map((t) => loadTextures(t, refreshView)),
            ...store.items.map((set) => loadItems(set).then(refreshView))
        ];
        await Promise.all(jobs);
    }

    /** Builds a theme/set from the chosen files: one JSON file, or any number of images. */
    async function parseFiles(kind, files) {
        const list = Array.from(files || []);
        if (!list.length) return null;
        const json = list.find((f) => /json$/i.test(f.type) || /\.json$/i.test(f.name));
        if (json) {
            const data = JSON.parse(await readFile(json, 'text'));
            if (kind === 'tiles') {
                const tiles = data.tiles || data.colors;
                if (!Array.isArray(tiles) || !tiles.length) throw new Error('No "tiles" found in file');
                return { name: data.name || labelFromFile(json.name), tiles: tiles.map((t, i) => {
                    const hex = t.hex === undefined || t.hex === null || t.hex === '' ? '#cccccc' : cleanHex(t.hex);
                    if (!hex) throw new Error(`Tile ${i + 1} has an invalid colour; use a hex colour like #4b5d3a.`);
                    return { label: t.label || `Tile ${i + 1}`, hex, image: t.image || null };
                }) };
            }
            if (!Array.isArray(data.items) || !data.items.length) throw new Error('No "items" found in file');
            return { name: data.name || labelFromFile(json.name), items: data.items.map((it, i) => ({ label: it.label || `Item ${i + 1}`, image: it.image })) };
        }
        const images = list.filter((f) => /^image\//.test(f.type));
        if (!images.length) throw new Error('Choose a .json file or image files');
        const entries = [];
        for (const f of images) {
            const src = await readFile(f, 'url');
            entries.push({ label: labelFromFile(f.name), image: src, hex: kind === 'tiles' ? averageHex(await loadImage(src)) : undefined });
        }
        const name = images.length === 1 ? entries[0].label : (kind === 'tiles' ? 'Custom tiles' : 'Custom items');
        return kind === 'tiles' ? { name, tiles: entries } : { name, items: entries };
    }

    async function importFiles(kind, files) {
        const parsed = await parseFiles(kind, files);
        if (!parsed) return null;
        return addParsed(kind, parsed);
    }

    /** Detaches a stored theme's runtime pieces without touching the active selection. */
    function detach(kind, id) {
        if (kind === 'tiles') {
            const t = store.tiles.find((x) => x.id === id);
            if (t) t.tiles.forEach((tile) => Textures.unregister(tile.hex));
            const i = Config.COLOR_PALETTES.findIndex((p) => p.id === id);
            if (i >= 0) Config.COLOR_PALETTES.splice(i, 1);
            Textures.resetLabels();
        } else {
            Objects.removeSet(id);
        }
    }

    /**
     * Creates (or, with replaceId, updates in place) a theme built in the in-app editor.
     * tiles: [{ label, hex, image?, orig? }]  items: [{ label, image, id? }]
     * For tile edits, painted tiles are recolored from each row's original hex to its new hex.
     */
    async function saveTheme(kind, data, replaceId) {
        if (!replaceId) return addParsed(kind, data);
        const list = kind === 'tiles' ? store.tiles : store.items;
        const idx = list.findIndex((x) => x.id === replaceId);
        if (idx < 0) return addParsed(kind, data);
        const lost = await keepImages(kind === 'tiles' ? data.tiles : data.items);
        detach(kind, replaceId);
        let recolored = 0;
        if (kind === 'tiles') {
            const used = usedHexes();
            const tiles = data.tiles.map((tl) => ({ label: tl.label, hex: uniqueHex(tl.hex, used), image: tl.image || null, orig: tl.orig }));
            const remap = new Map(tiles.filter((tl) => tl.orig).map((tl) => [tl.orig.toLowerCase(), tl.hex]));
            const theme = { id: replaceId, name: data.name, tiles: tiles.map(({ orig, ...rest }) => rest) };
            await applyTileTheme(theme);
            list[idx] = theme;
            // Recolour the undo steps too, or undo / resize would bring back colours no palette has any more.
            recolored = AppState.remapColors(remap);
            const s = AppState.getState();
            const n = remap.get(String(s.currentColor).toLowerCase()); if (n) AppState.setCurrentColor(n);
            refreshPaletteSelect();
            if (s.currentPaletteId === replaceId) UI.renderColorPalette(replaceId, s.currentColor);
        } else {
            const taken = new Set();
            const set = { id: replaceId, name: data.name, items: data.items.filter((it) => it.image).map((it) => {
                const base = it.id && it.id.startsWith(replaceId + ':') ? it.id.slice(replaceId.length + 1) : slug(it.label);
                const itemId = uid(base, taken); taken.add(itemId);
                return { label: it.label, image: it.image, id: `${replaceId}:${itemId}` };
            }) };
            await applyItemSet(set);
            list[idx] = set;
        }
        Renderer.renderBoard();
        if (recolored) { AppState.markDirty(); FileManager.autoSaveToLocalStorage(true); }
        const saved = persist();
        emit();
        return { name: data.name, count: (data.tiles || data.items).length, saved, lost };
    }

    function get(kind, id) {
        const t = (kind === 'tiles' ? store.tiles : store.items).find((x) => x.id === id);
        return t ? JSON.parse(JSON.stringify(t)) : null;
    }

    async function addParsed(kind, parsed) {
        const lost = await keepImages(kind === 'tiles' ? parsed.tiles : parsed.items);
        if (kind === 'tiles') {
            const ids = new Set(Config.COLOR_PALETTES.map((p) => p.id));
            const used = usedHexes();
            const theme = { id: uid('custom-' + slug(parsed.name), ids), name: parsed.name, tiles: parsed.tiles.map((t) => ({ ...t, hex: uniqueHex(t.hex, used) })) };
            await applyTileTheme(theme);
            store.tiles.push(theme);
            refreshPaletteSelect();
        } else {
            const ids = new Set(Objects.themes().map((t) => t.id));
            const id = uid('custom-' + slug(parsed.name), ids);
            const taken = new Set();
            const set = { id, name: parsed.name, items: parsed.items.filter((it) => it.image).map((it) => {
                const itemId = uid(slug(it.label), taken); taken.add(itemId);
                return { ...it, id: `${id}:${itemId}` };
            }) };
            await applyItemSet(set);
            store.items.push(set);
        }
        const saved = persist();
        emit();
        return { name: parsed.name, count: (parsed.tiles || parsed.items).length, saved, lost };
    }

    function remove(kind, id) {
        if (kind === 'tiles') {
            const t = store.tiles.find((x) => x.id === id);
            if (!t) return;
            t.tiles.forEach((tile) => Textures.unregister(tile.hex));
            const i = Config.COLOR_PALETTES.findIndex((p) => p.id === id);
            if (i >= 0) Config.COLOR_PALETTES.splice(i, 1);
            Textures.resetLabels();
            store.tiles = store.tiles.filter((x) => x.id !== id);
            const sel = document.getElementById('paletteSelect');
            const wasActive = AppState.getState().currentPaletteId === id;
            refreshPaletteSelect();
            if (wasActive && sel) { sel.value = Config.DEFAULT_PALETTE_ID; sel.dispatchEvent(new Event('change')); }
            Renderer.renderBoard();
        } else {
            Objects.removeSet(id);
            store.items = store.items.filter((x) => x.id !== id);
            Renderer.renderBoard();
        }
        persist();
        emit();
    }

    function list(kind) {
        return (kind === 'tiles' ? store.tiles : store.items).map((t) => ({ id: t.id, name: t.name, count: (t.tiles || t.items).length }));
    }

    function downloadTemplate(kind) {
        const data = kind === 'tiles'
            ? { type: 'protogames-tile-theme', name: 'My Tile Theme', tiles: [{ label: 'Bog', hex: '#4b5d3a', image: null }, { label: 'Reeds', hex: '#8a9a4a', image: null }] }
            : { type: 'protogames-item-set', name: 'My Item Set', items: [{ label: 'Outpost', image: 'https://example.com/outpost.png' }] };
        Utils.triggerBlobDownload(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), kind === 'tiles' ? 'tile-theme.template.json' : 'item-set.template.json');
    }

    /** Exports any tile theme (built-in or custom) or item set as an importable JSON file. */
    function exportTheme(kind, id) {
        let data;
        if (kind === 'tiles') {
            const p = Config.getPaletteById(id);
            if (!p) return;
            const stored = store.tiles.find((x) => x.id === id);
            data = { type: 'protogames-tile-theme', name: p.name, tiles: p.colors.map((c) => {
                const s = stored && stored.tiles.find((x) => x.hex.toLowerCase() === c.hex.toLowerCase());
                return { label: c.label, hex: c.hex, image: (s && s.image) || Textures.dataUrlFor(c.hex) || null };
            }) };
        } else {
            const th = Objects.themes().find((x) => x.id === id);
            if (!th) return;
            data = { type: 'protogames-item-set', name: th.name, items: Objects.list(id).map((o) => ({ label: o.label, image: Objects.dataUrlFor(o.id) })).filter((o) => o.image) };
        }
        const file = `${slug(data.name)}.${kind === 'tiles' ? 'tile-theme' : 'item-set'}.json`;
        Utils.triggerBlobDownload(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), file);
        UI?.showNotification(`Exported "${data.name}"`);
    }

    /** The end of an import or save message when some web-address pictures could not be fetched ('' when none). */
    function lostNote(lost) {
        if (!lost) return '';
        return `. ${lost === 1 ? '1 picture' : `${lost} pictures`} from a web address could not be fetched and ${lost === 1 ? 'was' : 'were'} left out (the server must allow cross-origin use)`;
    }

    return { init, importFiles, lostNote, saveTheme, get, remove, list, downloadTemplate, exportTheme };
})();
