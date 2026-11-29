# Wedding Venue Studio

One workspace for planning a wedding venue in 3D.

Upload a **vector floor plan PDF** and its walls are extruded into a room. Theme
each wall and the floor, drop in decor, then orbit the result or walk through it
at eye level — and crawl, to check sightlines under the tables.

Colours come from a **mood board PDF** when you upload one: the palette is
extracted from its pixels and replaces the built-in themes. Until then, seven
wedding palettes ship as presets.

React + Vite + TypeScript (strict), react-three-fiber, Rapier physics, Zustand,
Tailwind CSS.

## Quick start

```bash
npm install && npm run dev
```

Demo files ship in `public/`: `sample-floor-plan.pdf` (a vector plan) and
`sample-mood-board.pdf` (a colour board with a keyword text layer).

| Script | |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Typecheck + production build |
| `npm run typecheck` | Types only |

## Using it

1. **Floor Plan** — choose one from your library. Plans are uploaded once under
   **Floor Plans** and reused across venues; the picker also accepts a new PDF
   so you never have to leave a project to add one. Set "Longest side" if the
   scale looks wrong; a PDF records no real-world size, so that is the one
   number you have to supply. A dropped PDF is shown before it is saved; **Clean
   with AI** hands the drawing to a vision model that removes furniture and
   annotations, finds the entrance and straightens walls — nothing is sent
   unless you click it, the original reading is kept, and the library card's
   **Revert** puts it back.
2. **Mood Board** *(optional)* — choose one from your library. Boards are
   uploaded once under **Themes** and reused across venues; the picker also
   accepts a new PDF so you never have to leave a project to add one.
3. **View** — Orbit to arrange, Walk to inspect, Tour to play an automatic
   flythrough. In Walk: `WASD` move, `Shift` sprint, `Space` jump, `C` /
   `Left Ctrl` crawl, `Esc` release the mouse. In Tour: play/pause, restart, and
   a slider to jump to any shot.
4. **Theme** — pick a wedding palette, or see the one extracted from your board.
5. **Surfaces** — select a wall (in the list or by clicking it in the room) and
   paint it, or apply the mood board image as a texture.
6. **Decorate with AI** — pick a layout (Ceremony, Reception, Cocktail, Both)
   and a density, add a note if you like — "white and black", "more florals,
   softer lighting" — and press the button. The stylist designs the room from
   the floor plan, the mood board and your notes; nothing is applied first. If
   you have chosen a preset, it refines that instead. Try another, Undo, or
   clear just the AI items. Needs `MESH_API_KEY` on the API; without it the
   button says so and the presets still work.
7. **Decor** — drag a card into the room, or click it then click where it goes.
8. **Placed Items** — select, duplicate, hide, delete, recolour, move, rotate.
   Items the planner placed are ordinary items here.
9. **AI Usage** — every call to the stylist and the drafter, with its tokens,
   cost, latency and outcome: a receipt under each answer, a running total
   for the tab in the studio's header, and a dashboard by day, feature, model
   and project with a CSV export. A cost marked ≈ is estimated from the price
   list until Mesh confirms the charge.

## How it works

### The ground

A grid ground is always present, whether or not a plan is loaded. Empty, it is
the stage: something for the camera to orbit, establishing scale and the
up-direction. With a plan loaded it stays as the ground *around* the building,
so the venue reads as standing somewhere rather than floating in a void, and the
1 m grid remains usable as a ruler while arranging decor. It sits a centimetre
below y=0 — the venue's own floor slab is exactly at 0, and two coplanar
surfaces would z-fight across the whole floor.

Loading a plan re-aims the camera *imperatively*. Keying the `<Canvas>` on the
framing would tear down the WebGL context and rebuild every geometry just to
move a camera.

### The venue is your floor plan

There is no separate room model and no generic shell. `VenueShell` extrudes the
parsed `wallPaths` into **one mesh per wall run**, so each wall carries its own
material and can be themed on its own, with floor and ceiling slabs sized to the
plan's extents closing the space.

That same geometry is the collision geometry: it is wrapped in one fixed Rapier
body with a trimesh per mesh, rather than a second invisible collision copy that
could drift out of step with what is on screen. Decor gets colliders too — per
*child mesh*, not one hull per item, which is what leaves the gap under a table
open for the 0.4 m crawl stance.

Surfaces are therefore *derived*, not fixed: the sample plan yields eleven —
`Perimeter 1`, `Wall 2`…`Wall 9`, `Floor / Carpet` and `Ceiling`. Load a
different plan and the list changes with it. Only explicitly themed surfaces are
stored; everything else falls back to its kind's default, so a new plan needs no
state migration.

Camera framing and the shadow camera are both fitted to the plan's extents,
rather than to a fixed vantage point that would sit inside a small venue or
miles away from a large one.

### Mood board ingestion

`src/utils/moodBoard.ts` rasterises page 1 and reads the palette out of the
pixels — a mood board is a picture, so its colours live there rather than in
path operators (which is what the floor-plan parser reads).

Extraction buckets sampled pixels into a 4-bit-per-channel histogram, ranks
buckets by population, and takes the most common colours that are *mutually
distinct* under a redmean distance — otherwise a beige collage returns eight
shades of beige. A first pass discards paper-white, near-black and washed-out
greys as background; if that leaves too little, a second pass keeps them,
because a deliberately monochrome board is a real answer rather than a failure.

The page's text layer is matched against decor keywords to pin likely items to
the top of the library under "From your mood board". Image-only boards yield
nothing there, which is expected — the whole library stays browsable.

**Failure is never fatal.** The store seeds a built-in palette, so the theme
controls work before any upload and after a broken one.

### Where uploaded files live

