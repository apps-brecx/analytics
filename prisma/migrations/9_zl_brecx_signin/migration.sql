-- Sign-in with the Brecx account: three empty columns on the people list. Nothing else is touched.
SET lock_timeout = '5s';

ALTER TABLE "TeamMember" ADD COLUMN IF NOT EXISTS "brecxId" TEXT;
ALTER TABLE "TeamMember" ADD COLUMN IF NOT EXISTS "brecxRole" TEXT;
ALTER TABLE "TeamMember" ADD COLUMN IF NOT EXISTS "brecxCheckedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "TeamMember_brecxId_key" ON "TeamMember"("brecxId");
