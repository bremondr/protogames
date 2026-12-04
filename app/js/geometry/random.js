/**
 * Random board builder: a rectangle of hexagon, square or triangle tiles cut to an outline that a seed generates.
 *
 * Settings (boardConfig):
 *   randomMap   'island' (one landmass), 'archipelago' (several islands) or 'lakes' (an island with lakes)
 *   seed        whole number 0..999999; the same settings always give the same board
 *   roughness   0..100, how ragged the coast is
 *   land        0..100, how much of the rectangle is land (50 is the middle)
 *   lakeMode    'hole' (lakes are cut out of the board) or 'water' (lakes stay, painted with the palette's water)
 *   width       tiles across; the rows follow so that the rectangle is about as tall as it is wide
 *   restored    optional list of rectangle tile ids the designer added back by hand (see the board's trim mode)
 *
 * Tiles keep the ids of the rectangle grid they are cut from (`hex_<row>_<col>`, `square_...`, `triangle_...`), like
 * the country board, so paint stays on the tiles that remain when a setting changes.
 *
 * Whether a tile is land is decided in lattice units read from its row and column, never from its pixel position,
 * and only with +, -, *, /, sqrt and floor (which every browser computes identically). So a board is the same at
 * every window size and in every browser, which saved projects and share links rely on.
 */
