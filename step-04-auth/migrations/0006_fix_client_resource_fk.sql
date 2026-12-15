-- Fix oauthClientResource.resourceId foreign key target:
-- @better-auth/oauth-provider stores oauthResource.identifier (the resource URL)
-- in oauthClientResource.resourceId and defines the reference against
-- oauthResource(identifier), whereas 0004_better_auth.sql referenced oauthResource(id).

DROP TABLE IF EXISTS "oauthClientResource";

CREATE TABLE "oauthClientResource" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "clientId" TEXT NOT NULL REFERENCES "oauthClient"("clientId") ON DELETE CASCADE,
  "resourceId" TEXT NOT NULL REFERENCES "oauthResource"("identifier") ON DELETE CASCADE,
  "metadata" TEXT,
  "createdAt" TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_oauthClientResource_client_resource"
  ON "oauthClientResource"("clientId", "resourceId");
