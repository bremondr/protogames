/**
 * Shared geometry helpers: polygon creation, outline clipping, primitive vertex
 * builders, and hit-testing utilities.
 */
(function (global) {
    /** Bounding box { minX, maxX, minY, maxY } of a list of points. */
    function boundsOf(points) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const p of points) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
        }
        return { minX, maxX, minY, maxY };
    }

    function createPolygon({ id, type, center, vertices, color, metadata = {} }) {
        const bounds = boundsOf(vertices);

        return {
            id,
            type,
            center,
            vertices,
            color: color || Config.DEFAULT_FILL,
            bounds,
            ...metadata
        };
    }

    /**
     * Midpoint of a vertex list's bounding box. Unlike the centroid, this is the
     * same for upward and downward triangles in a row, so clipping a triangle
     * grid to an outline stays symmetric.
     */
    function boundsCenter(vertices) {
        const { minX, maxX, minY, maxY } = boundsOf(vertices);
        return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    }

    /**
     * Scales and translates a finished polygon set so the tiles that actually
     * remain after clipping fill the drawable area (canvas minus padding and the
     * tool bar clearance) and are centered in it. Generators can therefore lay
     * tiles out at any scale; this guarantees nothing overflows or sits off-center.
     */
    function fitPolygonsToCanvas(polygons, canvas) {
        if (!canvas || !polygons.length) return polygons;
        const { minX, maxX, minY, maxY } = boundsOf(polygons.flatMap((polygon) => polygon.vertices));
        const width = maxX - minX;
        const height = maxY - minY;
        const availableWidth = canvas.width - Config.CANVAS_PADDING * 2;
        const availableHeight = canvas.height - Config.CANVAS_PADDING * 2 - Config.TOOLBAR_CLEARANCE;
        if (width <= 0 || height <= 0 || availableWidth <= 0 || availableHeight <= 0) return polygons;

        const scale = Math.min(availableWidth / width, availableHeight / height);
        const sourceX = (minX + maxX) / 2;
        const sourceY = (minY + maxY) / 2;
        const targetX = canvas.width / 2;
        const targetY = Config.CANVAS_PADDING + availableHeight / 2;
        const map = (p) => ({ x: (p.x - sourceX) * scale + targetX, y: (p.y - sourceY) * scale + targetY });

        for (const polygon of polygons) {
            polygon.vertices = polygon.vertices.map(map);
            polygon.center = map(polygon.center);
            polygon.bounds = boundsOf(polygon.vertices);
            // Territory tiles carry the cell edges inside them (geometry/territories.js); they move with the corners.
            if (polygon.innerEdges) polygon.innerEdges = polygon.innerEdges.map(([a, b]) => [map(a), map(b)]);
        }
        return polygons;
    }

    function shouldIncludePolygon(center, boardMetrics) {
        if (!boardMetrics) return true;
        if (boardMetrics.circle) {
            return isPointInCircle(center, boardMetrics.circle);
        }
        if (boardMetrics.outline) {
            return isPointInPolygon(center, boardMetrics.outline);
        }
        return true;
    }

    function createBoardMetrics(offsetX, offsetY, width, height, config, orientationHint) {
        const bounds = { x: offsetX, y: offsetY, width, height };
        let outline = null;
        let circle = null;

        switch (config.boardShape) {
            case 'hexagon': {
                const orientation = orientationHint && orientationHint.includes('pointy') ? 'pointy-top' : 'flat-top';
                outline = createBoardHexOutline(bounds, orientation);
                break;
            }
            case 'triangle':
                outline = createBoardTriangleOutline(bounds, config.triangleOrientation || 'point-up');
                break;
            case 'circle':
                circle = {
                    cx: offsetX + width / 2,
                    cy: offsetY + height / 2,
                    radius: Math.min(width, height) / 2
                };
                break;
            default:
                break;
        }
        return { bounds, outline, circle };
    }

    function createBoardHexOutline(bounds, orientation) {
        const { x, y, width, height } = bounds;
        if (orientation === 'pointy-top') {
            return [
                { x: x + width / 2, y },
                { x: x + width, y: y + height * 0.25 },
                { x: x + width, y: y + height * 0.75 },
                { x: x + width / 2, y: y + height },
                { x: x, y: y + height * 0.75 },
                { x: x, y: y + height * 0.25 }
            ];
        }
        return [
            { x: x + width * 0.25, y },
            { x: x + width * 0.75, y },
            { x: x + width, y: y + height / 2 },
            { x: x + width * 0.75, y: y + height },
            { x: x + width * 0.25, y: y + height },
            { x: x, y: y + height / 2 }
        ];
    }

    function createBoardTriangleOutline(bounds, orientation) {
        const { x, y, width, height } = bounds;
        if (orientation === 'point-down') {
            return [
                { x: x, y },
                { x: x + width, y },
                { x: x + width / 2, y: y + height }
            ];
        }
        return [
            { x: x + width / 2, y },
            { x: x + width, y: y + height },
            { x: x, y: y + height }
        ];
    }

    function isPointInCircle(point, circle) {
        const dx = point.x - circle.cx;
        const dy = point.y - circle.cy;
        return dx * dx + dy * dy <= circle.radius * circle.radius;
    }

    /**
     * What a hexagon or circle board is built around: 'tile' (one tile in the middle, so layer 1 is that tile) or 'point'
     * (the corner where tiles meet, so layer 1 is the 3 hexagons, 6 triangles or 4 squares around it). Boards saved before
     * the choice existed have none: triangle tiles were always built around a point, the others around a tile.
     */
    function resolveCenter(config) {
        if (config.center === 'tile' || config.center === 'point') return config.center;
        const central = config.boardShape === 'hexagon' || config.boardShape === 'circle';
        return central && config.gridType === 'triangle' ? 'point' : 'tile';
    }

    /**
     * The generator version a board is built with: the one stored in its settings, or the current one for settings
     * that carry none (previews, tests). A version this app does not know is built with the current generator.
     */
    function generatorOf(config) {
        const version = config && config.generator;
        return Number.isInteger(version) && version >= 1 && version <= Config.GENERATOR_VERSION ? version : Config.GENERATOR_VERSION;
    }

    /**
     * A distance limit for a disc that no tile sits exactly on. Takes the achievable squared distances from the middle
     * and a wanted squared limit, and returns a squared limit halfway between the two achievable values around it
     * (rounding makes values that differ only by float noise count as one).
     */
    function limitBetween(squaredDistances, wantedSquared) {
        const unique = [...new Set(squaredDistances.map((d) => Math.round(d * 1e6) / 1e6))].sort((a, b) => a - b);
        const above = unique.findIndex((d) => d > wantedSquared);
        if (above < 0) return unique[unique.length - 1] + 0.5;
        if (above === 0) return unique[0] / 2;
        return (unique[above - 1] + unique[above]) / 2;
    }

    function normalizeBoardDimensions(config) {
        const width = Math.max(1, Math.round(config.width));
        const height = Math.max(1, Math.round(config.height));
        const size = Math.max(1, Math.round(config.size || width));
        const radius = Math.max(0, Math.round(config.radius ?? 0));

        switch (config.boardShape) {
            // Legacy: before project format 5 a square board was its own shape (size x size). Old share links
            // still name it, so it is still understood here; everything saved or generated now says 'rectangle'.
            case 'square':
                return { cols: size, rows: size };
            case 'triangle':
                return { cols: size, rows: size };
            case 'hexagon':
            case 'circle': {
                // Built around a tile the board is 2 * radius + 1 tiles across, around a point 2 * radius + 2.
                const diameter = radius * 2 + (resolveCenter(config) === 'point' ? 2 : 1);
                return { cols: diameter, rows: diameter };
            }
            default:
                return { cols: width, rows: height };
        }
    }

    function createHexVertices(center, size, orientation) {
        const vertices = [];
        const rotation = orientation === 'pointy-top' ? Math.PI / 6 : 0;
        for (let i = 0; i < 6; i++) {
            const angle = rotation + (Math.PI / 3) * i;
            vertices.push({
                x: center.x + size * Math.cos(angle),
                y: center.y + size * Math.sin(angle)
            });
        }
        return vertices;
    }

    function createSquareVertices(center, size) {
        const half = size / 2;
        return [
            { x: center.x - half, y: center.y - half },
            { x: center.x + half, y: center.y - half },
            { x: center.x + half, y: center.y + half },
            { x: center.x - half, y: center.y + half }
        ];
    }

    function createTriangleVertices(origin, size, pointingUp) {
        const height = (Math.sqrt(3) / 2) * size;
        if (pointingUp) {
            return [
                { x: origin.x + size / 2, y: origin.y },
                { x: origin.x, y: origin.y + height },
                { x: origin.x + size, y: origin.y + height }
            ];
        }
        return [
            { x: origin.x + size / 2, y: origin.y + height },
            { x: origin.x, y: origin.y },
            { x: origin.x + size, y: origin.y }
        ];
    }

    function isPointInPolygon(point, vertices) {
        let inside = false;
        for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
            const xi = vertices[i].x;
            const yi = vertices[i].y;
            const xj = vertices[j].x;
            const yj = vertices[j].y;

            const intersect =
                yi > point.y !== yj > point.y &&
                point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;

            if (intersect) {
                inside = !inside;
            }
        }
        return inside;
    }

    function findPolygonAtPoint(point, polygons) {
        let candidate = null;
        let smallestDistance = Infinity;

        for (const polygon of polygons) {
            const { bounds } = polygon;
            if (
                point.x < bounds.minX ||
                point.x > bounds.maxX ||
                point.y < bounds.minY ||
                point.y > bounds.maxY
            ) {
                continue;
            }
            if (isPointInPolygon(point, polygon.vertices)) {
                const distance = Math.hypot(point.x - polygon.center.x, point.y - polygon.center.y);
                if (distance < smallestDistance) {
                    smallestDistance = distance;
                    candidate = polygon;
                }
            }
        }
        return candidate;
    }

    global.GeometryHelpers = {
        createPolygon,
        boundsCenter,
        fitPolygonsToCanvas,
        shouldIncludePolygon,
        createBoardMetrics,
        createBoardHexOutline,
        createBoardTriangleOutline,
        isPointInCircle,
        resolveCenter,
        generatorOf,
        limitBetween,
        normalizeBoardDimensions,
        createHexVertices,
        boundsOf,
        createSquareVertices,
        createTriangleVertices,
        isPointInPolygon,
        findPolygonAtPoint
    };
})(typeof window !== 'undefined' ? window : globalThis);
