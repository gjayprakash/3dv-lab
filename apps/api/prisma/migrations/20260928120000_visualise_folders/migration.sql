-- Folders in Visualise: one wedding's worth of venues under one name.
--
-- Purely additive. No canvas moves: every venue that exists today keeps
-- folderId NULL and reads as "Unfiled", which is what the page shows for
-- anything not filed. Grouping is the client's, from folderId against the
-- live folders, so archiving a folder later touches no row here.

CREATE TABLE "visualise_folders" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- Archived, never deleted, like every other row this product owns.
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "visualise_folders_pkey" PRIMARY KEY ("id")
);

-- The list is the owner's folders in name order; no unique on (ownerId, name),
-- because two folders called the same thing are the user's business and a
-- unique index would turn a rename into a 500.
CREATE INDEX "visualise_folders_ownerId_name_idx" ON "visualise_folders"("ownerId", "name");

ALTER TABLE "visualise_folders"
    ADD CONSTRAINT "visualise_folders_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Which folder a venue is filed under. Nullable on purpose: NULL is Unfiled,
-- and ON DELETE SET NULL means losing a folder can never take venues with it.
ALTER TABLE "visualise_canvases" ADD COLUMN "folderId" UUID;

ALTER TABLE "visualise_canvases"
    ADD CONSTRAINT "visualise_canvases_folderId_fkey"
    FOREIGN KEY ("folderId") REFERENCES "visualise_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "visualise_canvases_folderId_updatedAt_idx" ON "visualise_canvases"("folderId", "updatedAt");

-- Whether the name is still the one derived from the event function, and may
-- therefore follow it when the function changes.
ALTER TABLE "visualise_canvases" ADD COLUMN "nameAuto" BOOLEAN NOT NULL DEFAULT true;

-- Every canvas that already exists was named after its uploaded file, and some
-- were renamed by hand. Neither should start following the event function, so
-- they are all pinned. The DEFAULT above applies from here on, to new rows only.
UPDATE "visualise_canvases" SET "nameAuto" = false;