Floor plan and mood board PDFs, and the images the browser renders from them
at upload — the plan's wall-drawing thumbnail, the board's thumbnail and its
full-page preview — are in an S3 bucket, not in Postgres. The bucket is
public-read with unguessable keys (`floorplans/<owner>/<uuid>.pdf`) and no
listing, so a stored file is a plain URL the browser opens directly; the API
holds a write-only key and only ever puts and deletes
(`apps/api/src/storage`). Each row keeps the URL for reading and the object
key for deleting with the row. The objects are written before the row, so a
row never exists without its files, and deleting a row removes all of them.

The bucket is required. Without the four `AWS_*`/`S3_BUCKET` variables an
upload answers 503 naming them, and everything else keeps working. Nothing
about a file passes through the API on the way out: a list of boards is a
list of small image URLs the browser caches, the PDF viewer fetches the
bucket directly, and the stylist is handed the preview's URL rather than its
bytes — an image URL is forwarded to the model gateway only when it points
into our own bucket, since a gateway fetches whatever it is given.

Rows created before the bucket existed are moved by a one-off script,
`npm run storage:move -w @venue/api`, run against the database before this
release is deployed to it; the migration that drops the old byte and data-URL
columns refuses to run while any row is still unmoved, so a deployment cannot
lose a file by skipping that step. See DEPLOY.md.

### Decorate with AI

One rule, and the whole feature follows from it: **the model decides taste,
deterministic code decides geometry.** The model never returns a coordinate.

The client builds a `RoomBrief` — wall segments, the open axis Walk mode
already computes, the largest clear rectangle, the palette, the mood board's
first page and the decor catalogue — and the API asks the model for a
`DecorationPlan`: a style name, four surface colours, a focal wall, and up to
twelve *zones*. A zone is a rule, not a position: "rows of ceremony chairs",
"a grid of dining tables with chairs as companions", "chandeliers overhead".
`utils/decorate/expand.ts` turns each zone into `PlacedDecor` in plan space,
one pure function per zone type, and `validate.ts` drops any floor item whose
rotated footprint meets a wall or an item placed before it — a separating-axis
test, in zone order, so the arch and the runner win over a chair. Flooring,
wall and ceiling pieces, and anything raised off the floor (a centrepiece on a
table, an arch on a riser), never block and are never dropped for overlap,
only for lying outside the plan. Round pieces declare `shape: 'round'` and
collide as circles: a round table stored as its bounding square has corners it
does not have, and they collide with the diagonal chairs.

**Where** furniture may go is the floor raster in `floor.ts`: half-metre cells
clear of walls, flood-filled from the Walk spawn point, so the room is
whatever shape the walls make — alcove included — and the side rooms fall out
as the open regions you cannot reach. The first version grew one axis-aligned
rectangle from the spawn and filled a fraction of any real hall.

**How many** is the room's decision, not the model's. A zone with no count
fills its share of the free floor for the requested density (`DENSITY_FILL`:
35 / 60 / 90 %). A model guessing "eight tables" cannot know the hall seats
twenty; the lattice can. The model is sent only what taste needs — the room in
words (area, width, depth, side rooms), the palette, the catalogue by name and
category, and two pictures — and answers in a dozen zones. The pictures are
the couple's mood board and the parsed plan itself: rooms filled and labelled
with the ids the answer must use, openings marked, each room's head wall
outlined. Drawing the parse rather than the original PDF is the point — the
stylist and the expander then reason about the same room, including where the
parse is wrong.

The stylist is `openai/gpt-5.6-luna` by default (`MESH_MODEL`), with
`google/gemini-3.1-flash-lite` tried once if its answer is not JSON — a different
vendor, so one house's blind spot is not retried into. It *is* a thinking
model, which an earlier 4,000-token cap could not afford: Gemini 2.5 Flash
spent its entire completion budget reasoning — 1,150 tokens under a 1,200 cap,
3,840 under 4,000 — and never wrote the plan, so every press failed and was
paid for. The answer was headroom rather than a smaller model: the request
allows 16,000 completion tokens, tokens are billed as used, and a reply that
still hits the cap is recorded as "cut off at the token cap", not "not JSON".

Both models were picked by sending them the schema and reading the keys that
came back, not by trusting the gateway's `supports_structured_output` flag —
which is wrong for `google/gemini-3.1-pro`. Handed this schema it answers
`{ hall, rooms }`: valid JSON, none of it ours, so every plan it wrote was
thrown away as having no usable zones and billed at $2/$12 per million.
Thinking models also write their reasoning into `message.content` inside a
`<think>` block and the JSON after it, which is why `mesh/reply-json.ts`
peels reasoning, then a fence, then prose, in that order.

Wall coordinates never leave the client — the plan image is a picture, not a
survey.

The stage is one zone because it is one idea: riser against the head wall, a
flower wall or drapes behind it, the arch and a sweetheart table on it — or a
mandap centred on it, which takes the whole riser — pedestal florals flanking
it. A riser with nothing on or behind it is a box.

Because every placed item is an ordinary `PlacedDecor`, selecting, moving,
recolouring and deleting work on them with no changes; `aiPlaced` marks them
only so "Clear AI items" can leave the user's own alone.

The API validates the plan in code after the schema does, since a schema
constrains shape, not meaning: decor ids are checked against the catalogue the
client sent, hexes are snapped to the nearest palette swatch, the focal wall
must be a wall from the brief, and counts are scaled to a per-density cap. The
catalogue travels with every request so the API holds no copy of it. Nothing
is persisted; the plan lives on only as decor in the project's scene.

