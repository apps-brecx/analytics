-- Search index: one small row per searchable record, so the search box answers from
-- one indexed table instead of scanning orders, lines and labels on every keystroke.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE "SearchDoc" (
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sub" TEXT,
    "extra" TEXT,
    "flag" TEXT,
    "at" TIMESTAMP(3),
    "amount" DECIMAL(14,2),
    "n" INTEGER,
    "words" TEXT NOT NULL,
    "keys" TEXT[],
    "sort" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "private" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchDoc_pkey" PRIMARY KEY ("kind", "key")
);

CREATE INDEX "SearchDoc_words_trgm" ON "SearchDoc" USING GIN ("words" gin_trgm_ops);
CREATE INDEX "SearchDoc_keys_gin" ON "SearchDoc" USING GIN ("keys");
