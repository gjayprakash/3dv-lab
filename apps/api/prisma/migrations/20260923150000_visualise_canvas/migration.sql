-- The canvas: one venue photo, with its runs beneath it.
CREATE TABLE "visualise_canvases" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "venueUrl" TEXT NOT NULL,
    "venueKey" TEXT NOT NULL,
    "venueWidth" INTEGER NOT NULL,
    "venueHeight" INTEGER NOT NULL,
    "eventFunction" TEXT NOT NULL,
    "areaKind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "visualise_canvases_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "visualise_canvases_ownerId_updatedAt_idx" ON "visualise_canvases"("ownerId", "updatedAt");

ALTER TABLE "visualise_canvases" ADD CONSTRAINT "visualise_canvases_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Runs move under a canvas. Every run so far carried its own photo, so each
-- becomes a canvas of its own, keyed by the run's id so no mapping table is
-- needed; the photo columns then leave the run.
ALTER TABLE "visualisations" ADD COLUMN "canvasId" UUID,
                             ADD COLUMN "presetId" TEXT;

INSERT INTO "visualise_canvases" ("id", "ownerId", "name", "venueUrl", "venueKey", "venueWidth", "venueHeight", "eventFunction", "areaKind", "createdAt", "updatedAt", "archivedAt")
SELECT "id", "ownerId", 'Venue ' || to_char("createdAt", 'DD Mon'), "venueUrl", "venueKey", "venueWidth", "venueHeight", "eventFunction", "areaKind", "createdAt", "updatedAt", "archivedAt"
FROM "visualisations";

UPDATE "visualisations" SET "canvasId" = "id";

ALTER TABLE "visualisations" ALTER COLUMN "canvasId" SET NOT NULL,
                             DROP COLUMN "venueUrl",
                             DROP COLUMN "venueKey",
                             DROP COLUMN "venueWidth",
                             DROP COLUMN "venueHeight";

CREATE INDEX "visualisations_canvasId_createdAt_idx" ON "visualisations"("canvasId", "createdAt");

ALTER TABLE "visualisations" ADD CONSTRAINT "visualisations_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "visualise_canvases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
