#!/usr/bin/env bash
# One-time setup of Keystrata on a shared Ubuntu VPS that already runs Caddy, PostgreSQL 16 and Node 22.
# Run as root from the folder holding this script. Safe to re-run: it never overwrites secrets or env files.
set -euo pipefail
cd "$(dirname "$0")"

# service user and folders
id miro >/dev/null 2>&1 || useradd --system --home /opt/miro --shell /usr/sbin/nologin miro
install -d -o miro -g miro -m 755 /opt/miro /opt/miro/releases
install -d -o root -g miro -m 750 /etc/miro /etc/miro/deployments

# database: role and db "miro", password generated here and kept only in /etc/miro/coordinator.env
if ! sudo -u postgres psql -tAc "select 1 from pg_roles where rolname='miro'" | grep -q 1; then
  DB_PASSWORD="$(openssl rand -hex 24)"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "create role miro login password '${DB_PASSWORD}'"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "create database miro owner miro"
else
  DB_PASSWORD=""
fi

# coordinator env (mainnet). Written once; the contract addresses come from /etc/miro/deployments/4663.json.
if [ ! -f /etc/miro/coordinator.env ]; then
  [ -n "$DB_PASSWORD" ] || { echo "role miro exists but /etc/miro/coordinator.env is missing: reset the role password by hand" >&2; exit 1; }
  cat > /etc/miro/coordinator.env <<EOF
CHAIN_ID=4663
RPC_URL=https://rpc.mainnet.chain.robinhood.com
DEPLOYMENTS_FILE=/etc/miro/deployments/4663.json
STORE=pg
DATABASE_URL=postgres://miro:${DB_PASSWORD}@127.0.0.1:5432/miro
JWT_SECRET=$(openssl rand -hex 32)
SIWE_DOMAIN=keystrata.xyz
CORS_ORIGINS=https://keystrata.xyz
TRUST_PROXY=127.0.0.1
CANARY_INTERVAL_MS=600000
LOG_LEVEL=info
EOF
fi
chown root:miro /etc/miro/coordinator.env && chmod 640 /etc/miro/coordinator.env

# web env: server-side only (NEXT_PUBLIC_* values are baked in at build time)
if [ ! -f /etc/miro/web.env ]; then
  # KEYSTRATA_PRELAUNCH=1: the site says "launching soon" instead of calling the coordinator; delete the line at launch
  printf 'COORDINATOR_URL=http://127.0.0.1:4410\nKEYSTRATA_PRELAUNCH=1\n' > /etc/miro/web.env
fi
chown root:miro /etc/miro/web.env && chmod 640 /etc/miro/web.env

# systemd units: web enabled, coordinator installed but left off until the mainnet contracts exist
install -m 644 miro-web.service miro-coordinator.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable miro-web.service

# Caddy site: back up the shared Caddyfile, append the keystrata block once, validate, then reload
if ! grep -q '^keystrata.xyz {' /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%Y%m%d-%H%M%S)-pre-keystrata"
  { echo; cat Caddyfile.keystrata; } >> /etc/caddy/Caddyfile
fi
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
echo "bootstrap done"
