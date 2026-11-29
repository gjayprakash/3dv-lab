# Items still waiting for a mesh

**47 of 106** catalogue items have a real downloaded mesh. The rest draw
their parametric stand-in, which is composed geometry at the right size, not a box.

## Why the rest cannot simply be downloaded

Two CC0 libraries were searched exhaustively. Poly Haven's 521 models were
matched against every row; Sketchfab's CC0 downloadable search returns **zero**
results for mandap, wedding arch, toran, palanquin, flower wall, jhula and
shamiana, while returning ten each for chair, elephant, statue and table — so
the filter works and the assets genuinely are not there. Mandaps exist on
Sketchfab under unstated licences and mostly not downloadable, which is not
something we may redistribute.

The gap is not laziness of search. It is that generic furniture is well served
by CC0 and Indian wedding decor is not served at all.

## Tried, and rejected by the ingest

| item | asset tried | fill of its box |
|---|---|---|
| `candelabra` | [brass_candleholders](https://polyhaven.com/a/brass_candleholders) | 100% × 33% × 35% — a candleholder set, not a 1.2 m candelabra |
| `centerpiece` | [brass_vase_01](https://polyhaven.com/a/brass_vase_01) | 40% × 100% × 40% — a single tall vase in a wider arrangement |
| `dessert-wall` | [wooden_display_shelves_01](https://polyhaven.com/a/wooden_display_shelves_01) | 7% × 33% × 100% — one shelf unit against a wall of shelving |
| `diya-row` | [brass_diya_lantern](https://polyhaven.com/a/brass_diya_lantern) | 3% × 100% × 13% — one 12 cm diya in a row 90 cm long |
| `foliage-hedge-panel` | [shrub_03](https://polyhaven.com/a/shrub_03) | 100% × 20% × 33% — a low shrub against a 1.8 m panel |
| `moss-runner` | [moss_01](https://polyhaven.com/a/moss_01) | 40% × 100% × 18% — a moss clump against a 2 m runner |

Each describes a *group* — a row, a cluster, a wall of them — where the asset
is one object. Tiling one mesh across the footprint would fix all six at once,
and is the obvious next thing for the ingest to learn.

## No free source found (53)

**Structures** — `floral-tunnel`, `mandap-four-pillar`, `mandap-domed`, `stage-backdrop`, `moon-gate-arch`, `pergola`, `jharokha-frame`, `led-video-wall`, `draped-cabana`

**Florals** — `floral-arch`, `flower-wall`, `pedestal-arrangement`, `mandap`, `marigold-garland`, `floral-cloud`, `jasmine-string-curtain`, `toran-door-garland`, `genda-phool-backdrop`, `floral-candelabra`, `garland-swag`

**Props** — `seating-chart-board`, `jhoola-swing`, `palki-palanquin`, `chattri-umbrella`, `peacock-statue`, `fog-machine`

**Drapery** — `drape-panel`, `ceiling-drape`, `saree-drape-panel`, `tented-ceiling-radial`, `shimmer-backdrop-curtain`

**Lighting** — `string-lights`, `uplight`, `floor-lamp`, `edison-bulb-cluster`, `neon-sign`, `gobo-pinspot`, `fairy-light-curtain`

**Flooring** — `carpet`, `aisle-runner`, `dance-floor`, `stage-riser`, `mirror-dance-floor`, `rangoli-medallion`, `red-carpet-entry`, `stepped-stage-platform`

**Stations** — `bar-counter`, `live-food-counter`, `cake-tower`

**Greenery** — `banana-tree-pair`, `coconut-frond-swag`

**Seating** — `ghost-chair`, `majlis-floor-seating`

## What would actually fix these

1. **Materials, not meshes.** A curtain's realism is almost entirely its fabric:
   sheen, weave normal, roughness. There is no curtain mesh to download — even
   paid ones are simulated cloth — but there are 43 CC0 fabrics and 997 CC0
   HDRIs on the same API the meshes came from. Real materials and image-based
   lighting on the stand-ins is the largest realism gain available for free.
2. **Generated meshes.** The schema already anticipates this: `DecorItem` has
   `source`, `sourceMoodBoardId`, `sourceObjectId` and a status that generation
   moves a piece through.
3. **Bought or commissioned**, with a licence that permits redistribution in a
   product — which most marketplace licences do and some do not.
