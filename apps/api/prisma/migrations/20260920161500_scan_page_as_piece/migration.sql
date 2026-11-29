-- The scan's unit changed. It used to be "an object cut out of a page", located
-- by a box the model guessed; it is now "the piece the page is about", with the
-- page's own artwork lifted straight from the PDF. So the box, the matting
-- columns and the generatable flag no longer describe anything, and the rows
-- written under the old meaning describe something this table no longer models.

CREATE TYPE "PageKind" AS ENUM ('item', 'scene');

DELETE FROM "mood_board_objects";
UPDATE "mood_board_scans" SET "objectCount" = 0;

ALTER TABLE "mood_board_objects"
  DROP COLUMN "bbox",
  DROP COLUMN "generatable",
  DROP COLUMN "reason",
  DROP COLUMN "rawCropUrl",
  DROP COLUMN "rawCropKey",
  ADD COLUMN "kind" "PageKind" NOT NULL DEFAULT 'scene',
  ADD COLUMN "note" TEXT;

ALTER TABLE "mood_board_objects" RENAME COLUMN "cutoutUrl" TO "imageUrl";
ALTER TABLE "mood_board_objects" RENAME COLUMN "cutoutKey" TO "imageKey";
