-- AlterEnum
ALTER TYPE "AiFeature" ADD VALUE 'visualise';

-- CreateEnum
CREATE TYPE "VisualisationStatus" AS ENUM ('pending', 'briefing', 'rendering', 'ready', 'failed');

-- CreateTable
CREATE TABLE "visualisations" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "venueUrl" TEXT NOT NULL,
    "venueKey" TEXT NOT NULL,
    "venueWidth" INTEGER NOT NULL,
    "venueHeight" INTEGER NOT NULL,
    "referenceUrl" TEXT,
    "referenceKey" TEXT,
    "moodBoardId" UUID,
    "eventFunction" TEXT NOT NULL,
    "areaKind" TEXT NOT NULL,
    "notes" TEXT,
    "brief" JSONB,
    "status" "VisualisationStatus" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "costUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "requested" INTEGER NOT NULL DEFAULT 4,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "visualisations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visualisation_outputs" (
    "id" UUID NOT NULL,
    "visualisationId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "seed" INTEGER,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "favourite" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visualisation_outputs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visualisations_ownerId_createdAt_idx" ON "visualisations"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "visualisation_outputs_visualisationId_idx" ON "visualisation_outputs"("visualisationId");

-- AddForeignKey
ALTER TABLE "visualisations" ADD CONSTRAINT "visualisations_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visualisations" ADD CONSTRAINT "visualisations_moodBoardId_fkey" FOREIGN KEY ("moodBoardId") REFERENCES "mood_boards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visualisation_outputs" ADD CONSTRAINT "visualisation_outputs_visualisationId_fkey" FOREIGN KEY ("visualisationId") REFERENCES "visualisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
