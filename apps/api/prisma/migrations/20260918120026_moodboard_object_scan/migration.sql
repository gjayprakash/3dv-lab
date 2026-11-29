-- CreateEnum
CREATE TYPE "ScanStatus" AS ENUM ('pending', 'rendering', 'detecting', 'segmenting', 'ready', 'failed');

-- CreateEnum
CREATE TYPE "ObjectStatus" AS ENUM ('detected', 'queued', 'generating', 'ready', 'failed');

-- CreateEnum
CREATE TYPE "DecorSource" AS ENUM ('system', 'upload', 'generated');

-- AlterEnum
ALTER TYPE "AiFeature" ADD VALUE 'scan';

-- AlterTable
ALTER TABLE "decor_items" ADD COLUMN     "recolourable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "source" "DecorSource" NOT NULL DEFAULT 'system',
ADD COLUMN     "sourceMoodBoardId" UUID,
ADD COLUMN     "sourceObjectId" UUID,
ADD COLUMN     "status" "ObjectStatus" NOT NULL DEFAULT 'ready';

-- CreateTable
CREATE TABLE "mood_board_scans" (
    "id" UUID NOT NULL,
    "moodBoardId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "status" "ScanStatus" NOT NULL DEFAULT 'pending',
    "pagesScanned" INTEGER NOT NULL DEFAULT 0,
    "objectCount" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "mood_board_scans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mood_board_objects" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "moodBoardId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "page" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "category" "DecorCategory" NOT NULL,
    "mount" "MountSurface" NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "generatable" BOOLEAN NOT NULL DEFAULT true,
    "bbox" JSONB NOT NULL,
    "estimatedSize" JSONB NOT NULL,
    "colors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cutoutUrl" TEXT NOT NULL,
    "cutoutKey" TEXT NOT NULL,
    "rawCropUrl" TEXT NOT NULL,
    "rawCropKey" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "status" "ObjectStatus" NOT NULL DEFAULT 'detected',
    "decorItemId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mood_board_objects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mood_board_scans_moodBoardId_createdAt_idx" ON "mood_board_scans"("moodBoardId", "createdAt");

-- CreateIndex
CREATE INDEX "mood_board_objects_moodBoardId_status_idx" ON "mood_board_objects"("moodBoardId", "status");

-- CreateIndex
CREATE INDEX "mood_board_objects_scanId_idx" ON "mood_board_objects"("scanId");

-- CreateIndex
CREATE INDEX "decor_items_ownerId_sourceMoodBoardId_idx" ON "decor_items"("ownerId", "sourceMoodBoardId");

-- AddForeignKey
ALTER TABLE "mood_board_scans" ADD CONSTRAINT "mood_board_scans_moodBoardId_fkey" FOREIGN KEY ("moodBoardId") REFERENCES "mood_boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mood_board_scans" ADD CONSTRAINT "mood_board_scans_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mood_board_objects" ADD CONSTRAINT "mood_board_objects_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "mood_board_scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
