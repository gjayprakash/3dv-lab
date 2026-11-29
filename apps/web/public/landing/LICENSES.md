# Landing page assets

Every picture and film on the landing page is output of this product, made by
running it. Nothing here is stock photography, and no picture shows a real
person.

## Venue photographs (the "before" of every pair)

| File | What it is | Where it came from |
| --- | --- | --- |
| `lawn-bare-*` | A bare lawn venue at dusk | Generated image, uploaded to this account as a venue photo and used as the base of every lawn look below. Owned by Fleapoco. |
| `hall-bare-*` | A marble ballroom, empty | Same: a generated venue photo owned by Fleapoco. |

These stand in for a decorator's own photographs, which is exactly how the
product is used. **Before launch, replace them with photographs of real venues
the company has permission to show** — the pipeline is one command
(`npm run landing:assets -w @venue/web`) once the new files are in
`apps/web/assets-src/landing/`.

## Dressed looks (the "after" of every pair)

`lawn-maroon-*`, `lawn-crystal-*`, `lawn-lanterns-*`, `lawn-ivory-*`,
`lawn-garden-*`, `hall-dressed-*`.

All six are renders this product made with Visualise, from the venue photo
above and a real mood board, on `google/gemini-3.1-flash-image` through the
Mesh gateway. Each one passed the fidelity gate. Owned by Fleapoco as output
of its own account.

## Walkthrough film

`walkthrough.mp4`, `walkthrough.webm`, `walk-poster-540.jpg`.

The walkthrough video feature's own output: a 15-second portrait film made
from one of the looks above on `kling/kling-3.0-omni` through the Mesh
gateway, re-encoded here for the web (H.264 and VP9, 540 px wide). The poster
is its own first frame.

## Open Graph card

`og.jpg` — the bare lawn and the maroon look side by side, composed by the
assets script from the two files above.

## The 3D section

No assets at all. The room is built at run time from the product's own code:
`DEMO_PLAN` (hand-authored plan geometry in this repository) through
`buildWallGeometries`, dressed with `DecorPrimitive` — the studio's parametric
pieces — in the studio's own colour slots, shared with the sign-in page via
`components/auth/demoVenue.ts`. No mesh files, no HDRI, no textures: three.js
and the scene code are the whole cost.

## Still to supply

These slots are coded and wait on captures only a signed-in person can take.
The page lays itself out without them and shows no placeholder.

| File to add | What to capture |
| --- | --- |
| `step-upload.png` | The visualiser with a venue photo just uploaded |
| `step-theme.png` | The theme rail with a mood board selected |
| `step-generate.png` | The generate button showing the cost |
| `step-result.png` | The finished look with the compare slider |
| `studio-room.png` | A still of the 3D section's room, for phones and reduced motion. Until it exists the card is desktop-only rather than an empty frame. |

Drop them in `apps/web/assets-src/landing/` at 1600×1000 or wider and run the
assets script; the how-it-works and studio sections turn themselves on.

## Fonts and icons

No new fonts: the display face is the app's own system serif stack. Icons are
`lucide-react`, ISC licensed, already a dependency.
