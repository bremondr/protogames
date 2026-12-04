/**
 * Jitter: nudges the corners of a finished board so it looks hand drawn (boardConfig.jitter, 0..100, 0 or absent = off).
 *
 * Every distinct corner moves once, so tiles that share a corner still share it after the move: the tile ids, the
 * neighbours and the number of tiles do not change, only the drawing. A corner moves at most 0.3 x jitter/100 of the
 * shortest edge that meets it, which keeps every tile the right way round.
 *
 * The move is chosen from the corner's position in tile-size units measured from the board's own top-left corner
 * (the builders size tiles from the canvas, so pixel positions would differ between window sizes), hashed with the
 * board's seed (boardConfig.seed, 0 when the board has none). So the same board wobbles the same way at every
 * window size and in every browser.
 */
(function (global) {
    const MAX_SHARE = 0.3;
    // Corner positions are rounded to 1/64 of a tile edge before hashing: far apart enough to be stable, far finer
    // than the distance between two corners.
    const GRID = 64;

    function hash2(x, y, seed) {
        let h = (seed | 0) ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    }

    const amountOf = (config) => {
        const n = Math.round(Number(config && config.jitter));
        return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
    };

    /** Moves the corners of `polygons` in place (vertices, bounds) and returns them. */
    function applyJitter(polygons, config) {
        const amount = amountOf(config) / 100;
        if (!amount || !polygons.length) return polygons;
        const seed = Number.isInteger(config.seed) ? config.seed : 0;

        // The typical edge (the median) is the unit; the board's top-left corner is the origin.
        const lengths = [];
        let minX = Infinity;
        let minY = Infinity;
        for (const p of polygons) {
            p.vertices.forEach((v, i) => {
                const w = p.vertices[(i + 1) % p.vertices.length];
                lengths.push(Math.hypot(w.x - v.x, w.y - v.y));
                if (v.x < minX) minX = v.x;
                if (v.y < minY) minY = v.y;
            });
        }
        lengths.sort((a, b) => a - b);
        const unit = lengths[Math.floor(lengths.length / 2)] || 1;
        const cell = (v) => [Math.round(((v.x - minX) / unit) * GRID), Math.round(((v.y - minY) / unit) * GRID)];
        const keyOf = (v) => cell(v).join(',');

        // The shortest edge at every corner.
        const shortest = new Map();
        for (const p of polygons) {
            p.vertices.forEach((v, i) => {
                const w = p.vertices[(i + 1) % p.vertices.length];
                const len = Math.hypot(w.x - v.x, w.y - v.y);
                for (const k of [keyOf(v), keyOf(w)]) if (!shortest.has(k) || shortest.get(k) > len) shortest.set(k, len);
            });
        }

        const moved = new Map();
        const move = (v) => {
            const [cx, cy] = cell(v);
            const k = `${cx},${cy}`;
            if (!moved.has(k)) {
                const reach = MAX_SHARE * amount * shortest.get(k);
                const dx = (hash2(cx, cy, seed) * 2 - 1) * reach;
                const dy = (hash2(cy, cx, seed + 7919) * 2 - 1) * reach;
                // A point in the square, pulled into the circle of radius `reach`.
                const len = Math.hypot(dx, dy);
                const s = len > reach ? reach / len : 1;
                moved.set(k, { dx: dx * s, dy: dy * s });
            }
            const d = moved.get(k);
            return { x: v.x + d.dx, y: v.y + d.dy };
        };

        for (const p of polygons) {
            p.vertices = p.vertices.map(move);
            const xs = p.vertices.map((v) => v.x);
            const ys = p.vertices.map((v) => v.y);
            p.bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
        }
        return polygons;
    }

    global.GeometryJitter = { applyJitter, amountOf, MAX_SHARE };
})(typeof window !== 'undefined' ? window : globalThis);
