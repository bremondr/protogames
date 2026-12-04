/**
 * Territories: groups the tiles of a finished board into larger spaces (boardConfig.territories, the average number
 * of tiles per territory; 0 or absent = off) and makes every group one tile.
 *
 * Settings:
 *   territories     0 (off) or the average size, 2..20 (the form offers 3, 6 and 10)
 *   territorySeed   0..999999; changing it regroups the same tiles (the coast and the cells stay)
 *
 * Grouping: seeded round-robin growth. round(n / size) tiles start a territory each; in turn every territory takes one
 * random tile next to it that is still free, until every tile belongs to one (tiles in pieces no territory reached
 * start new ones). A territory enclosed by a single other territory is merged into it, so no territory surrounds
 * another. A territory whose outline would have a hole, or more than 64 corners (the file limit), is split in two
 * across its longer side, and each part that is not one piece becomes a territory of its own.
 *
 * A territory tile: id `ter_<id of its first tile>`, type 'territory', the union outline of its cells, the centre of
 * the cell nearest its middle (so objects stand on the territory even when it is curved), and `innerEdges`, the cell
 * edges inside it, which the renderer and the exports draw as faint lines. innerEdges is not enumerable, so it is
 * never written to project files (the board is rebuilt from its settings when a file is opened).
 *
 * Everything that decides which tiles group together depends only on the tile order, the shared edges and the seed,
 * never on the canvas: positions are compared in units of the board's median edge, rounded.
 */
