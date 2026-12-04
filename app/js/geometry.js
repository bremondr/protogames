/**
 * PROTOGAMES GEOMETRY
 * --------------------------------------------------------------
 * Aggregates grid builders from geometry submodules (hex, triangle, square)
 * and exposes the public API consumed by the renderer/interaction layers.
 */
(function (global) {
    const helpers = global.GeometryHelpers;
    const hex = global.GeometryHex;
    const tri = global.GeometryTriangle;
    const square = global.GeometrySquare;
    const radial = global.GeometryRadial;
    const random = global.GeometryRandom;
    const jitter = global.GeometryJitter;
    const voronoi = global.GeometryVoronoi;
    const territories = global.GeometryTerritories;

    function buildGrid(config, canvas, colorMap) {
        // A radial board has its own tiles; the tile shape setting does not apply to it.
        if (config.boardShape === 'radial') return radial.buildRadialGrid(config, canvas, colorMap);
        // A random board is a rectangle of the chosen tile shape cut to a generated outline.
        if (config.boardShape === 'random') return random.buildRandomGrid(config, canvas, colorMap, buildGrid);
        switch (config.gridType) {
            case 'triangle':
                return tri.buildTriangleGrid(config, canvas, colorMap);
            case 'square':
                return square.buildSquareGrid(config, canvas, colorMap);
            case 'voronoi':
                return voronoi.buildVoronoiGrid(config, canvas, colorMap, buildGrid);
            case 'hexagon':
            default:
                return hex.buildHexGrid(config, canvas, colorMap);
        }
    }

    /**
     * Builds the tiles, then fits whatever survived clipping into the drawable area. The tiles depend on the settings
     * and on config.generator (see Config.GENERATOR_VERSION); settings without one are built by the current generator.
     */
    function generateGrid(config, canvas, colorMap) {
        return helpers.fitPolygonsToCanvas(finish(buildGrid(config, canvas, colorMap), config, colorMap), canvas);
    }

    /**
     * What every finite board gets after its shape is built: the corner wobble (decided on the whole board, so trimming
     * does not move corners), the hand trimming, then the grouping into territories (of the tiles that are left).
     */
    function finish(polygons, config, colorMap) {
        return territories.applyTerritories(applyTrim(jitter.applyJitter(polygons, config), config), config, colorMap);
    }

    /**
     * Leaves out the tiles the designer trimmed away by hand (boardConfig.trimmed, a list of tile ids; ids the board
     * does not have are ignored). A board is never trimmed to nothing: if every tile is listed, none is removed.
     */
    function applyTrim(polygons, config) {
        const list = config && Array.isArray(config.trimmed) ? config.trimmed : null;
        if (!list || !list.length) return polygons;
        const trimmed = new Set(list);
        const kept = polygons.filter((p) => !trimmed.has(p.id));
        return kept.length ? kept : polygons;
    }

    const neighbors = global.GeometryNeighbors;

    const Geometry = {
        GENERATOR_VERSION: Config.GENERATOR_VERSION,
        generateGrid,
        applyTrim,
        applyJitter: jitter.applyJitter,
        finish,
        isPointInPolygon: helpers.isPointInPolygon,
        findPolygonAtPoint: helpers.findPolygonAtPoint,
        buildAdjacency: neighbors.buildAdjacency,
        buildLocator: neighbors.buildLocator,
        floodFill: neighbors.floodFill,
        neighborhood: neighbors.neighborhood,
        shortestPath: neighbors.shortestPath,
        linePath: neighbors.linePath
    };

    global.Geometry = Geometry;
})(typeof window !== 'undefined' ? window : globalThis);
