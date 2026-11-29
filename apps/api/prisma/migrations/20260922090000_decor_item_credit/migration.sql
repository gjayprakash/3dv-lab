-- Where a bundled mesh came from. Nineteen of them are CC-BY-4.0, which
-- requires the author to be named somewhere the user can see; the credit
-- travels with the item so the studio can list it.
ALTER TABLE "decor_items" ADD COLUMN "creditLicense" TEXT;
ALTER TABLE "decor_items" ADD COLUMN "creditAuthors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "decor_items" ADD COLUMN "creditUrl" TEXT;
