-- CreateTable
CREATE TABLE "mood_boards" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "swatches" JSONB NOT NULL,
    "preview" TEXT NOT NULL,
    "thumbnail" TEXT NOT NULL,
    "pageCount" INTEGER NOT NULL DEFAULT 1,
    "ownerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mood_boards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mood_boards_ownerId_createdAt_idx" ON "mood_boards"("ownerId", "createdAt");

-- AddForeignKey
ALTER TABLE "mood_boards" ADD CONSTRAINT "mood_boards_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