**Two moves, in order: a preset, then the stylist.** A preset is a complete
dressing applied in one click, instantly and without a model. Without a mood
board they are the built-ins (`presets.ts` — Royal Mandap, Grand Reception,
Sangeet Night, Vows & Feast). With a board, the couple has the stylist
*design* presets from it: one model call, and the answer is saved in the
library (`decor_presets`, filed under the board; `POST /api/presets/generate`),
so it can be applied to any floor plan again for free — the plan is zones and
colours, never coordinates, so the same preset dresses any room. Deleting the
board deletes its presets. The built-ins stay a step behind as a fallback.
"Decorate with AI" stands on its own: with no preset chosen it designs the
room from nothing — the floor plan, the board, the notes, the chosen layout
and density — and the answer is applied as it comes. Only when the user has
chosen a preset does it *refine* instead: that plan is sent as `base`, the
model is told to keep every zone and make it richer, and `refine.ts` folds the
answer back over the base in code — every base zone survives with its pieces,
taking only colours and light from the model; zones the model adds are kept
as layers, and a structural zone (a second table grid) is added only where the
base has none. If the call fails — no key, gateway down, unusable answer —
whatever was in the room simply stays, with the error beside it. The snapshot
Undo restores is taken once and held across the preset, the design and "Try
another", so Undo returns to the user's own arrangement.

**The notes outrank the house style.** Colours a couple names in the notes
are read with a fixed vocabulary (`NAMED_COLOURS`, `coloursNamed` in the
shared package — "white", "black", "royal blue", "rose gold" …), added to the
palette the model is given and listed to it as requested, and the API snaps
the answer against that same extended palette, so "white and black" comes
back white and black rather than the board's nearest swatch.

**The concept is always an Indian wedding.** Reds and maroons, marigold and
saffron, gold on every frame, rod and pillar, magenta, royal blue and peacock
as accents, ivory and cream underneath (`WEDDING_COLOURS` in the shared
package). Presets cast the couple's palette into those roles: the most
saturated swatch is the accent, the lightest are cloths and walls, frames are
gold whatever the board says. Walls are *clothed*: drapes and marigold
garlands run edge to edge along the perimeter (density only thins them), with
every other drape panel swapped to its tieback colour for a two-tone run, and
the drapes are cut to the wall's height. Tables wear cloth and an overlay;
the ceremony's hero is a mandap centred on the riser. Nothing is black
unless asked for: `withoutBlack` is the last gate on every plan — preset,
model answer and refinement — and replaces any near-black colour with the
wedding colour for its role, on both the API and the client; it stands down
only when the notes name black (`asksForBlack`).

Two geometry details the tests caught. Rows sit at exactly footprint + 0.1 m
with a 0.05 m margin on every footprint, so neighbouring chairs meet edge to
edge by design — touching is not overlapping. And chairs around a rectangular
table sit on a rectangle offset from its edges, three a side and one each end:
on a circle or an ellipse the diagonal chairs' corners land inside the table.

### The guided tour

A newcomer gets two short spotlight tours, once each: *Getting started* on the
Projects page (three steps) and *The studio* the first time a project opens
(eight steps — floor plan, mood board, view modes, theme and surfaces,
Decorate with AI, the decor library, placed items, save). Skip, Back, Next,
Esc and the arrow keys all work; the card is a `role="dialog"` with focus on
the way forward. The `?` in the rail replays the current page's tour.

"Once" is the account's record, not the browser's: `User.toursCompleted`
(`TourId[]`) is returned with the user and set by `POST /api/auth/tours/:id`
when a tour finishes *or is skipped* — a tour that comes back is a nag. The
client applies the mark optimistically so the next page never re-offers it.

The tour is content plus one attribute. `src/tour/steps.ts` holds the words;
each step names an element by `data-tour="…"`, and that attribute is the whole
contract — a sidebar panel marks itself `section-decorate` and never learns
what is said about it. `TourOverlay` measures the element every frame while a
tour runs (sidebar panels animate open) and draws one ring whose box-shadow
dims everything else, so the spotlight glides between steps with a single
transition; a step whose element is not on screen is shown centred rather
than skipped. No tour library: the whole thing is ~350 lines against the
app's own tokens and motion classes.

### Where the walk starts

Walk mode spawns at the most open point of the plan, facing its longest clear
line of sight (`utils/spawn.ts`). The obvious choice — the centre of the plan's
bounding box — is wrong more often than not on a real hall: it lands inside a
partition, in a store cupboard, or a hand's breadth from a wall, so the first
frame is a wall face, and Rapier has to shove a capsule out of a collider it
was born inside.

The spawn is the sampled point with the greatest distance to any wall segment,
restricted to points that at least three of four axis rays box in — so an
exterior corner of an L-shaped plan's bounding box cannot win. Facing is the
heading with the farthest first hit. Both are a few hundred thousand
point-segment tests on a coarse grid, well under a millisecond, and run only
when the plan changes.

While walking the lens also widens from the orbit view's 50° to 65°: at eye
level inside a room, 50° reads as a corridor. Both are handed back on exit.

### The cinematic tour

`utils/cinematicTour.ts` builds a shot list from the plan: an establishing arc,
an overhead of the layout, one shot per corner, an eye-level "guest view", and a
pull-back finale.

It is a list of **shots with hard cuts**, not one continuous flight path. A
single curve threaded through a building's corners inevitably passes through its
walls, and dodging them needs real pathfinding; cutting between framed shots
avoids that entirely and is how architectural walkthroughs are actually cut.

Corners come from the wall vertices, merged within 1.2 m and then
**farthest-point sampled** to at most twelve — taking the first twelve in parse
order would cluster the whole tour in whichever room the CAD operator drew
first — then ordered by angle so the tour works its way round the building.

Each corner is shot from about 65 degrees above. That angle is load-bearing, not
taste: the camera-to-target line has to clear any wall standing between them,
and at eye level it does not, because the inward ray from a corner towards the
middle of a building usually crosses at least one interior wall. Aiming is also
offset slightly *inside* the corner — the corner point is the wall centreline,
so looking straight at it fills the frame with the top face of the wall.

### The brand

