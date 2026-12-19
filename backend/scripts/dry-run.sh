#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 0 ]]; then
  echo "This simulation accepts no arguments." >&2
  exit 2
fi
cd "$(dirname "$0")/.."
# The sponsor and triager are synthetic. dryRun() also checks the Forge context.
exec forge script contracts/script/Deploy.s.sol:Deploy \
  --rpc-url bnb_smart_chain_testnet \
  --sender 0x1111111111111111111111111111111111111111 \
  --sig 'dryRun()'
