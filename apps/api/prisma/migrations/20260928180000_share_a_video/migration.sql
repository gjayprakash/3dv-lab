-- A share can point at a walkthrough as well as at a look.
--
-- The same table rather than a second one, because everything around a share
-- is the same either way: the token, the owner, the canvas it belongs to, and
-- the revoking that is coming. A second table would duplicate all of it and
-- then need both halves joined to answer "what have I shared".
--
-- Exactly one target, enforced here rather than in the service. A row with
-- neither is a link to nothing and a row with both is a link to two things;
-- neither should be representable, and a check constraint says so once
-- instead of every caller remembering.

ALTER TABLE "visualise_shares" ALTER COLUMN "outputId" DROP NOT NULL;
ALTER TABLE "visualise_shares" ADD COLUMN "videoId" UUID;

ALTER TABLE "visualise_shares" ADD CONSTRAINT "visualise_shares_videoId_fkey"
    FOREIGN KEY ("videoId") REFERENCES "visualise_videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "visualise_shares" ADD CONSTRAINT "visualise_shares_one_target"
    CHECK (("outputId" IS NOT NULL) <> ("videoId" IS NOT NULL));

CREATE INDEX "visualise_shares_videoId_idx" ON "visualise_shares"("videoId");
