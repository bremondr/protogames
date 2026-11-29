/**
 * Irregular tiles (tile shape "voronoi"): Voronoi cells around the centres of an ordinary hexagon board.
 *
 * Settings (boardConfig):
 *   irregularity  0..100: how far each site moves from its hexagon centre (0 gives regular hexagons)
 *   relax         0..6 Lloyd steps, which even out the tile sizes
 *   seed          0..999999 (absent = 0), shared with the other random settings of a board
 *
 * The board shape is built with hexagon tiles first (any shape that has hexagons: rectangle, hexagon, circle,
 * triangle, and the rectangles that random and country boards cut). Every hexagon becomes one site, so which tiles
 * exist never depends on the canvas, and a tile's id is the hexagon's with `vor_` in front (`hex_3_5` -> `vor_3_5`).
 * A ring of fixed sites just outside the board keeps the outer cells about as big as the others.
 *
 * Cells are built by clipping a box with the bisector of every nearby site (half-planes), without a library. Two
 * neighbouring cells compute their shared corner separately; the results agree far within the 0.05 px weld of the
 * adjacency (geometry/neighbors.js), so neighbours, fill and paths work unchanged.
 */
(function (global) {
    const LIMITS = {
        irregularity: { min: 0, max: 100, fallback: 60 },
        relax: { min: 0, max: 6, fallback: 2 }
    };
    const SQRT3 = Math.sqrt(3);
    // A site moves at most this share of the distance between hexagon centres.
    const MAX_SHIFT = 0.6;
    // Sites further apart than this many centre distances never share an edge.
    const NEIGHBOUR_REACH = 3;

    const clampInt = (value, { min, max, fallback }) => {
        const n = Math.round(Number(value));
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };

    function normalize(config) {
        return {
            irregularity: clampInt(config.irregularity, LIMITS.irregularity),
            relax: clampInt(config.relax, LIMITS.relax),
            seed: Number.isInteger(config.seed) ? config.seed : 0
        };
    }

    function hash2(x, y, seed) {
        let h = (seed | 0) ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    }

    function centroid(vs) {
        let a = 0, cx = 0, cy = 0;
        for (let i = 0; i < vs.length; i++) {
            const p = vs[i], q = vs[(i + 1) % vs.length];
            const f = p.x * q.y - q.x * p.y;
            a += f;
            cx += (p.x + q.x) * f;
            cy += (p.y + q.y) * f;
        }
        if (Math.abs(a) < 1e-12) return { x: vs[0].x, y: vs[0].y };
        return { x: cx / (3 * a), y: cy / (3 * a) };
    }

    /** Keeps the part of `poly` on the side of the bisector of a and b that holds a. */
    function clip(poly, a, b) {
        const nx = b.x - a.x, ny = b.y - a.y;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const side = (p) => (p.x - mx) * nx + (p.y - my) * ny;
        const out = [];
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i], q = poly[(i + 1) % poly.length];
            const sp = side(p), sq = side(q);
            if (sp <= 0) out.push(p);
            if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
                const t = sp / (sp - sq);
                out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
            }
        }
        return out;
    }

    /** Drops corners that coincide with the previous one (clipping exactly through a corner makes them). */
    function tidy(vs, eps) {
        const out = [];
        for (const v of vs) {
            const last = out[out.length - 1];
            if (!last || Math.abs(last.x - v.x) > eps || Math.abs(last.y - v.y) > eps) out.push(v);
        }
        while (out.length > 1 && Math.abs(out[0].x - out[out.length - 1].x) <= eps && Math.abs(out[0].y - out[out.length - 1].y) <= eps) out.pop();
        return out;
    }

    /** Voronoi cells of the first `count` sites, inside `box`; `sites` may hold more (the fixed ring). */
    function cells(sites, count, box, spacing) {
        // Sites in buckets one centre distance wide, keyed by number (the bucket grid starts at the box corner).
        const columns = Math.ceil((box.maxX - box.minX) / spacing) + 1;
        const bucketOf = (x, y) => Math.floor((y - box.minY) / spacing) * columns + Math.floor((x - box.minX) / spacing);
        const buckets = new Map();
        sites.forEach((s, i) => {
            const k = bucketOf(s.x, s.y);
            const list = buckets.get(k);
            if (list) list.push(i); else buckets.set(k, [i]);
        });
        const eps = spacing * 1e-9;
        const near = (a, i, reach) => {
            const bx = Math.floor((a.x - box.minX) / spacing), by = Math.floor((a.y - box.minY) / spacing);
            const found = [];
            for (let dy = -reach; dy <= reach; dy++) {
                for (let dx = -reach; dx <= reach; dx++) {
                    const list = buckets.get((by + dy) * columns + bx + dx);
                    if (list) for (const j of list) if (j !== i) found.push(j);
                }
            }
            const d2 = (j) => (sites[j].x - a.x) ** 2 + (sites[j].y - a.y) ** 2;
            return found.map((j) => [d2(j), j]).sort((p, q) => p[0] - q[0]);
        };
        const cellOf = (a, i, reach) => {
            let poly = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
            const d2 = (p) => (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
            let far = Infinity;
            for (const [dist, j] of near(a, i, reach)) {
                // A site more than twice the cell's furthest corner away cannot cut it, nor can any later (further) one.
                if (dist > 4 * far) break;
                poly = clip(poly, a, sites[j]);
                if (poly.length < 3) break;
                far = 0;
                for (const v of poly) { const d = d2(v); if (d > far) far = d; }
            }
            return { poly, far };
        };
        const result = [];
        for (let i = 0; i < count; i++) {
            const a = sites[i];
            let { poly, far } = cellOf(a, i, 2);
            // The search covered every site within two centre distances; a cell reaching further looks wider.
            if (4 * far > (2 * spacing) ** 2) poly = cellOf(a, i, NEIGHBOUR_REACH).poly;
            result.push(tidy(poly, eps));
        }
        return result;
    }

    /** Indices of the cells grouped into connected pieces (sharing an edge), largest first. */
    function piecesOf(polys) {
        const shapes = polys.map((vertices, i) => ({ id: String(i), vertices: vertices.length >= 3 ? vertices : [] }));
        const { neighbors } = global.GeometryNeighbors.buildAdjacency(shapes);
        const seen = new Uint8Array(polys.length);
        const pieces = [];
        for (let i = 0; i < polys.length; i++) {
            if (seen[i]) continue;
            const piece = [];
            const stack = [i];
            seen[i] = 1;
            while (stack.length) {
                const c = stack.pop();
                piece.push(c);
                for (const n of neighbors[c]) if (!seen[n]) { seen[n] = 1; stack.push(n); }
            }
            pieces.push(piece);
        }
        return pieces.sort((a, b) => b.length - a.length || a[0] - b[0]);
    }

    /**
     * Builds the board. `buildGrid(config)` is geometry.js's own builder; it makes the hexagon board the sites come from.
     */
    function buildVoronoiGrid(config, canvas, colorMap, buildGrid) {
        const settings = normalize(config);
        const hexes = buildGrid({ ...config, gridType: 'hexagon' }, canvas, null);
        if (!hexes.length) return [];
        const first = hexes[0];
        const size = Math.hypot(first.vertices[0].x - first.center.x, first.vertices[0].y - first.center.y);
        const spacing = SQRT3 * size;
        const flat = config.orientation === 'flat-top';
        let minX = Infinity, minY = Infinity;
        for (const p of hexes) {
            if (p.center.x < minX) minX = p.center.x;
            if (p.center.y < minY) minY = p.center.y;
        }
        // A site's place on the lattice in quarter tile sizes from the board's corner: the same at every canvas size.
        const lattice = (x, y) => [Math.round(((x - minX) / size) * 4), Math.round(((y - minY) / size) * 4)];
        const reach = (settings.irregularity / 100) * MAX_SHIFT * spacing;
        // Sites that stay on their hexagon centre (see the connectivity repair below).
        const pinned = new Set();
        const shifted = (x, y) => {
            const [kx, ky] = lattice(x, y);
            if (pinned.has(`${kx},${ky}`)) return { x, y };
            let dx = hash2(kx, ky, settings.seed) * 2 - 1;
            let dy = hash2(ky, kx, settings.seed + 7919) * 2 - 1;
            const len = Math.hypot(dx, dy);
            if (len > 1) { dx /= len; dy /= len; }
            return { x: x + dx * reach, y: y + dy * reach };
        };

        const isPinned = (hex) => pinned.has(lattice(hex.center.x, hex.center.y).join(','));
        const build = () => {
            const sites = hexes.map((p) => shifted(p.center.x, p.center.y));
            // The fixed ring: the hexagon centres next to the board that are not on it.
            const steps = flat
                ? [[0, spacing], [0, -spacing], [1.5 * size, spacing / 2], [1.5 * size, -spacing / 2], [-1.5 * size, spacing / 2], [-1.5 * size, -spacing / 2]]
                : [[spacing, 0], [-spacing, 0], [spacing / 2, 1.5 * size], [-spacing / 2, 1.5 * size], [spacing / 2, -1.5 * size], [-spacing / 2, -1.5 * size]];
            const taken = new Set(hexes.map((p) => lattice(p.center.x, p.center.y).join(',')));
            for (const p of hexes) {
                for (const [sx, sy] of steps) {
                    const x = p.center.x + sx, y = p.center.y + sy;
                    const k = lattice(x, y).join(',');
                    if (taken.has(k)) continue;
                    taken.add(k);
                    sites.push(shifted(x, y));
                }
            }

            let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
            for (const s of sites) {
                if (s.x < bx0) bx0 = s.x;
                if (s.y < by0) by0 = s.y;
                if (s.x > bx1) bx1 = s.x;
                if (s.y > by1) by1 = s.y;
            }
            const box = { minX: bx0 - spacing, minY: by0 - spacing, maxX: bx1 + spacing, maxY: by1 + spacing };

            let polys = cells(sites, hexes.length, box, spacing);
            for (let step = 0; step < settings.relax; step++) {
                // Only the board's own sites move; the ring stays, so the rim does not drift outwards.
                polys.forEach((poly, i) => { if (poly.length >= 3 && !isPinned(hexes[i])) sites[i] = centroid(poly); });
                polys = cells(sites, hexes.length, box, spacing);
            }
            return polys;
        };

        // A site moved far enough can end up walled in by its neighbours, leaving a tile that touches no other.
        // The hexagon board is one piece, so the irregular one must be too: sites of tiles cut off from the main piece
        // stay on their hexagon centre, and the cells are built again (a few rounds at most).
        // If pinning the cut-off tiles is not enough, their hexagon neighbours are pinned too, and so on outwards; with
        // every site pinned the cells are the hexagons themselves, which are one piece.
        const pin = (i) => pinned.add(lattice(hexes[i].center.x, hexes[i].center.y).join(','));
        const near = (i, j) => Math.hypot(hexes[i].center.x - hexes[j].center.x, hexes[i].center.y - hexes[j].center.y) < spacing * 1.01;
        let polys = build();
        let spread = [];
        for (let round = 0; round < 8; round++) {
            const pieces = piecesOf(polys);
            if (pieces.length <= 1) break;
            spread = [...new Set([...spread, ...pieces.slice(1).flat()])];
            if (round > 0) spread = hexes.map((_, j) => j).filter((j) => spread.some((i) => near(i, j)));
            spread.forEach(pin);
            polys = build();
        }

        const out = [];
        hexes.forEach((hex, i) => {
            const vertices = polys[i];
            if (!vertices || vertices.length < 3) return;
            const id = `vor_${hex.id.slice(hex.id.indexOf('_') + 1)}`;
            out.push(global.GeometryHelpers.createPolygon({ id, type: 'voronoi', center: centroid(vertices), vertices, color: colorMap?.get(id) }));
        });
        return out;
    }

    global.GeometryVoronoi = { LIMITS, normalize, buildVoronoiGrid, cells, centroid };
})(typeof window !== 'undefined' ? window : globalThis);
