# Rolling this one back

`ALTER TYPE … ADD VALUE` is **not reversible**. Postgres has no
`DROP VALUE`, and this migration adds four labels to `DecorCategory`:
`structures`, `greenery`, `stations`, `props`.

## What happens if the deploy is rolled back

Reverting the application to a build from before this migration is safe on
its own: the older code never writes the four new labels, and reading a row
that holds one would only happen if this migration's seed had already run.
The enum keeps the extra labels. They are inert — an enum label nothing
references costs nothing and breaks nothing.

The failure mode to watch is the other order: **roll the code back but leave
the seeded rows**. The catalogue seeded after this migration contains items
categorised `structures`, `greenery`, `stations` and `props`, and an older
build's `DecorCategory` union does not include them. Those rows deserialise
into a category the client has no icon or filter for.

## If the labels genuinely must go

There is no in-place removal. The procedure is a type swap, and it needs a
short write lock on `decor_items`:

```sql
BEGIN;
UPDATE "decor_items" SET "category" = 'other'
  WHERE "category" IN ('structures', 'greenery', 'stations', 'props');
ALTER TYPE "DecorCategory" RENAME TO "DecorCategory_old";
CREATE TYPE "DecorCategory" AS ENUM ('seating','tables','florals','drapery','lighting','flooring','other');
ALTER TABLE "decor_items" ALTER COLUMN "category" TYPE "DecorCategory"
  USING "category"::text::"DecorCategory";
DROP TYPE "DecorCategory_old";
COMMIT;
```

Every item in a removed category becomes `other`; which one it used to be is
not recoverable from the database afterwards. `decor-defaults.ts` still holds
the true category for the bundled pieces, so a re-seed restores them — user
uploads in those categories do not come back.

## Transaction safety

Prisma runs each migration inside a transaction. Before PostgreSQL 12,
`ALTER TYPE … ADD VALUE` could not run inside a transaction block at all;
from 12 onward it can, provided the new value is not *used* in the same
transaction. This migration only adds labels and never reads or writes one,
so it is safe on 12 and above. Verified against PostgreSQL 14.18 by applying
every migration to an empty database.
