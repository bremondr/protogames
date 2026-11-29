# Random map shapes and random tile shapes

> **Status: proposal, being built.** Tracked by [#166](https://github.com/bremondr/protogames/issues/166) (phases #167 to #171), on the branch `claude/random-boards`. Phase 1 (board shape `random`) is described for real in [../SPECIFICATION.md](../SPECIFICATION.md#random-boards); where the two differ, the specification wins (settings are whole numbers 0 to 100, `width` is 4 to 80). Nothing in the app or in [../SPECIFICATION.md](../SPECIFICATION.md) implements it (checked 2026-11-29). An interactive gallery of every option below, with working generators, is at <https://claude.ai/artifact/QhUTgvN9C1MVnpvLa3Fyzy> (private, ask the maintainer for access). When it is built, move what exists into `SPECIFICATION.md` and archive or delete this file (see [README.md](README.md)).

## Summary

Two independent features that can be combined:

1. **Random map shape.** A new board shape, **Random**, cuts the ordinary grid to an outline that a seed generates: an **island**, an **archipelago** or an **island with lakes**. A board can then be **trimmed by hand**: click tiles to remove them or add them back.
2. **Random tile shapes.** Three new tile settings:
   - **Voronoi tiles**: irregular cells. They range from almost hexagons ("organic hexes") to fully irregular regions like Risk or Small World.
   - **Jitter**: the corners of the usual hex, square or triangle grid are nudged, so the board looks hand drawn.
   - **Territories**: random groups of tiles are merged into larger spaces, on any grid.

Every random result comes from a **seed** stored in the board settings, plus a **New seed** button. A saved board, a project file and a share link therefore always rebuild the same tiles, as today.

## Why

- Designers prototyping exploration, island or area-control games want a fresh-looking map without drawing its outline tile by tile.
- Area-control games (Risk, Small World, Root-like regions) use irregular spaces that the current grids cannot express.
- A hand-drawn look (jitter) makes a prototype feel less like graph paper at almost no cost.

Out of scope: random *painting* (terrain generation). The gallery's terrain colours are only for looks. The fixed exotic tilings were shown and not chosen: Cairo pentagons, rhombille, octagons and squares, Penrose.

## Principles

1. **Settings in, tiles out.** Randomness never lives outside `boardConfig`: `seed` plus the other settings fully decide the tiles and their ids (see "Generator versions" in the specification).
2. **Deterministic across browsers.** Random numbers and noise use integer hashing and plain arithmetic, never `Math.random`. Trigonometry is avoided where its result decides whether a tile exists (`sin` and `cos` may round differently between engines; `sqrt` does not).
3. **Ids that survive changes.** Ids come from the underlying lattice, so moving the *Amount of land* slider or trimming does not move paint to other tiles.
4. **Shared edges.** New tiles share exact vertices, so the existing adjacency (`geometry/neighbors.js`, welding at 0.05 px) drives fill, line, flood and playtest moves unchanged.
5. **Map shape and tile shape stay independent.** Any outline works with any tile setting, as far as the combination makes sense (see the matrix below).

## Part 1: Random map shape (phase 1)

### Board shape `random`

A rectangle of the chosen tile shape, `width` tiles across and as many down, cut to a generated outline like the country board. Tiles keep the ids of that rectangle grid. It works for hexagon, square and triangle tiles, both orientations.

| Setting | Meaning |
|---|---|
| `randomMap` | `"island"`, `"archipelago"` or `"lakes"` |
| `seed` | Whole number 0 to 999999. New boards and **New seed** pick one at random; it is shown and can be typed |
| `roughness` | 0 to 1 (default 0.6): how ragged the coast is (noise frequency and strength) |
| `land` | 0 to 1 (default 0.5): shifts the threshold, so more or less of the rectangle is land |
| `lakeMode` | `"hole"` (default) or `"water"`, for `randomMap: "lakes"` only (see Decisions) |
| `width` | Tiles across, like a rectangle (limits as for rectangles) |

Generation, for each tile centre `(u, v)` normalised to −1…1:

- **Island**: `score = 0.9·(1 − d²) + (fbm(u, v) − 0.5)·(0.4 + 1.8·roughness) + shift(land)`. Keep the tile when `score > 0.32`. Only the largest connected piece is kept, so the board is always connected.
- **Archipelago**: higher-frequency noise with a weaker pull to the middle. Every piece of at least 3 tiles is kept.
- **Island with lakes**: the island, minus tiles where a second noise field is high and `score` is well inside the coast. Lakes are **holes** in the board, not water tiles. Painting water stays the designer's choice.

`fbm` is 4 octaves of value noise over an integer hash of the seed (as in the gallery). Unit tests pin golden tile counts per seed, like `tests/generatorVersion.test.js`.

**UI.** "Random" appears in the board picker with a live picture, like the other shapes. Its form has the map type, roughness, land, size, the seed field and **New seed**. Changing a setting on a painted board warns the way other shape changes do. Paint on surviving ids is kept.

### Hand-trim (phase 2)

A **Trim board** mode in the board settings: click or drag over tiles to remove them. Removed tiles show as dashed outlines and can be clicked back. It works on **every finite board shape**, not only random ones. Infinite boards don't need it: they only keep drawn tiles anyway.

- Stored as `boardConfig.trimmed`: a sorted list of removed tile ids. On regeneration it is applied after the generator, so it survives window resizes, files and links. Ids that no longer exist are ignored.
- A tile can only be added back if the generator makes it. For a random board that is any tile of its rectangle, so ghosts show the whole rectangle, and adding a tile is stored as `boardConfig.restored`, a list of ids. For other shapes, only previously removed tiles come back.
- Share links carry the lists in `c`, ids dot-separated as the infinite `i` field does. Lists are capped at 5,000 ids. Over that, the Share dialog offers the project file, as it does for oversized boards.
- Built as click-to-toggle (no drag). The undo history stores colours only, so trimming is not an undo step; **Restore all** and clicking a dashed outline undo it instead (see the specification).

## Part 2: Random tile shapes (phase 3)

### Jitter (any grid)

`boardConfig.jitter`: 0 to 1, default 0 (absent means 0, so no existing board changes and no generator bump is needed). After the grid is built and **before** `fitPolygonsToCanvas`, every distinct vertex moves by at most `0.22 × edge length` in a direction hashed from the seed and the vertex's lattice position. Shared vertices move together, so ids, neighbours and tile counts are unchanged; only the drawing changes. Works with every board shape, including radial and country. Infinite boards need the lattice position, which their ids already encode.

Point-in-tile hit testing and exports already use the polygon vertices, so they need no change. Textures that assume a regular hexagon (`textures.js`) are clipped to the tile, as they already are for clipped country tiles.

### Voronoi tiles (new tile shape)

A new tile shape, **Irregular**, next to hexagon, square and triangle.

| Setting | Meaning |
|---|---|
| `irregularity` | 0 to 1: how far each site moves from its hex-lattice position (0 gives hexagons, about 0.45 "organic hexes", 1 fully irregular) |
| `relax` | 0 to 6 Lloyd steps, which even out the tile sizes (default 2) |
| `seed` | Shared with the random map shape |

- Sites start on a pointy hex lattice covering the board's bounding box, one per future tile. They move by a seeded offset (no trigonometry: a rejection-sampled point in the unit disc), then get `relax` Lloyd steps. Cells are clipped to the box.
- **Id = the hexagon's id under `vor_`** (built that way; see the specification). It stays the same whatever the irregularity, so changing the slider reshapes painted tiles without losing their paint.
- The board shape then keeps the cells whose **centroid** lies inside the outline: rectangle, circle, hexagon, country or random. The centre and orientation settings don't apply. A cell has at most 64 vertices, the project file limit (in practice 4 to 9).
- Implementation: half-plane clipping of the box by the bisectors to the nearest sites, without a library. About 100 lines in `app/js/geometry/voronoi.js`, pure and testable in Node. Vertices from neighbouring cells agree within far less than the 0.05 px weld. Delaunator (a single ISC-licensed file) is the fallback if speed demands it; it would go in `app/lib/`, not `app/vendor/`, which is reserved for web-kit modules. Target: a board of 2,000 cells with 2 Lloyd steps in under 150 ms.
- The neighbour count varies (3 to 9, average about 6). The gallery's explorer shows the range per setting. Line-tool paths still use `shortestPath` over the adjacency graph, so they still work.

### Territories (any tile shape)

`boardConfig.territories`: 0 (off), 3, 6 or 10, the average number of tiles per territory. Applied last, after the map shape and trimming:

1. Seeded round-robin growth, from `territorySeed`. `K = n / avg` seed tiles; each territory in turn takes a random unclaimed neighbour, until every tile belongs to one. Tiles in unreached pieces start new territories.
2. A territory enclosed by a single other territory is merged into it, so no space has a hole. The project file stores one ring per tile.
3. Each territory becomes **one tile**: the union of its cells, traced from the edges that appear once. Collinear points are dropped (squares). Its id is `ter_<id of its seed tile>`. It carries `innerEdges`, the cell edges inside it, which are drawn as faint lines (see Decisions).
4. A territory with more than 64 vertices, which is possible with large Voronoi territories, is split at its longest axis and both halves are grown again. If that fails, the size step goes down.

Because the territories replace the cells, painting, objects and playtest work on territories with no other change. Paint on a board where territories are switched on or off is **not** carried over (the ids differ). The UI warns, as it does when changing tile shape.

## How the parts combine

| | Rect / circle / hexagon / country | Random map | Hand-trim | Radial | Infinite |
|---|---|---|---|---|---|
| Hex / square / triangle | today | phase 1 | phase 2 | n/a | today |
| + Jitter | phase 3 | phase 3 | yes | yes | later |
| Voronoi | phase 3 | phase 3 | yes | n/a | no (would need a never-ending site field) |
| + Territories | phase 3 | phase 3 | before grouping | no | no |

## Format and versions

- **Project format version 10.** New optional `boardConfig` fields: `seed`, `randomMap`, `roughness`, `land`, `lakeMode`, `trimmed`, `restored`, `jitter`, `irregularity`, `relax`, `territories`, `territorySeed`, plus `boardShape: "random"` and `gridType: "voronoi"`. The migration from v9 adds nothing; validation checks ranges and list lengths. An older app refuses the file as saved by a newer version, as usual.
- **Share link version 7** for any board that uses one of the new fields, so older apps refuse it with the existing message.
- **Generator version:** not bumped. All new behaviour hangs off new settings, so existing settings produce the same tiles. Any later change to the random generators themselves is a new generator version, under the existing rule.
- **The 20,000-tile limit** applies as everywhere. Estimate a random board from `width²`, a Voronoi board from its lattice size.

## Phases

| Phase | Contents | Rough size |
|---|---|---|
| 1 | Seeded noise and RNG module, board shape `random` (island, archipelago, lakes) for the three grids, picker preview, form, format v10, link v7, tests with golden counts | medium |
| 2 | Hand-trim on all finite boards (`trimmed`, `restored`), undo, ghosts, link encoding | medium |
| 3a | Jitter on all grids | small |
| 3b | Voronoi tile shape with its form and picker previews | medium-large |
| 3c | Territories with polygon union and limits | medium |

3a can ship before 1 if a quick visible win is wanted; it touches no format apart from one optional field.

## Decisions (2026-11-29)

1. **Lakes: holes or water, the designer chooses.** `lakeMode`: `"hole"` (default) cuts lakes out of the board; `"water"` keeps them as tiles painted with the palette's water colour (the swatch labelled Water, else the first blue-ish swatch; plain blank if the palette has none). Water lakes are ordinary painted tiles: repainting them is allowed and survives regeneration by id.
2. **One seed, plus a separate territory seed.** `seed` decides the map and the tiles; `territorySeed` decides only the grouping. **New seed** changes both; **Reshuffle territories** changes only `territorySeed`, so the coast and the cells stay put.
3. **Inner cell lines are always drawn inside territories**, thinner and fainter than territory borders, on screen and in PNG, SVG and print exports. A territory tile carries the cell edges inside it as `innerEdges` (regenerated from the settings, never saved in files or links).
4. **Next step:** one tracking issue with one sub-issue per phase, built on its own branch.
