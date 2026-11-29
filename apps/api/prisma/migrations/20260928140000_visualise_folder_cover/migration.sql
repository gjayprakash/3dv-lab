-- A wedding gets a description and a face.
--
-- Both are optional and both are new, so this is purely additive: every
-- folder that exists keeps NULL in all three columns and reads exactly as it
-- did. A NULL coverUrl is not "no picture" — the list falls back to the
-- newest venue's photo, which is what those folders show today.
--
-- coverKey rides beside coverUrl for the same reason venueKey rides beside
-- venueUrl: the URL is what a browser reads, the key is what lets the object
-- be deleted with the row it belongs to.

ALTER TABLE "visualise_folders" ADD COLUMN "description" TEXT;
ALTER TABLE "visualise_folders" ADD COLUMN "coverUrl" TEXT;
ALTER TABLE "visualise_folders" ADD COLUMN "coverKey" TEXT;
