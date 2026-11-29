-- AlterTable
ALTER TABLE "floor_plans" ADD COLUMN     "cleanedWithAi" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sourceWallPaths" JSONB;