The mark is two interlocking rings resting on an isometric floor tile — the
wedding and the floor plan, and nothing else — drawn as strokes so one SVG
reads at 18 px in the nav rail and at 44 px on the sign-in page. The interlock
is real: the ivory ring is drawn over the gold one, then a short arc of gold is
redrawn over the ivory at the lower crossing, so each ring passes through the
other once. The same drawing is the favicon.

Titles, the product name and the hero line are set in a serif (`font-display`)
while everything operational stays in the sans. It is a system stack — Iowan
Old Style on Apple hardware, Palatino or Georgia elsewhere — rather than a
webfont, so nothing is fetched and the app stays offline.

### The sign-in page

The brand panel renders a real venue — a hand-authored plan pushed through the
app's own `buildWallGeometries` and dressed with the studio's own
`DecorPrimitive` pieces in the studio's own slot colours, not a bespoke mesh or
a picture of one. It is the product demonstrating itself, and it cannot drift
from what the studio renders, because it is the same code path and the same
painter (`useDecorSlots`).

The sequence is the product's own sentence, "from a floor plan PDF to a room
you can walk through", shown rather than claimed: the plan's wall segments
appear first as gold hairlines on the floor, exactly where the walls will
stand; the walls rise out of them on a stagger; then the riser, arch, runner,
drapes, banquet tables, chairs, candelabras, chandeliers and uplights arrive in
that order, the chandeliers bringing their own warm point light up with them;
and the camera settles into a slow orbit. Everything is a pure function of
elapsed time — no chained callbacks — so a dropped frame costs nothing and the
reduced-motion path is simply "evaluate as if finished". The extrusion is baked
so walls occupy y from zero up, so growing them is just scaling y about the
origin.

Fog is placed relative to the camera every frame, because the camera's distance
is itself solved from the aspect ratio: a fixed near/far that flattered the
room on a wide screen sat in front of it on a narrow one and turned the whole
building black.

Camera distance is solved from the frustum rather than picked: this panel is
tall and narrow, where the horizontal field of view is far tighter than the
vertical one, and any fixed multiple of the plan's size that frames it on a wide
screen crops it badly here.

Three things keep it from getting in the way. It is not mounted below the `lg`
breakpoint, where the panel is `display: none` and a canvas would get a
zero-sized drawing buffer for a context nobody can see. It sits behind an error
boundary, so a blocked or blacklisted WebGL context leaves the gradient panel
rather than a broken sign-in page. And `prefers-reduced-motion` holds the camera
still with everything already in place — the blanket CSS rule cannot reach a
`useFrame` loop, so the scene has to ask, which is what `utils/motion.ts` is for.

### The floor plan library

Plans are owned by the user, not by a project, for the same reason mood boards
are: one hall is routinely laid out more than once — a ceremony arrangement and
a reception arrangement — and each of those is a separate project built from the
same drawing.

What the library stores is the *parsed* walls. Tracing vector operators out of a
PDF is the expensive step and its result is what the venue is extruded from, so
reusing a plan should not pay for it twice. The source PDF is archived beside
them, because the walls are a lossy reading of the drawing and the drawing is
still worth being able to open.

**A project keeps its own copy of the geometry**, which is the one place this
library differs from mood boards. A scene records `plan.floorPlanId`, but only
as a label and a picker selection — it never re-fetches the walls. Two things
force that: the longest-side figure belongs to the project, since the same
drawing may be read at different sizes; and decor is positioned in plan space,
so geometry shifting underneath a saved venue would move every table in it.
Deleting a plan from the library therefore cannot damage a project built from
it — only remove the option to start another.

The thumbnail is drawn from the parsed walls rather than from the PDF page. A
busy architectural drawing whose walls did not trace would still look convincing
as a page render and then extrude to nothing; drawn from the geometry, it looks
as empty as it is.

Geometry is validated in one structural pass on the server rather than with
per-field decorators: a plan is thousands of coordinates, and the pass also
rebuilds each path, so the row holds exactly `WallPath[]` — no extra keys a
client attached, and no coordinate that is not a finite number. Both matter
because this JSON is read straight back into geometry in the browser.

### The mood board library

Mood boards belong to the user, not to a project. The same palette normally
dresses several venues, so a project stores a **reference** — `moodBoardId` —
rather than a copy. That took the saved scene from ~53 kB to ~1.4 kB, because
the ~70 kB rasterised page now lives once per board instead of once per project.

Each board keeps two rasters: a full-resolution `preview` that backs the
wall/floor texture, and a ~9 kB `thumbnail` for picker grids. The list endpoint
returns only the thumbnail — selecting the preview for twenty boards would be
megabytes of payload to draw a grid.

PDFs are parsed in the browser. The palette extraction already runs there for
the live preview, so sending the file to the server would mean doing the same
work twice and standing up a PDF stack in Node.

Both rasters are validated server-side as `data:image/(jpeg|png|webp)` URLs, and
swatches as `#rrggbb`. These strings are handed straight to `<img src>` and to
canvas: an arbitrary URL would let a saved board call a third-party host, and
`svg+xml` would let it carry script.

Deleting a board leaves any venue using it on the built-in themes — the
reference lives inside scene JSON, which the database cannot enforce, so a
project whose board has gone falls back rather than failing to open.

### Reading the original board

The rasters are for the venue, not for reading. Palette extraction only rasterises
page 1, but real boards run to dozens of pages, so the **eye button** on a library
card opens the uploaded PDF itself — the source document, not the derived image.

That requires the file, so the upload archives the PDF bytes alongside the rasters
(`MoodBoard.file`, a nullable `Bytes` column). It is nullable because boards
uploaded before archiving existed have no file: those cards show the thumbnail and
say so rather than offering a viewer that cannot work. `hasFile` on the summary
lets the UI decide without fetching.

Uploads are base64 in the JSON body — the palette, both rasters and the file are
one atomic create, and a multipart branch would split that into two round trips
that can half-succeed. The server checks the decoded bytes actually start with
`%PDF-` before storing; a declared content type is the client's claim, the magic
number is the file's.

