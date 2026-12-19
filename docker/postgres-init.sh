#!/bin/sh
# Creates the two database roles the platform uses (runs once, on first start of the postgres container):
#   qr_owner – owns the schema, used only by migrations
#   qr_app   – used by the API and worker; subject to row-level security (never owns tables)
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE qr_owner LOGIN CREATEROLE PASSWORD '${QR_OWNER_PASSWORD}';
CREATE ROLE qr_app LOGIN PASSWORD '${QR_APP_PASSWORD}';
GRANT ALL ON DATABASE ${POSTGRES_DB} TO qr_owner;
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO qr_app;
ALTER SCHEMA public OWNER TO qr_owner;
SQL