(function (global) {
    const MAPS = ['island', 'archipelago', 'lakes'];
    const LAKE_MODES = ['hole', 'water'];
    const LIMITS = {
        seed: { min: 0, max: 999999, fallback: 1 },
        roughness: { min: 0, max: 100, fallback: 60 },
        land: { min: 0, max: 100, fallback: 50 },
        width: { min: 4, max: 80, fallback: 24 }
    };
    const SQRT3 = Math.sqrt(3);
    // Pieces of an archipelago smaller than this many tiles are dropped.
    const MIN_ISLAND = 3;

    const clampInt = (value, { min, max, fallback }) => {
        const n = Math.round(Number(value));
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };

    /** The settings of a config, each inside its limits (missing ones take the defaults). */
    function normalize(config) {
        return {
            randomMap: MAPS.includes(config.randomMap) ? config.randomMap : 'island',
            seed: clampInt(config.seed, LIMITS.seed),
            roughness: clampInt(config.roughness, LIMITS.roughness),
            land: clampInt(config.land, LIMITS.land),
            lakeMode: LAKE_MODES.includes(config.lakeMode) ? config.lakeMode : 'hole',
            width: clampInt(config.width, LIMITS.width)
        };
    }

    /** Rows of the rectangle for `width` tiles across, so the board is about square. */
    function rowsFor(gridType, orientation, width) {
        let rows;
        if (gridType === 'square') rows = width;
        else if (gridType === 'triangle') rows = Math.round((width / 2 + 0.5) / (SQRT3 / 2));
        else if (orientation === 'flat-top') rows = Math.round((width * 1.5) / SQRT3);
        else rows = Math.round((width * SQRT3) / 1.5);
        return Math.max(2, rows);
    }

    // ---- Seeded noise (integer hashing only) ---------------------------------------------------

    function hash2(x, y, seed) {
        let h = (seed | 0) ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    }

    function valueNoise(x, y, seed) {
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const xf = x - xi;
        const yf = y - yi;
        const u = xf * xf * (3 - 2 * xf);
        const v = yf * yf * (3 - 2 * yf);
        const a = hash2(xi, yi, seed);
        const b = hash2(xi + 1, yi, seed);
        const c = hash2(xi, yi + 1, seed);
        const d = hash2(xi + 1, yi + 1, seed);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }

    /** Four octaves of value noise, 0..1. */
    function fbm(x, y, seed) {
        let sum = 0;
        let amp = 0.5;
        let freq = 1;
        let norm = 0;
        for (let i = 0; i < 4; i++) {
            sum += amp * valueNoise(x * freq, y * freq, seed + i * 1013);
            norm += amp;
            amp *= 0.5;
            freq *= 2;
        }
        return sum / norm;
    }

    // ---- The outline --------------------------------------------------------------------------

    /** Centre of a rectangle tile in lattice units (a tile is about one unit across), from its id. */
    function latticeCenter(id, gridType, orientation) {
        const parts = id.split('_');
        const row = Number(parts[1]);
        const col = Number(parts[2]);
        if (gridType === 'square') return [col + 0.5, row + 0.5];
        if (gridType === 'triangle') return [col / 2 + 0.5, (row + 0.5) * (SQRT3 / 2)];
        if (orientation === 'flat-top') return [col * 1.5, (row + (col % 2 !== 0 ? 0.5 : 0)) * SQRT3];
        return [(col + (row % 2 !== 0 ? 0.5 : 0)) * SQRT3, row * 1.5];
    }

    /**
     * Decides every tile of the rectangle: 'land', 'lake' or null (cut away). `ids` are rectangle tile ids; `neighbors`
     * gives, for index i, the indices of the tiles sharing an edge with it (used to keep whole islands).
     */
    function classify(ids, neighbors, settings, gridType, orientation) {
        const { randomMap, seed, roughness, land } = settings;
        const r = roughness / 100;
        const shift = ((land - 50) / 100) * 0.5;
        const centers = ids.map((id) => latticeCenter(id, gridType, orientation));
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of centers) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const half = Math.max(maxX - minX, maxY - minY) / 2 + 0.5;

        const result = new Array(ids.length).fill(null);
        const scores = new Array(ids.length).fill(-Infinity);
        centers.forEach(([x, y], i) => {
            const u = (x - midX) / half;
            const v = (y - midY) / half;
            const d2 = u * u + v * v;
            if (d2 > 1.05) return;
            if (randomMap === 'archipelago') {
                const f = 2.2 + r * 2.6;
                const score = (fbm(u * f + 9.1, v * f + 3.7, seed) - 0.5) * 2.6 + (0.55 - d2) * 0.7 + shift * 1.4;
                scores[i] = score;
                if (score > 0.12) result[i] = 'land';
                return;
            }
            const f = 1.4 + r * 2.2;
            const score = (1 - d2) * 0.9 + (fbm(u * f + 4.3, v * f + 1.9, seed) - 0.5) * (0.4 + r * 1.8) + shift;
            scores[i] = score;
            if (score <= 0.32) return;
            const lake = randomMap === 'lakes' && score > 0.45 && fbm(u * 3.2 + 7.7, v * 3.2 + 2.2, seed + 99) > 0.6 - shift * 0.2;
            result[i] = lake ? 'lake' : 'land';
        });

        // Pieces of land, connected through land only (a lake splits an island like the sea does).
        const pieces = [];
        const seen = new Uint8Array(ids.length);
        for (let i = 0; i < ids.length; i++) {
            if (result[i] !== 'land' || seen[i]) continue;
            const piece = [];
            const stack = [i];
            seen[i] = 1;
            while (stack.length) {
                const c = stack.pop();
                piece.push(c);
                for (const n of neighbors[c]) {
                    if (!seen[n] && result[n] === 'land') { seen[n] = 1; stack.push(n); }
                }
            }
            pieces.push(piece);
        }
        // Largest first; equal sizes by their first tile, so the order never depends on anything but the settings.
        pieces.sort((a, b) => b.length - a.length || Math.min(...a) - Math.min(...b));
        const keep = new Set();
        if (randomMap === 'archipelago') pieces.filter((p) => p.length >= MIN_ISLAND).forEach((p) => p.forEach((i) => keep.add(i)));
        else if (pieces.length) pieces[0].forEach((i) => keep.add(i));
        if (!keep.size) {
            // Nothing survived (no land at all): keep the single best tile, so the board is never empty.
            let best = 0;
            scores.forEach((s, i) => { if (s > scores[best]) best = i; });
            keep.add(best);
        }
        const kinds = result.map((kind, i) => (keep.has(i) ? 'land' : kind === 'lake' ? 'lake' : null));
        // A lake is kept only inside the island: lake tiles the sea reaches (through other lake tiles) are sea too.
        const stack = [];
        // A lake on the rim of the rectangle touches the sea beyond it.
        let lastRow = 0, lastCol = 0;
        const rc = ids.map((id) => { const parts = id.split('_'); const r = Number(parts[1]), c = Number(parts[2]); lastRow = Math.max(lastRow, r); lastCol = Math.max(lastCol, c); return [r, c]; });
        kinds.forEach((kind, i) => { const [r, c] = rc[i]; if (kind === 'lake' && (r === 0 || c === 0 || r === lastRow || c === lastCol)) stack.push(i); });
        kinds.forEach((kind, i) => { if (kind === null) for (const n of neighbors[i]) if (kinds[n] === 'lake') stack.push(n); });
        while (stack.length) {
            const i = stack.pop();
            if (kinds[i] !== 'lake') continue;
            kinds[i] = null;
            for (const n of neighbors[i]) if (kinds[n] === 'lake') stack.push(n);
        }
        return kinds;
    }

    /** The palette's water colour (the swatch labelled Water), or null when the palette has none. */
    function waterColor() {
        // Both are top-level constants of other scripts, not properties of window.
        const paletteId = typeof AppState !== 'undefined' ? AppState.getState().paletteId : null;
        const palettes = typeof Config !== 'undefined' ? Config.COLOR_PALETTES : [];
        const palette = palettes.find((p) => p.id === paletteId) || palettes[0];
        const swatch = palette && palette.colors.find((c) => /water/i.test(c.label));
        return swatch ? swatch.hex : null;
    }

    /**
     * Builds the board. `buildRectangle(config)` builds the plain rectangle of the same tile shape (geometry.js passes
     * its own builder, so this file knows nothing about the tile shapes). Without a colorMap (a new board), lakes in
     * 'water' mode are painted with the palette's water; a regenerated board keeps the colours it has.
     */
    function buildRandomGrid(config, canvas, colorMap, buildRectangle) {
        const settings = normalize(config);
        const gridType = config.gridType === 'square' || config.gridType === 'triangle' ? config.gridType : 'hexagon';
        const orientation = config.orientation === 'flat-top' ? 'flat-top' : 'pointy-top';
        const rows = rowsFor(gridType, orientation, settings.width);
        config.height = rows; // stored so file validation and share-link size checks see the real span
        const grid = buildRectangle({ ...config, boardShape: 'rectangle', width: settings.width, height: rows }, canvas, colorMap);
        if (!grid.length) return grid;
        const adjacency = global.GeometryNeighbors.buildAdjacency(grid);
        const kinds = classify(grid.map((p) => p.id), adjacency.neighbors, settings, gridType, orientation);
        const water = settings.lakeMode === 'water' && !colorMap ? waterColor() : null;
        const restored = new Set(Array.isArray(config.restored) ? config.restored : []);
        const tiles = [];
        grid.forEach((p, i) => {
            const kind = kinds[i] === null && restored.has(p.id) ? 'land' : kinds[i];
            if (kind === 'land' || (kind === 'lake' && settings.lakeMode === 'water')) {
                if (kind === 'lake' && water) p.color = water;
                tiles.push(p);
            }
        });
        return tiles;
    }

    global.GeometryRandom = {
        MAPS,
        LAKE_MODES,
        LIMITS,
        normalize,
        rowsFor,
        fbm,
        latticeCenter,
        classify,
        buildRandomGrid
    };
})(typeof window !== 'undefined' ? window : globalThis);
