-- CreateTable
CREATE TABLE "Connection" (
    "provider" TEXT NOT NULL,
    "secret" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Connection_pkey" PRIMARY KEY ("provider")
);
