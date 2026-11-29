-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('decorate', 'cleanup', 'unknown');

-- CreateEnum
CREATE TYPE "AiUsageStatus" AS ENUM ('pending', 'success', 'error', 'rejected', 'timeout', 'invalid_output');

-- CreateEnum
CREATE TYPE "AiCostSource" AS ENUM ('estimate', 'mesh', 'estimate_final');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "aiCostUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
ADD COLUMN     "aiRequests" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ai_usage_events" (
    "id" UUID NOT NULL,
    "requestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "userId" UUID NOT NULL,
    "projectId" UUID,
    "sessionId" TEXT,
    "feature" "AiFeature" NOT NULL,
    "purpose" TEXT NOT NULL,
    "modelRequested" TEXT NOT NULL,
    "model" TEXT,
    "provider" TEXT,
    "stream" BOOLEAN NOT NULL DEFAULT false,
    "attemptNo" INTEGER NOT NULL DEFAULT 1,
    "isRetry" BOOLEAN NOT NULL DEFAULT false,
    "fallbackTriggered" BOOLEAN,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "totalTokens" INTEGER,
    "cachedTokens" INTEGER,
    "imageTokens" INTEGER,
    "reasoningTokens" INTEGER,
    "imagesGenerated" INTEGER,
    "costUsd" DECIMAL(12,8),
    "platformFeeUsd" DECIMAL(12,8),
    "estimatedCostUsd" DECIMAL(12,8),
    "costSource" "AiCostSource" NOT NULL DEFAULT 'estimate',
    "pricingSnapshot" JSONB,
    "latencyMs" INTEGER,
    "providerLatencyMs" INTEGER,
    "platformLatencyMs" INTEGER,
    "ttftMs" INTEGER,
    "tokensPerSecond" DOUBLE PRECISION,
    "status" "AiUsageStatus" NOT NULL DEFAULT 'pending',
    "httpStatus" INTEGER,
    "errorCode" TEXT,
    "errorCategory" TEXT,
    "errorMessage" TEXT,
    "failureStage" TEXT,
    "requestBytes" INTEGER,
    "responseBytes" INTEGER,
    "imageCount" INTEGER NOT NULL DEFAULT 0,
    "tags" JSONB,
    "enrichAttempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ai_usage_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_daily" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "model" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "succeeded" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "promptTokens" INTEGER NOT NULL DEFAULT 0,
    "completionTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "imageTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "platformFeeUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "estimatedCostUsd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "latencySumMs" BIGINT NOT NULL DEFAULT 0,
    "latencyMaxMs" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_usage_daily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_usage_events_requestId_key" ON "ai_usage_events"("requestId");

-- CreateIndex
CREATE INDEX "ai_usage_events_userId_createdAt_idx" ON "ai_usage_events"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ai_usage_events_userId_feature_createdAt_idx" ON "ai_usage_events"("userId", "feature", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_events_projectId_createdAt_idx" ON "ai_usage_events"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_events_status_createdAt_idx" ON "ai_usage_events"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_events_sessionId_idx" ON "ai_usage_events"("sessionId");

-- CreateIndex
CREATE INDEX "ai_usage_events_costSource_completedAt_idx" ON "ai_usage_events"("costSource", "completedAt");

-- CreateIndex
CREATE INDEX "ai_usage_daily_userId_day_idx" ON "ai_usage_daily"("userId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "ai_usage_daily_userId_day_feature_model_key" ON "ai_usage_daily"("userId", "day", "feature", "model");

-- AddForeignKey
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_daily" ADD CONSTRAINT "ai_usage_daily_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
