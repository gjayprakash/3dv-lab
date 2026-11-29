-- Kept out of "Decorate with AI" and the presets, still placeable by hand.
ALTER TABLE "decor_items" ADD COLUMN "manualOnly" BOOLEAN NOT NULL DEFAULT false;
