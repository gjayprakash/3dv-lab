-- CreateTable
CREATE TABLE "decor_presets" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL,
    "layout" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "moodBoardId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "decor_presets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "decor_presets_ownerId_moodBoardId_createdAt_idx" ON "decor_presets"("ownerId", "moodBoardId", "createdAt");

-- AddForeignKey
ALTER TABLE "decor_presets" ADD CONSTRAINT "decor_presets_moodBoardId_fkey" FOREIGN KEY ("moodBoardId") REFERENCES "mood_boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "decor_presets" ADD CONSTRAINT "decor_presets_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
