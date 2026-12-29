-- Every email and text credit was stored as "klaviyo", whichever tool sent the message. From now on only Klaviyo's own are;
-- the attribution job (hourly for 30 days, nightly for 120) marks those again from each visit's source.
UPDATE "AttributionCredit" SET platform = NULL WHERE channel IN ('email', 'sms') AND platform = 'klaviyo';
