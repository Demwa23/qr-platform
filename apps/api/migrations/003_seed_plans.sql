-- Default plan catalogue. Platform admins can edit prices and limits from the admin dashboard.
INSERT INTO plans (id, name, description, price_usd_cents, price_kes, limits, sort_order) VALUES
('free', 'Free', 'Static QR codes and a few dynamic codes to get started.', 0, 0,
 '{"maxDynamicQr":3,"maxStaticQr":50,"monthlyScans":1000,"bulkMaxRows":0,"apiAccess":false,"teamMembers":1,"analyticsRetentionDays":30,"customLogo":false}', 0),
('pro', 'Pro', 'For growing businesses: more dynamic codes, logos and bulk generation.', 1200, 1500,
 '{"maxDynamicQr":100,"maxStaticQr":-1,"monthlyScans":50000,"bulkMaxRows":500,"apiAccess":false,"teamMembers":5,"analyticsRetentionDays":365,"customLogo":true}', 1),
('business', 'Business', 'High volume, API access and larger teams.', 3900, 5000,
 '{"maxDynamicQr":2000,"maxStaticQr":-1,"monthlyScans":1000000,"bulkMaxRows":5000,"apiAccess":true,"teamMembers":25,"analyticsRetentionDays":730,"customLogo":true}', 2)
ON CONFLICT (id) DO NOTHING;
