-- Speed: the website pages count page views, checkout steps and clicks by type and time; this index holds
-- the session, page and id too, so those counts no longer read every stored event.
-- Built CONCURRENTLY so the store's tracking keeps writing meanwhile; the only statement in the file for that reason.
-- (Not in schema.prisma: Prisma cannot describe INCLUDE columns.)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Event_type_ts_cover_idx" ON "Event"("type", "ts") INCLUDE ("sessionId", "path", "id");
