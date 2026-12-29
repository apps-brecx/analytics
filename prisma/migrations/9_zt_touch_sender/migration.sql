-- Clicks in emails and texts keep the tool that sent the message, read from the click itself. Until now all said "klaviyo".
-- The same check runs before every attribution run (checkSenders in lib/jobs/attribution.ts).
UPDATE "Touchpoint" t SET platform = NULL FROM "WebSession" s
 WHERE s.id = t."sessionId" AND t.channel IN ('email', 'sms') AND t.platform = 'klaviyo'
   AND NOT COALESCE(CASE WHEN t.ts = s."startedAt" THEN s."clickIdType" = '_kx' OR s.source ~* 'klaviyo|klclick' END,
                    (SELECT e.url ~* '[?&](_kx=|utm_source=klaviyo)' FROM "Event" e WHERE e."sessionId" = t."sessionId" AND e.ts = t.ts AND e.url IS NOT NULL LIMIT 1),
                    s."clickIdType" = '_kx' OR s.source ~* 'klaviyo|klclick', false);
