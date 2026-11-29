-- AlterTable
ALTER TABLE "users" ADD COLUMN     "toursCompleted" TEXT[] DEFAULT ARRAY[]::TEXT[];
