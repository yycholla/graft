#!/usr/bin/env bash
# Start the development images with fresh keys and local-only published ports.
set -euo pipefail
source_file="${1:?Pass the MoncuraHR checkout}/dev-containers/nix-images/compose.yml"
test -f "$source_file"
dir=$(mktemp -d "$HOME/.cache/graphed-mhr.XXXXXX")
echo "Local compose file: $dir/compose.yml"
sed '/^  frontend:/,$d;s/5434:5432/127.0.0.1:15434:5432/;s/4001:4000/127.0.0.1:14001:4000/;s|https://auth.moncura.com|http://localhost:1|' "$source_file" > "$dir/compose.yml"
cd "$dir"
grep -q '127.0.0.1:15434:5432' compose.yml
grep -q '127.0.0.1:14001:4000' compose.yml
openssl genpkey -algorithm RSA -out jwt_private.pem -pkeyopt rsa_keygen_bits:2048
openssl rsa -in jwt_private.pem -pubout -out jwt_public.pem
# The backend container runs as a separate user. The parent directory is mode 0700.
chmod 644 jwt_private.pem
AUTH_CLIENT_SECRET='' PUBLIC_AUTH_BASE_URL=http://localhost:1 docker compose up -d backend
