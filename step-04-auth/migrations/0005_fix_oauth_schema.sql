-- Fix missing Better Auth JWT & OAuth Provider columns on D1 (0004_better_auth.sql was already applied).
-- All added columns are nullable with safe defaults for SQLite ALTER TABLE compatibility.

-- 1. jwks missing columns
ALTER TABLE "jwks" ADD COLUMN "alg" TEXT;
ALTER TABLE "jwks" ADD COLUMN "crv" TEXT;

-- 2. oauthClient missing columns
ALTER TABLE "oauthClient" ADD COLUMN "backchannelLogoutUri" TEXT;
ALTER TABLE "oauthClient" ADD COLUMN "backchannelLogoutSessionRequired" INTEGER DEFAULT 0;
ALTER TABLE "oauthClient" ADD COLUMN "requirePKCE" INTEGER DEFAULT 1;
ALTER TABLE "oauthClient" ADD COLUMN "dpopBoundAccessTokens" INTEGER DEFAULT 0;

-- 3. oauthResource missing columns
ALTER TABLE "oauthResource" ADD COLUMN "accessTokenTtl" INTEGER;
ALTER TABLE "oauthResource" ADD COLUMN "refreshTokenTtl" INTEGER;
ALTER TABLE "oauthResource" ADD COLUMN "signingAlgorithm" TEXT;
ALTER TABLE "oauthResource" ADD COLUMN "signingKeyId" TEXT;
ALTER TABLE "oauthResource" ADD COLUMN "allowedScopes" TEXT;
ALTER TABLE "oauthResource" ADD COLUMN "customClaims" TEXT;
ALTER TABLE "oauthResource" ADD COLUMN "dpopBoundAccessTokensRequired" INTEGER DEFAULT 0;
ALTER TABLE "oauthResource" ADD COLUMN "disabled" INTEGER DEFAULT 0;
ALTER TABLE "oauthResource" ADD COLUMN "policyVersion" INTEGER DEFAULT 1;
ALTER TABLE "oauthResource" ADD COLUMN "metadata" TEXT;

-- 4. oauthClientResource missing column + composite uniqueness
ALTER TABLE "oauthClientResource" ADD COLUMN "metadata" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "idx_oauthClientResource_client_resource"
  ON "oauthClientResource"("clientId", "resourceId");

-- 5. oauthRefreshToken missing columns
ALTER TABLE "oauthRefreshToken" ADD COLUMN "authorizationCodeId" TEXT;
ALTER TABLE "oauthRefreshToken" ADD COLUMN "requestedUserInfoClaims" TEXT;
ALTER TABLE "oauthRefreshToken" ADD COLUMN "rotatedAt" TEXT;
ALTER TABLE "oauthRefreshToken" ADD COLUMN "rotationReplayResponse" TEXT;
ALTER TABLE "oauthRefreshToken" ADD COLUMN "rotationReplayExpiresAt" TEXT;
ALTER TABLE "oauthRefreshToken" ADD COLUMN "confirmation" TEXT;

-- 6. oauthClientAssertion: remove unpopulated NOT NULL columns (clientId, jti, createdAt)
DROP TABLE IF EXISTS "oauthClientAssertion";
CREATE TABLE IF NOT EXISTS "oauthClientAssertion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "expiresAt" TEXT NOT NULL
);
