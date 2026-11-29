-- A progress heartbeat for a scan, so a pass abandoned by a dead process can be
-- told from one that is still working. Existing rows take their creation time:
-- nothing is holding them, so they should read as stale straight away.
ALTER TABLE "mood_board_scans" ADD COLUMN "updatedAt" TIMESTAMP(3);
UPDATE "mood_board_scans" SET "updatedAt" = "createdAt";
ALTER TABLE "mood_board_scans" ALTER COLUMN "updatedAt" SET NOT NULL;
