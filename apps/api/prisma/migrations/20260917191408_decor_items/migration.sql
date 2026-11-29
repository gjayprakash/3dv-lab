-- CreateEnum
CREATE TYPE "DecorCategory" AS ENUM ('seating', 'tables', 'florals', 'drapery', 'lighting', 'flooring', 'other');

-- CreateEnum
CREATE TYPE "MountSurface" AS ENUM ('floor', 'wall', 'ceiling');

-- CreateTable
CREATE TABLE "decor_items" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "DecorCategory" NOT NULL,
    "mount" "MountSurface" NOT NULL,
    "footprint" JSONB NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "shape" TEXT,
    "emitsLight" BOOLEAN NOT NULL DEFAULT false,
    "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "slots" JSONB NOT NULL,
    "nodeSlots" JSONB,
    "primitive" TEXT,
    "modelUrl" TEXT,
    "modelKey" TEXT,
    "modelSize" INTEGER,
    "baseScale" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "thumbnailUrl" TEXT,
    "thumbnailKey" TEXT,
    "ownerId" UUID,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "decor_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "decor_items_ownerId_archivedAt_createdAt_idx" ON "decor_items"("ownerId", "archivedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "decor_items" ADD CONSTRAINT "decor_items_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
