-- The tour asks the model one question — what the rooms are and which order to
-- walk them in — and every model call is metered by feature.
ALTER TYPE "AiFeature" ADD VALUE IF NOT EXISTS 'tour';
