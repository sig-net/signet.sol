#!/usr/bin/env bash
# Starts (or stops) a throwaway bitcoind regtest node in Docker for the BTC e2e suite.
set -euo pipefail

NAME=signet-btc-regtest
RPC_PORT=18443

case "${1:-start}" in
  start)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    docker run -d --name "$NAME" -p ${RPC_PORT}:${RPC_PORT} bitcoin/bitcoin:latest \
      bitcoind -regtest -server=1 -txindex=1 -fallbackfee=0.0001 \
      -rpcuser=signet -rpcpassword=signet -rpcbind=0.0.0.0 -rpcallowip=0.0.0.0/0 \
      -rpcport=${RPC_PORT}
    echo "waiting for bitcoind RPC..."
    for _ in $(seq 1 30); do
      if curl -s --user signet:signet -H 'content-type: application/json' \
        -d '{"jsonrpc":"1.0","id":"ping","method":"getblockchaininfo","params":[]}' \
        "http://127.0.0.1:${RPC_PORT}/" >/dev/null 2>&1; then
        echo "bitcoind regtest ready on :${RPC_PORT}"; exit 0
      fi
      sleep 1
    done
    echo "bitcoind did not become ready" >&2; exit 1
    ;;
  stop)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    ;;
  *)
    echo "usage: $0 [start|stop]" >&2; exit 2
    ;;
esac
