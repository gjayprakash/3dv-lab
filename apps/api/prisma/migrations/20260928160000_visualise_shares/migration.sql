-- A look, handed out as a link anybody can open.
--
-- Purely additive: nothing existing gains a column, and no look changes.
-- Until someone shares one, this table stays empty and the product behaves
-- exactly as it did.
--
-- The token is the whole of the secret, which is why it is its own column
-- with a unique index rather than the output's id reused. An id can leak
-- through a URL somewhere else; a share has to be deliberate.
--
-- Both foreign keys cascade. A share must not outlive the picture it points
-- at, and a deleted canvas should not leave a link that resolves to nothing.

CREATE TABLE "visualise_shares" (
    "id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "canvasId" UUID NOT NULL,
    "outputId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Revoked, never deleted, so a dead link can say so rather than 404.
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "visualise_shares_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "visualise_shares_token_key" ON "visualise_shares"("token");
-- The owner's own list, newest first, for the screen that turns links off.
CREATE INDEX "visualise_shares_ownerId_createdAt_idx" ON "visualise_shares"("ownerId", "createdAt");
CREATE INDEX "visualise_shares_canvasId_idx" ON "visualise_shares"("canvasId");

ALTER TABLE "visualise_shares" ADD CONSTRAINT "visualise_shares_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "visualise_shares" ADD CONSTRAINT "visualise_shares_canvasId_fkey"
    FOREIGN KEY ("canvasId") REFERENCES "visualise_canvases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "visualise_shares" ADD CONSTRAINT "visualise_shares_outputId_fkey"
    FOREIGN KEY ("outputId") REFERENCES "visualisation_outputs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
