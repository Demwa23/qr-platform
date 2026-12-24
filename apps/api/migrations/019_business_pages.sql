-- Business Page codes: a hosted page for a shop, office, restaurant or hotel (hours, contact, location, facilities, socials).
-- Everything lives in qr_codes.payload; images are ordinary uploaded files (files.kind = 'image').

ALTER TYPE qr_type ADD VALUE IF NOT EXISTS 'business';