`GET /moodboards/:id/file` serves the bytes with `Content-Disposition: inline` and
`X-Content-Type-Options: nosniff`, owner-scoped in the query so another user's id
returns 404 rather than 403.

Both libraries read their archived PDF through one `PdfViewer`, which is a
**continuous scroller**, not a page-at-a-time lightbox: a mood board is read by
scanning it. Every page's viewport is measured before anything is
drawn, so the scrollbar is the right length immediately, and each page rasterises
only when an `IntersectionObserver` brings it within 800 px of the viewport —
twelve pages at full resolution up front would be tens of megabytes of canvas.
Bytes are fetched with `credentials: 'include'` and handed to `getDocument({ data })`
rather than giving pdf.js the URL, because its own fetch would not send the
session cookie.

### Palettes

Seven wedding presets (`assets/themes.ts`) drive the palette until a mood board
is loaded, at which point the extracted colours replace them outright — mixing a
board's colours with a preset's would defeat the point of uploading one. One
`selectPalette` selector decides which is active, so the surface picker, the
decor swatches and the theme panel can never disagree.

### Theming

Every surface and every decor slot is painted by mutating
`material.color` in place inside a layout effect — nothing is re-downloaded and
no geometry or mesh is re-instantiated. Verified by snapshotting material and
geometry UUIDs across a recolour: all identical, colours changed.

Decor binds to slots two ways, and the painter does not care which:
a parametric shape tags its own meshes via `userData.slot`, and a loaded GLTF
binds by mesh node name through the catalogue's `nodeSlots`.

### Placement

Dropping a card raycasts the *actual shell meshes*, not a flat plane, so an
item lands on the surface it mounts to: drapes and flower walls on the wall
they were dropped on (turned to face the room), chandeliers on the ceiling
above the cursor, everything else on the floor or the stage top.

## How the plan parsing works

`src/utils/pdfParser.ts` reads the page's operator list rather than rendering it.

Worth knowing if you touch that file: pdf.js does **not** emit one operator per
`m`/`l`/`re`. It flattens a whole path into a single `OPS.constructPath` whose
arguments are `[paintOp, [drawBuffer], minMax]`, where `drawBuffer` is a flat
numeric buffer in pdf.js's internal `DrawOPS` encoding. Rectangles are already
expanded into `moveTo` + 3x `lineTo` + `closePath` by the worker. `DrawOPS` is
not part of the public API, so it is mirrored locally with a comment; `OPS` is
public and is imported.

The parser tracks the graphics state — CTM, line width, stroke and fill colour,
dash pattern — through `save`/`restore`/`gs`/`transform` and inlined form
XObjects, drops clip-only paths (`endPath`), and hands every painted path, with
the state it was painted in, plus the page's text runs to
`src/utils/wallDetection.ts`. That is where a drawing becomes walls.

**Most of a drawn plan is not walls.** A sheet carries a title, a legend,
dimension lines and ticks, room labels, a north arrow, the stage, tables and
chairs, plants and door swings, and the first version of this parser extruded
all of it. The detector reads the sheet the way a person does, in four
deterministic steps that never need the scale:

1. *Weight.* Walls are the heaviest lines. The dominant heavy width (weighted
   by length) is the wall width; strokes near it seed the wall network.
   Before anything else, two things are struck off: paths whose centre lies
   off the page (a legend a generator parked beyond the sheet edge is painted
   but not printed), and dimension assemblies — a lighter-than-wall line with
   a metre label at its middle whose length agrees with the drawing's scale,
   *and* terminators at its ends (ticks, arrowheads, or the extension lines
   that run back to what it measures). The extension lines touch the walls, so
   left in they would pull the whole measurement strip into the network; a
   thin partition merely annotated with its length has no terminators and is
   left alone.
2. *Attachment.* A line is a wall only if it touches the network, directly or
   through other walls; collinear pieces a doorway apart count as touching. A
   stage, a table or a counter floating in a room does not. The network with
   the most seed length is the building; its envelope is the extent of its
   heavy walls, not counting a stub with a free end — a leader from the
   outline to a note would otherwise widen the building to the note — and
   anything reaching outside it (that leader, the legend) is annotation. Thin
   partitions are snapped onto the heavy walls they nearly meet, and a stretch
   drawn twice (a room outline along the outer wall) is kept once.
3. *Doors.* A stroke in the paper colour painted over a wall, or a swing arc
   whose hinge sits on a wall, cuts an opening; the leaf and threshold lines
   inside it go too. A doorway already drawn as a gap is simply kept.
4. *Scale.* The dimension lines found in step 1 give it: each label paired with
   its line is one estimate, and the agreeing majority is the scale. Room-size
   labels ("3.50 × 3.00 m") pair with whatever is nearest and disagree, so they
   are outvoted.

The rest is as before: duplicate and collinear vertices are removed and runs
shorter than 0.15 m are dropped to shed hatching. Curves are flattened but never
walls unless `includeCurves: true` (for a genuinely round room); door swings and
table circles are recognised either way. `src/utils/wallDetection.test.ts`
rebuilds a dimensioned concept plan from its strokes and checks what survives;
`pdfParser.test.ts` runs the real PDFs (the concept plan and a banquet hall
with a measurement strip and an off-page legend under `__fixtures__/`, and
`public/sample-floor-plan.pdf`) through pdf.js in Node.

**Scale, in order of trust:** `metersPerUnit` when the caller knows the drawing
scale (a 1:50 plan is `0.0254 / 72 * 50`); the drawing's own dimension labels;
otherwise the building is fitted so its longest side spans 20 m. The library
records the longest side the plan was read at, and "Longest side" in the
sidebar rescales from there.

### Clean with AI

