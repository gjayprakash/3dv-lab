-- The fidelity gate: every look carries its verdict and which attempt it is,
-- and a run can be asked to render one look again.
ALTER TABLE "visualisation_outputs" ADD COLUMN "check" JSONB;
ALTER TABLE "visualisation_outputs" ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "visualisations" ADD COLUMN "retryOutputId" UUID;
