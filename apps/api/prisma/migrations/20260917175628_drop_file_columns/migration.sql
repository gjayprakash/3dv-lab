-- Contract step of the move to object storage. Every file, thumbnail and
-- preview must already be in the bucket — the one-off mover puts them there
-- and once these columns are gone there is nothing left to move from.
-- Refusing here fails the deploy and leaves the previous version serving,
-- which is the safe outcome; deleting the data is not.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "floor_plans" WHERE "file" IS NOT NULL OR "thumbnail" IS NOT NULL OR "thumbnailUrl" IS NULL)
     OR EXISTS (SELECT 1 FROM "mood_boards" WHERE "file" IS NOT NULL OR "thumbnail" IS NOT NULL OR "preview" IS NOT NULL OR "thumbnailUrl" IS NULL OR "previewUrl" IS NULL) THEN
    RAISE EXCEPTION 'Files are still in the database. Run `npm run storage:move -w @venue/api` against this database with the S3 variables set, then deploy again.';
  END IF;
END $$;

/*
  Warnings:

  - You are about to drop the column `file` on the `floor_plans` table. All the data in the column will be lost.
  - You are about to drop the column `thumbnail` on the `floor_plans` table. All the data in the column will be lost.
  - You are about to drop the column `file` on the `mood_boards` table. All the data in the column will be lost.
  - You are about to drop the column `preview` on the `mood_boards` table. All the data in the column will be lost.
  - You are about to drop the column `thumbnail` on the `mood_boards` table. All the data in the column will be lost.
  - Made the column `thumbnailKey` on table `floor_plans` required. This step will fail if there are existing NULL values in that column.
  - Made the column `thumbnailUrl` on table `floor_plans` required. This step will fail if there are existing NULL values in that column.
  - Made the column `previewKey` on table `mood_boards` required. This step will fail if there are existing NULL values in that column.
  - Made the column `previewUrl` on table `mood_boards` required. This step will fail if there are existing NULL values in that column.
  - Made the column `thumbnailKey` on table `mood_boards` required. This step will fail if there are existing NULL values in that column.
  - Made the column `thumbnailUrl` on table `mood_boards` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "floor_plans" DROP COLUMN "file",
DROP COLUMN "thumbnail",
ALTER COLUMN "thumbnailKey" SET NOT NULL,
ALTER COLUMN "thumbnailUrl" SET NOT NULL;

-- AlterTable
ALTER TABLE "mood_boards" DROP COLUMN "file",
DROP COLUMN "preview",
DROP COLUMN "thumbnail",
ALTER COLUMN "previewKey" SET NOT NULL,
ALTER COLUMN "previewUrl" SET NOT NULL,
ALTER COLUMN "thumbnailKey" SET NOT NULL,
ALTER COLUMN "thumbnailUrl" SET NOT NULL;
