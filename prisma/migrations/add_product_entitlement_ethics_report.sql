-- Ethics checks as a product sold on its own.
-- ProductEntitlement: who may use which paid product (one user or one publisher).
-- EthicsCheckReport: the findings of each run; uploaded files are never stored.
-- FK-free by design, like FormatCheckReport: grants are billing records and
-- reports must survive user, journal and publisher deletion. Mirrors the models
-- of the same names in prisma/schema.prisma.
CREATE TABLE IF NOT EXISTS "ProductEntitlement" (
  "id"             TEXT NOT NULL,
  "product"        TEXT NOT NULL,
  "userId"         TEXT,
  "publisherId"    TEXT,
  "plan"           TEXT NOT NULL DEFAULT 'standard',
  "status"         TEXT NOT NULL DEFAULT 'active',
  "startsAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt"      TIMESTAMP(3),
  "checksPerMonth" INTEGER,
  "externalRef"    TEXT,
  "note"           TEXT,
  "grantedById"    TEXT NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductEntitlement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProductEntitlement_holder_check" CHECK (("userId" IS NULL) <> ("publisherId" IS NULL))
);

CREATE INDEX IF NOT EXISTS "ProductEntitlement_product_userId_idx" ON "ProductEntitlement"("product", "userId");
CREATE INDEX IF NOT EXISTS "ProductEntitlement_product_publisherId_idx" ON "ProductEntitlement"("product", "publisherId");

CREATE TABLE IF NOT EXISTS "EthicsCheckReport" (
  "id"            TEXT NOT NULL,
  "mode"          TEXT NOT NULL,
  "title"         TEXT NOT NULL,
  "status"        TEXT NOT NULL DEFAULT 'running',
  "journalId"     TEXT,
  "manuscriptId"  TEXT,
  "entitlementId" TEXT,
  "engineVersion" TEXT NOT NULL,
  "summary"       JSONB,
  "report"        JSONB,
  "files"         JSONB NOT NULL,
  "assistedCalls" INTEGER NOT NULL DEFAULT 0,
  "checkedById"   TEXT NOT NULL,
  "checkedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt"   TIMESTAMP(3),
  CONSTRAINT "EthicsCheckReport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "EthicsCheckReport_checkedById_checkedAt_idx" ON "EthicsCheckReport"("checkedById", "checkedAt");
CREATE INDEX IF NOT EXISTS "EthicsCheckReport_entitlementId_checkedAt_idx" ON "EthicsCheckReport"("entitlementId", "checkedAt");
CREATE INDEX IF NOT EXISTS "EthicsCheckReport_journalId_idx" ON "EthicsCheckReport"("journalId");

-- Same posture as rls_security_fix.sql: block PostgREST (anon/authenticated) access;
-- Prisma connects as postgres, which bypasses RLS.
ALTER TABLE public."ProductEntitlement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."EthicsCheckReport" ENABLE ROW LEVEL SECURITY;