The detector fails in predictable ways: furniture pushed against a wall counts
as attached; a stage drawn in wall weight joins the network; an entrance drawn
as a plain gap, a filled leaf or a double line has no arc and no erasure, so
no opening is cut; text in wall weight seeds a spurious wall. "Clean with AI"
is an optional second opinion at upload time, under one rule: **the model
labels, code cuts.**

A detailed parse (`detectWallsDetailed`) keeps every painted path as a
`WallCandidate` — kept or rejected, why, its weight class, whether it touched
the network, the text beside it — and renders page 1 to an image. The client
draws the candidates numbered over that page (`utils/cleanup/overlay.ts`) and
`POST /api/floorplans/cleanup` sends the page, the overlay and the candidate
table to a vision model, which answers only with verdicts on the numbers and
with openings named as *fractions along* a candidate's length. It is never
given a coordinate and never asked for one. `utils/cleanup/applyCleanup.ts`
then drops what was rejected — a verdict can restore a candidate the detector
called floating or outside the envelope (a washroom block drawn apart from
the hall), never one that is off the page, in the paper colour or a
measurement, and those are not put to the model at all — cuts each opening
on the wall it names (widening a gap the detector already cut, leaving a
wider one alone), and *standardizes*
within fixed tolerances — angles ≤ 3° off square, gaps ≤ 0.2 m, collinear
pieces ≤ 0.3 m apart, nothing merged across an opening — with every move
budgeted so no vertex ends up more than 0.1 m from where it was drawn; the
tests assert it. The result goes through the same page-units-to-metres step
as the raw parse, so original and cleaned line up exactly.

Nothing is sent unless the button is clicked. The preview lists every wall the
model removed with a checkbox; the plan is rebuilt from the same labels on
each toggle, so what is shown is what is saved. A cleaned plan stores the
parser's own walls beside it (`sourceWallPaths`, `cleanedWithAi`) and
`PATCH /api/floorplans/:id/revert-cleanup` swaps them back. Walls carry their
openings (`WallPath.openings`, as fractions along the path), and Walk mode
starts 0.8 m inside an `entrance` when a plan has one. If the call fails or is
skipped, the result is exactly the parser's own.

Scanned/raster PDFs have no vector paths and cannot be extruded; the uploader
says so rather than failing silently.

### AI usage tracking

Every model call is a row in `ai_usage_events`, and there is exactly one way
to make one: `MeshService.complete()` in `apps/api/src/mesh`. The raw SDK
client is private. `complete()` inserts the row as `pending` before the
request leaves, tags the request with the feature, purpose, user and project
(and a hashed `safety_identifier`, never the user id itself), and finishes the
row when the answer comes back — tokens, Mesh's `X-Request-Id`, our latency,
and a cost estimated from Mesh's price list (`GET /v1/models`, refreshed
hourly). An error is classified before it is rethrown untouched: a connection
timeout is `timeout`, a 402 or 429 is `rejected`, anything else `error`. An
answer that parses to nothing usable is `invalid_output` — still paid for.
Prompts and completions are never stored.

Every tracking write is best-effort: wrapped, logged at `warn`, and never
allowed to fail or slow the feature. A row the database refused leaves the
call working and untracked; a process that dies mid-call leaves a `pending`
row that the five-minute sweep closes as `timeout`.

Three background jobs (`@nestjs/schedule`) keep the figures honest:

- **Enricher**, every 30 s: rows still costed by estimate are looked up on
  `GET /v1/usage/requests/{id}`; Mesh's `cost_usd`, provider and latencies
  replace the estimate (`costSource: mesh`), and only the *difference* moves
  through the daily rollup and the project's total. A row Mesh has no record
  of after a day keeps its estimate for good (`estimate_final`).
- **Sweep**, every 5 min: `pending` rows older than five minutes become
  `timeout` and are counted.
- **Nightly**, 03:00: yesterday's rows are paged from `POST /v1/usage/events`
  and compared by request id — a differing cost is corrected, a request we
  never wrote is added under the user its tags name as `feature: unknown` —
  then the day's total is checked against `POST /v1/usage` and logged if off
  by more than a percent. Events older than `AI_USAGE_RETENTION_DAYS`
  (default 180) are deleted once their day is in the rollup.

`ai_usage_daily` holds one row per user, UTC day, feature and model, kept
current by a single `INSERT … ON CONFLICT` per event, so the dashboard's
tiles, chart and breakdown never scan events. Money is `Decimal` in the
database and a decimal *string* on the wire — a float that drifts in the
eighth place is a bill nobody can reconcile. `GET /api/ai-usage/*` serves the
summary (with the equal preceding window for deltas), the daily series,
breakdowns by feature or model, spend by project, keyset-paged events, one
tab's session and a CSV export, all scoped to the caller.

On the web, every request carries `X-Session-Id`, a per-tab id from
`sessionStorage`, which is what "AI this session" in the studio header groups
on. The receipt under a Decorate or Clean with AI answer polls its event once,
eight seconds later, and drops the ≈ when Mesh has confirmed the cost; a
failed call shows the same receipt in red, taken from the error body.

## Layout

