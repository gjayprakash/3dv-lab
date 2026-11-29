-- Walkthrough videos: one short film per dressed look, checked before it is called a walkthrough.
CREATE TYPE "VisualiseVideoStatus" AS ENUM ('queued', 'generating', 'checking', 'saving', 'ready', 'failed');

CREATE TABLE "visualise_videos" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "canvasId" UUID NOT NULL,
    "outputId" UUID,
    "posterUrl" TEXT,
    "prompt" TEXT NOT NULL,
    "finalPrompt" TEXT,
    "durationSeconds" INTEGER NOT NULL,
    "resolution" TEXT NOT NULL,
    "aspect" TEXT NOT NULL,
    "audio" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "providerJobId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "check" JSONB,
    "status" "VisualiseVideoStatus" NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "url" TEXT,
    "key" TEXT,
    "bytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "costUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "visualise_videos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "visualise_videos_ownerId_createdAt_idx" ON "visualise_videos"("ownerId", "createdAt");
CREATE INDEX "visualise_videos_canvasId_createdAt_idx" ON "visualise_videos"("canvasId", "createdAt");

ALTER TABLE "visualise_videos" ADD CONSTRAINT "visualise_videos_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "visualise_videos" ADD CONSTRAINT "visualise_videos_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "visualise_canvases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
