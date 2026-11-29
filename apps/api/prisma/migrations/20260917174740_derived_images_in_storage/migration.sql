-- The rendered images follow the PDFs into object storage. Idempotent for the
-- same reason as the previous migration.
ALTER TABLE "floor_plans" ADD COLUMN IF NOT EXISTS "thumbnailKey" TEXT,
ADD COLUMN IF NOT EXISTS "thumbnailUrl" TEXT,
ALTER COLUMN "thumbnail" DROP NOT NULL;

ALTER TABLE "mood_boards" ADD COLUMN IF NOT EXISTS "previewKey" TEXT,
ADD COLUMN IF NOT EXISTS "previewUrl" TEXT,
ADD COLUMN IF NOT EXISTS "thumbnailKey" TEXT,
ADD COLUMN IF NOT EXISTS "thumbnailUrl" TEXT,
ALTER COLUMN "preview" DROP NOT NULL,
ALTER COLUMN "thumbnail" DROP NOT NULL;
