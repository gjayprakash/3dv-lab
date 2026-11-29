-- Expand step of the move to object storage. Idempotent, because the one-off
-- mover (`npm run storage:move`) creates these same columns when it is run
-- against a database before this release is deployed to it.
ALTER TABLE "floor_plans" ADD COLUMN IF NOT EXISTS "fileKey" TEXT,
ADD COLUMN IF NOT EXISTS "fileUrl" TEXT;

ALTER TABLE "mood_boards" ADD COLUMN IF NOT EXISTS "fileKey" TEXT,
ADD COLUMN IF NOT EXISTS "fileUrl" TEXT;