(function (global) {
    const MAX_CORNERS = 64;
    const LIMITS = { territories: { min: 0, max: 20 }, territorySeed: { min: 0, max: 999999 } };

    function mulberry32(a) {
        return () => {
            a |= 0;
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const sizeOf = (config) => {
        const n = Math.round(Number(config && config.territories));
        return Number.isFinite(n) && n >= 2 ? Math.min(LIMITS.territories.max, n) : 0;
    };

    const signedArea = (vs) => vs.reduce((s, v, i) => { const w = vs[(i + 1) % vs.length]; return s + v.x * w.y - w.x * v.y; }, 0) / 2;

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

    /**
     * The welded corners and edges of the board: corner ids per tile (every tile turned the same way round), and for
     * every edge the tiles on its sides.
     */
    function topology(polygons) {
        const lengths = [];
        let minX = Infinity, minY = Infinity;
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
        // Corners closer than 1/64 of an edge are one corner (the same idea as the adjacency's weld, in board units).
        const corners = new Map();
        const points = [];
        const cornerOf = (v) => {
            const kx = Math.round(((v.x - minX) / unit) * 64), ky = Math.round(((v.y - minY) / unit) * 64);
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                const hit = corners.get(`${kx + dx},${ky + dy}`);
                if (hit !== undefined) return hit;
            }
            corners.set(`${kx},${ky}`, points.length);
            points.push({ x: v.x, y: v.y });
            return points.length - 1;
        };
        const rings = polygons.map((p) => {
            const ids = p.vertices.map(cornerOf).filter((id, i, all) => id !== all[(i + 1) % all.length]);
            return signedArea(p.vertices) < 0 ? ids.reverse() : ids;
        });
        const edgeTiles = new Map();
        rings.forEach((ring, t) => ring.forEach((a, i) => {
            const b = ring[(i + 1) % ring.length];
            const key = a < b ? `${a}_${b}` : `${b}_${a}`;
            const list = edgeTiles.get(key);
            if (list) list.push(t); else edgeTiles.set(key, [t]);
        }));
        const neighbors = polygons.map(() => new Set());
        for (const list of edgeTiles.values()) {
            if (list.length === 2) { neighbors[list[0]].add(list[1]); neighbors[list[1]].add(list[0]); }
        }
        return { unit, minX, points, rings, edgeTiles, neighbors: neighbors.map((s) => [...s].sort((a, b) => a - b)) };
    }

    /** Grows the territories: an array, territory number per tile. */
    function grow(count, neighbors, size, seed) {
        const rnd = mulberry32(seed * 7 + 3);
        const order = Array.from({ length: count }, (_, i) => i);
        for (let i = order.length - 1; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            [order[i], order[j]] = [order[j], order[i]];
        }
        const owner = new Array(count).fill(-1);
        const groups = [];
        const start = (t) => { owner[t] = groups.length; groups.push([t]); };
        order.slice(0, Math.max(1, Math.round(count / size))).forEach(start);
        let free = count - groups.length;
        let next = 0;
        while (free > 0) {
            let grew = false;
            for (let g = 0; g < groups.length; g++) {
                const front = [];
                for (const t of groups[g]) for (const n of neighbors[t]) if (owner[n] === -1 && !front.includes(n)) front.push(n);
                if (!front.length) continue;
                const pick = front[Math.floor(rnd() * front.length)];
                owner[pick] = g;
                groups[g].push(pick);
                free--;
                grew = true;
            }
            if (!grew) {
                while (owner[order[next]] !== -1) next++;
                start(order[next]);
                free--;
            }
        }
        return owner;
    }

    /** The outline loops of a set of tiles: the edges only one of them has, joined end to end. */
    function loopsOf(tiles, topo) {
        const set = new Set(tiles);
        const out = new Map();
        let edges = 0;
        for (const t of tiles) {
            const ring = topo.rings[t];
            ring.forEach((a, i) => {
                const b = ring[(i + 1) % ring.length];
                const key = a < b ? `${a}_${b}` : `${b}_${a}`;
                const inside = topo.edgeTiles.get(key).filter((x) => set.has(x)).length;
                if (inside === 1) {
                    if (!out.has(a)) out.set(a, []);
                    out.get(a).push(b);
                    edges++;
                }
            });
        }
        const loops = [];
        for (const [first] of out) {
            while (out.get(first) && out.get(first).length) {
                const loop = [first];
                let at = out.get(first).shift();
                while (at !== first && out.get(at) && out.get(at).length) {
                    loop.push(at);
                    at = out.get(at).shift();
                }
                loops.push(loop);
            }
        }
        return { loops, edges };
    }

    /** Splits a group of tiles into connected pieces (sharing an edge), each in tile order. */
    function piecesOf(tiles, neighbors) {
        const set = new Set(tiles);
        const seen = new Set();
        const pieces = [];
        for (const t of [...tiles].sort((a, b) => a - b)) {
            if (seen.has(t)) continue;
            const piece = [];
            const stack = [t];
            seen.add(t);
            while (stack.length) {
                const c = stack.pop();
                piece.push(c);
                for (const n of neighbors[c]) if (set.has(n) && !seen.has(n)) { seen.add(n); stack.push(n); }
            }
            pieces.push(piece.sort((a, b) => a - b));
        }
        return pieces;
    }

    /** Groups whose outline is one loop of at most 64 corners; others are split across their longer side. */
    function settle(group, topo, polygons, key) {
        const { loops, edges } = loopsOf(group, topo);
        if ((loops.length === 1 && edges <= MAX_CORNERS) || group.length === 1) return [group];
        const coords = group.map((t) => ({ t, x: key(polygons[t].center.x), y: key(polygons[t].center.y) }));
        const span = (axis) => Math.max(...coords.map((c) => c[axis])) - Math.min(...coords.map((c) => c[axis]));
        const axis = span('x') >= span('y') ? 'x' : 'y';
        coords.sort((a, b) => a[axis] - b[axis] || a.t - b.t);
        const half = Math.ceil(coords.length / 2);
        const parts = [coords.slice(0, half).map((c) => c.t), coords.slice(half).map((c) => c.t)];
        return parts.flatMap((part) => piecesOf(part, topo.neighbors)).flatMap((piece) => settle(piece, topo, polygons, key));
    }

    /** Merges every territory that touches only one other territory and no edge of the board into that one. */
    function mergeEnclosed(owner, topo) {
        for (let pass = 0; pass < 8; pass++) {
            let changed = false;
            const groups = new Map();
            owner.forEach((g, t) => { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); });
            for (const [g, tiles] of groups) {
                const around = new Set();
                let rim = false;
                for (const t of tiles) {
                    const ring = topo.rings[t];
                    ring.forEach((a, i) => {
                        const b = ring[(i + 1) % ring.length];
                        const list = topo.edgeTiles.get(a < b ? `${a}_${b}` : `${b}_${a}`);
                        if (list.length === 1) rim = true;
                        for (const x of list) if (owner[x] !== g) around.add(owner[x]);
                    });
                }
                if (!rim && around.size === 1) {
                    const into = [...around][0];
                    tiles.forEach((t) => { owner[t] = into; });
                    changed = true;
                }
            }
            if (!changed) break;
        }
        return owner;
    }

    /**
     * Drops corners on a straight line between their neighbours (squares in a row), but only where the same territory,
     * or the edge of the board, lies across both edges at the corner: the neighbour then drops the same corner, and
     * the two still share whole edges (which the adjacency needs).
     */
    function straighten(loop, topo, across) {
        const points = loop.map((c) => topo.points[c]);
        const n = loop.length;
        const keep = loop.map((c, i) => {
            const a = points[(i - 1 + n) % n], p = points[i], b = points[(i + 1) % n];
            const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
            const scale = Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y);
            if (Math.abs(cross) > scale * 1e-6) return true;
            return across(loop[(i - 1 + n) % n], c) !== across(c, loop[(i + 1) % n]);
        });
        const out = loop.filter((_, i) => keep[i]);
        return (out.length >= 3 ? out : loop).map((c) => ({ x: topo.points[c].x, y: topo.points[c].y }));
    }

    /** Groups `polygons` into territory tiles. Returns the board unchanged when territories are off. */
    function applyTerritories(polygons, config, colorMap) {
        const size = sizeOf(config);
        if (!size || polygons.length < 2) return polygons;
        const seed = Number.isInteger(config.territorySeed) ? config.territorySeed : 0;
        const topo = topology(polygons);
        const key = (v) => Math.round((v / topo.unit) * 64);
        const owner = mergeEnclosed(grow(polygons.length, topo.neighbors, size, seed), topo);

        const byOwner = new Map();
        owner.forEach((g, t) => { if (!byOwner.has(g)) byOwner.set(g, []); byOwner.get(g).push(t); });
        const groups = [...byOwner.values()]
            .flatMap((tiles) => piecesOf(tiles, topo.neighbors))
            .flatMap((tiles) => settle(tiles, topo, polygons, key))
            .sort((a, b) => a[0] - b[0]);

        const groupOf = new Array(polygons.length);
        groups.forEach((tiles, g) => tiles.forEach((t) => { groupOf[t] = g; }));
        return groups.map((tiles, g) => {
            const { loops } = loopsOf(tiles, topo);
            // The territory across an outline edge, or -1 for the edge of the board.
            const across = (a, b) => {
                const other = topo.edgeTiles.get(a < b ? `${a}_${b}` : `${b}_${a}`).find((t) => groupOf[t] !== g);
                return other === undefined ? -1 : groupOf[other];
            };
            const vertices = straighten(loops[0], topo, across);
            const id = `ter_${polygons[tiles[0]].id}`;
            const middle = centroid(vertices);
            const near = tiles.reduce((best, t) => {
                const c = polygons[t].center;
                const d = (c.x - middle.x) ** 2 + (c.y - middle.y) ** 2;
                return d < best.d ? { d, c } : best;
            }, { d: Infinity, c: polygons[tiles[0]].center });
            const tile = global.GeometryHelpers.createPolygon({ id, type: 'territory', center: { x: near.c.x, y: near.c.y }, vertices, color: colorMap?.get(id) });
            // The cell edges inside the territory, as pairs of points.
            const set = new Set(tiles);
            const inner = [];
            for (const t of tiles) {
                const ring = topo.rings[t];
                ring.forEach((a, i) => {
                    const b = ring[(i + 1) % ring.length];
                    if (a > b) return;
                    const list = topo.edgeTiles.get(`${a}_${b}`);
                    if (list.length === 2 && set.has(list[0]) && set.has(list[1])) inner.push([{ ...topo.points[a] }, { ...topo.points[b] }]);
                });
            }
            Object.defineProperty(tile, 'innerEdges', { value: inner, enumerable: false, writable: true, configurable: true });
            return tile;
        });
    }

    global.GeometryTerritories = { LIMITS, sizeOf, applyTerritories, topology, grow };
})(typeof window !== 'undefined' ? window : globalThis);
