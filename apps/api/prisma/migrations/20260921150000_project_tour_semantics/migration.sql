-- What the model said about a plan's rooms, kept beside the project and keyed
-- by a hash of the geometry it describes. A plan nobody has changed is then
-- answered from here rather than over the network, because the download path
-- must never wait on a model.
ALTER TABLE "projects"
  ADD COLUMN "tourSemantics" JSONB,
  ADD COLUMN "tourSemanticsHash" TEXT;
