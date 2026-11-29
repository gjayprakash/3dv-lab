-- A line about what a piece is for, in the words a stylist would use.
-- Nullable: uploads never have one, and the seed fills it for the defaults.
ALTER TABLE "decor_items" ADD COLUMN "description" TEXT;