```
src/
  App.tsx                     Header + mode switch between the two tools
  types/index.ts              Floor-plan types + coordinate conventions
  types/venue.ts              Venue types (surfaces, slots, decor, mood board)
  utils/pdfWorker.ts          Shared pdf.js worker config (both readers)
  utils/pdfParser.ts          Vector operator-list -> WallPath[] in metres
  utils/moodBoard.ts          PDF page -> palette + texture + keywords
  utils/decorCatalog.ts       Slot defaults and board-text suggestions over a served catalogue
  store/useDecorCatalogStore.ts  The object catalogue as the API serves it
  assets/themes.ts            Built-in wedding palettes
  store/useStore.ts           The plan and how you view it
  store/useVenueStore.ts      Mood board, surface colours, placed decor
  hooks/useKeyboard.ts        WASD as a ref; crawl toggle into the store
  utils/wallGeometry.ts       Shared: WallPath[] -> extruded geometry, bounds
  utils/venueSurfaces.ts      Derives themable surfaces from the plan
  utils/cinematicTour.ts      Builds the guided tour shot list from the plan
  utils/spawn.ts              Where Walk mode starts, and which way it faces
  utils/decorate/             Decorate with AI: brief, expand, validate, presets
  components/ui/DecorateSection.tsx  The one-click decorate panel
  components/venue/
    VenueScene.tsx            Canvas, physics, orbit/walk, plan-fitted framing
    VenueShell.tsx            The extruded plan: themable and collidable
    PlayerController.tsx      Capsule player, WASD, stand/crawl stances
    CinematicCamera.tsx       Drives the camera through the tour shots
    DecorPrimitives.tsx       15 parametric decor shapes, slot-tagged
    PlacedObject.tsx          One decor instance + its point light
    LightingSetup.tsx         Hemisphere fill, sun, stage wash
    TransformGizmos.tsx       Translate/rotate gizmo on the selection
    SurfaceProjector.tsx      Raycast bridge for drag-and-drop placement
    useDecorSlots.ts          In-place material recolouring by slot
  components/brand/BrandMark.tsx The rings-on-a-tile mark, as a component
  components/auth/AuthScene.tsx  The 3D venue behind the sign-in panel
  utils/motion.ts             prefers-reduced-motion, for JS-driven animation
  components/ui/              The single sidebar, its panels, and the pickers
    PdfDropzone.tsx           Shared drag-and-drop PDF target
    PdfViewer.tsx             Shared scrolling pdf.js reader
  utils/planThumbnail.ts      Parsed walls -> a PNG line drawing
  pages/PlansPage.tsx         The floor plan library
  pages/ThemesPage.tsx        The mood board library
scripts/
  generate-models.mjs         Builds the furniture .glb catalogue
  generate-sample-plan.mjs    Builds the demo floor plan PDF
  generate-sample-moodboard.mjs  Builds the demo mood board PDF
```

### Styling

Tailwind v4 throughout. Base layout and range-input styling live in
`src/tailwind.css`, because Tailwind's preflight strips the native slider
appearance without supplying a replacement.

### Coordinate conventions

The parser works in *plan space* (metres, Y-up, origin centred) and never knows
about the 3D scene. `ExtrudedWalls` builds `THREE.Shape`s in XY, extrudes along
+Z, then bakes a -90 degrees X rotation into the geometry, so plan `(x, y)` lands at
world `(x, 0, -y)` with the extrusion standing up in +Y. Baking the rotation
keeps the mesh transform identity, so Rapier derives the trimesh straight from
the vertices.

### Two non-obvious invariants

**Colliders are generated per child mesh, not per model.** The catalogue pieces
are assembled from separate box meshes, so `colliders="cuboid"` leaves the gap
under a table open. A convex hull would seal it and quietly break crawling.

**Rapier samples child geometry when a body mounts and does not watch it
afterwards.** Moving an object therefore rebuilds its body, keyed on the
*committed* transform — so the rebuild happens once when the drag ends, never
mid-drag. The gizmo is keyed to match, because that rebuild replaces the very
group it is attached to.

## Reading a mood board

A mood board is a page of pictures, and the pictures are of things: chairs,
arches, lanterns, table settings. On upload the server now reads them. Every
page is rendered from the stored PDF — server-side, with the same pdf.js the
browser uses, so a page looks the same on both sides — and each one goes to a
vision model that names the physical objects on it, with a normalised box, a
category, a real-world size in metres, and its own judgement of whether the
object is isolatable enough to become a 3D model. The prompt rules out people,
text, food, swatches and backgrounds; the schema constrains the shape of the
answer and `sanitiseDetection` bounds the meaning of it, because a box can be
valid JSON and still run off the page.

Each kept box is cropped from the page raster with a little padding — the
padding is for the matte, not for looks: a subject flush against its own edge
gives the background remover nothing to key against — and then matted. Both
the cutout and the crop it came from go to the bucket, so a bad cutout can be
looked at rather than guessed about. The result is a grid of candidates on
`/moodboards/:id`, beside the palette that board already yielded. Nothing is
matched against the decor catalogue: two chairs on two boards are two
candidates, because the point is what *this* board shows.

Cost is the reason for the caps. `SCAN_MAX_PAGES` (10) bounds a forty-page
board to the pages that carry the design, and every call is recorded as an
`AiUsageEvent` under the `scan` feature, so a scan shows up on the same
dashboard as everything else. Background removal is pluggable through
`BACKGROUND_REMOVER`: the default runs in-process and costs nothing per image,
and `replicate` sends each crop to a hosted matting model that is markedly
better on thin and translucent subjects and bills per image.

The scanner is a polling worker rather than a queue — there is no Redis here
and a pass is measured in tens of seconds. It claims work with `FOR UPDATE
SKIP LOCKED`, so two instances never scan the same board, and it walks the
scan's status through `rendering`, `detecting` and `segmenting` so the page
can show real progress rather than a spinner. Nothing in a pass is
all-or-nothing: a page that will not render, a model that refuses, a matte
that fails each cost their own object. A pass is only `failed` when it
produced nothing at all.

## The object catalogue

The catalogue is a database table, `decor_items`, served by `GET /api/decor`
and read by the studio through `useDecorCatalogStore` — no component imports
a list of pieces any more. Every account sees the defaults, rows with no
owner, plus its own uploads. The defaults are the studio's original 24 pieces,
owned by the API in `apps/api/prisma/decor-defaults.ts` and written by
`prisma db seed`, which runs on every deploy after the migrations. The seed is
idempotent: each default is upserted under the slug id the studio has always
used (`folding-chair`, `round-table`, …), which is what makes scenes saved
before the move keep rendering with no migration of their own.

