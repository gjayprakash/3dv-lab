-- The cleaning job's progress, one per canvas.
CREATE TYPE "CleanStatus" AS ENUM ('idle', 'pending', 'running', 'ready', 'failed');

-- The canvas remembers its style source and carries the reference photo, the
-- cleaned room and which of its two photos renders start from.
ALTER TABLE "visualise_canvases"
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'moodboard',
  ADD COLUMN "referenceUrl" TEXT,
  ADD COLUMN "referenceKey" TEXT,
  ADD COLUMN "cleanedUrl" TEXT,
  ADD COLUMN "cleanedKey" TEXT,
  ADD COLUMN "cleanStatus" "CleanStatus" NOT NULL DEFAULT 'idle',
  ADD COLUMN "cleanError" TEXT,
  ADD COLUMN "cleanCostUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
  ADD COLUMN "baseImage" TEXT NOT NULL DEFAULT 'original';
