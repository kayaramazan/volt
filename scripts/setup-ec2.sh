#!/usr/bin/env bash
#
# setup-ec2.sh — prepare a fresh Ubuntu (22.04 / 24.04) EC2 instance to run
# docker-compose.prod.yml. Run it from the repository root on the instance:
#
#   sudo bash scripts/setup-ec2.sh
#
# It installs Docker with the compose plugin, lets your user run docker, adds
# a swap file on small instances (the image build needs memory) and creates
# .env with a random database password. Safe to run again.
#
#   bash scripts/setup-ec2.sh --env-only     only create .env (no root needed)
#
# The firewall is the EC2 security group: open 80 and 443 to the world and 22
# to your own IP. See docs/deploy-ec2.md.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_ONLY=0
[ "${1:-}" = "--env-only" ] && ENV_ONLY=1

create_env() {
  local env="$ROOT/.env" example="$ROOT/.env.production.example"
  if [ -f "$env" ]; then
    echo "• .env already exists, left as it is"
    return
  fi
  [ -f "$example" ] || { echo "Missing $example" >&2; exit 1; }
  local pw
  pw="$(openssl rand -hex 24)"
  # Fill in the password only; the domain and e-mail are yours to set.
  sed "s|^DB_PASSWORD=.*|DB_PASSWORD=$pw|" "$example" > "$env"
  chmod 600 "$env"
  if [ -n "${SUDO_USER:-}" ]; then chown "$SUDO_USER":"$(id -gn "$SUDO_USER")" "$env"; fi
  echo "• Created .env with a random DB_PASSWORD (set API_DOMAIN and ACME_EMAIL in it)"
}

if [ "$ENV_ONLY" = 1 ]; then
  create_env
  exit 0
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo bash scripts/setup-ec2.sh" >&2
  exit 1
fi
if ! command -v apt-get >/dev/null; then
  echo "This script supports Ubuntu. On another distribution install Docker and the" >&2
  echo "compose plugin yourself, then run: bash scripts/setup-ec2.sh --env-only" >&2
  exit 1
fi

echo "─── Docker ───"
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  echo "• Docker and the compose plugin are already installed"
else
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if command -v systemctl >/dev/null; then systemctl enable --now docker || true; fi

if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  usermod -aG docker "$SUDO_USER"
  echo "• $SUDO_USER can run docker after logging out and in again"
fi

echo "─── Swap ───"
# Building the image needs roughly 2 GB; small instances get a swap file.
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
swap_mb=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 3500 ] && [ "$swap_mb" -lt 1000 ] && [ ! -e /swapfile ]; then
  if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo "• Added a 2 GB swap file (${mem_mb} MB RAM)"
  else
    rm -f /swapfile
    echo "• Could not add swap; on an instance with under 2 GB RAM the build may run out of memory"
  fi
else
  echo "• Swap not needed or already present (${mem_mb} MB RAM, ${swap_mb} MB swap)"
fi

echo "─── Settings ───"
create_env

cat <<MSG

Done. Next:
  1. Point your API host name (DNS A record) at this instance's public IP.
  2. Edit $ROOT/.env: API_DOMAIN and ACME_EMAIL.
  3. Start:  docker compose -f docker-compose.prod.yml up -d --build
  4. Check:  curl https://<API_DOMAIN>/health
MSG