Five defaults have a real model. The seed uploads `apps/api/prisma/models/*.glb`
to the bucket under the fixed key `decor/system/<slug>.glb`, so re-seeding
overwrites rather than accumulates; the other nineteen are drawn
parametrically from their `primitive`. The models are generated, not
downloaded: `node apps/web/scripts/generate-models.mjs` writes glTF 2.0
binaries (~2 KB each) built from axis-aligned boxes, at true scale in metres
with the origin on the floor. `public/models` is gone; nothing ships with the
client.

A definition carries the piece's footprint and height, a `baseScale` that
brings an uploaded model's native units to that size, its colour slots and,
for a model, which mesh nodes each slot paints. Items are never deleted, only
archived: they drop out of the list, but `GET /api/decor/:id` still answers,
and a placed item whose piece is missing from the list resolves it by id once.
An upload with no model yet, or whose model fails, draws a placeholder box of
its declared size. Each object keeps its own error boundary, so a bad model
degrades to its stand-in rather than taking down the canvas.

### Uploading your own

The "Upload object" tile at the top of the library takes a `.glb` (glTF
binary, up to 25 MB). The browser parses it with `GLTFLoader` before anything
is sent: the model turns in a small preview, its triangle count is shown
(with a warning above 200,000), and its bounding box pre-fills a real size in
metres, which the user corrects when the model was exported in centimetres
or inches — change one dimension and the other two follow, and
`baseScale = width / native width` is what the studio scales the model by.
The preview canvas becomes the thumbnail. Everything goes up in one multipart
`POST /api/decor`: the file as `model`, the picture as `thumbnail`, the rest
as one JSON `meta` field validated with the same whitelist rules as every
other body, so a client cannot hand the API a model URL of its own. The
server re-checks the file's first bytes for the `glTF` magic and its content
type before it stores anything, then writes the row with a fresh UUID under
the user. `DECOR_MAX_PER_USER` (default 50) caps how many active items one
account may hold; archiving frees a slot.

The second step of the upload is colours. The studio recolours a piece by
slot — Fabric, Frame, Accent — and a built-in piece's parts declare their
slot themselves, but a model made elsewhere only has the part names its
author gave it. So the modal lists those parts (GLTFLoader gives every mesh a
stable name, so they are the keys the studio will paint by), lets the user
put each on a slot or leave it as it came, and rename the slots and pick
their default colours, with the preview painted live by the studio's own
`useDecorSlots` so what is shown is what a placement will show. A part on
"None" keeps its file colours; a textured part is tinted, not repainted. The
result is the item's `slots` and `nodeSlots`. The same step reopens from the
Objects page as "Colours" for an object already in the library, saved with
`PATCH /api/decor/:id`, which also edits an owner's metadata and sizes. Every
owner route answers 403 for a default and 404 for another user's item, the
same as for an id that never existed.

### Deleting is two steps

The invariant: a project that placed an object renders identically after
that object is deleted, forever. So `DELETE /api/decor/:id` only archives.
The item leaves the library and the "Deleted" list gains it, but its row and
its files stay, `GET /api/decor/:id` still answers, and every scene that
names it keeps rendering. `POST /api/decor/:id/restore` puts it back, under
the same per-account cap as an upload. An archived item cannot be edited
(409) until it is restored.

`DELETE /api/decor/:id?permanent=true` removes the row and both bucket
objects, and is allowed only for an archived item that no project of the
owner's still places. That is checked against the scenes themselves at the
moment of the request, by JSONB containment on each project's `scene->'decor'`
(`@> '[{"decorId": …}]'`), owner-scoped; a match is a 409 naming how many
projects. `GET /api/decor/:id/usage` runs the same query and returns the
projects by name, which is what the delete confirmation shows. The list
takes `?includeArchived=true` for the owner's deleted items.

In the studio, a deleted item is refused by every placement path — the
library no longer lists it, and both the drop handler and the store's
`addDecor` check `isPlaceable` — while its existing placements render and
move as before; the inspector marks such a piece "Removed from your library".
The Objects page lists the user's own uploads, asks the usage endpoint before
deleting so the confirmation can say how many projects will keep showing the
object, and has a Deleted tab with Restore and, for an item no project
places, Delete permanently. Nothing is ever erased automatically: a deleted
object waits, files and row, until its owner removes it for good by hand.

## Known limits

- Wall corners are butt joints with a half-thickness overlap, not mitres. Cheap,
  robust, and invisible at 0.15 m thickness.
- Every wall shares one height. Per-path heights are in the type but the merged
  extrusion uses a single depth.
- Pointer Lock needs a normal browser tab; it is blocked inside some embedded
  preview panes.
- Wall height is whatever the parser assigned (2.8 m), uniform across the plan.
- Per-wall theming means one draw call per wall run. That is the price of
  individual colour; a plan with hundreds of runs would want merging by colour.
- The tour caps at twelve corner shots. Every corner of a very detailed plan is
  not visited, because the run time would be unusable.
- Palette extraction reads page 1 only, and samples every third pixel — ample
  for a palette, not a colour-accurate audit.
- Mood-board rasters and plan thumbnails are stored as data URLs in Postgres,
  and each archived PDF as a `Bytes` column capped at ~25 MB. Fine at a
  library's scale, but all of it belongs in object storage before this carries
  real traffic.
- Decorate with AI dresses the main room — the floor reachable from the Walk
  spawn without crossing a wall. Side rooms are recognised and left alone; they
  are decorated by hand.
- The stylist call sends the mood board's first page to a third-party model
  gateway. Nothing else leaves the machine, and nothing is stored there.
- A library plan is parsed once, at 20 m across its longest side, and a project
  scales its own copy from there. Editing a plan in the library therefore does
  not reach projects already built from it; re-pick it to take the new walls.
- Boards uploaded before PDF archiving have no file, so their cards show the
  thumbnail instead of a viewer. Re-upload to get one.
