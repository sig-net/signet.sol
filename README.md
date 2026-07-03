# signet.sol

Solidity port of the [signet.rs](https://github.com/sig-net/signet.rs) transaction-builder model: internal `pure` libraries that build EVM and Bitcoin transaction payloads on-chain, so contracts can compute signing digests themselves and request signatures from the ChainSignatures MPC network.

Supported transaction types: EIP-1559 (type 2) for EVM, and SegWit v0 (P2WPKH / P2WSH spends, `SIGHASH_ALL`, tx version 2) for Bitcoin. Taproot, PSBT, legacy sighash, and other EVM tx types are out of scope — see `docs/superpowers/specs/2026-07-02-signet-sol-txbuilder-design.md` for the full design.

## Layout

- `contracts/evm/EVMTransactionLib.sol` — EIP-1559 structs plus `buildForSigning` / `buildWithSignature` / `hashForSigning` (RLP via solady `LibRLP`).
- `contracts/bitcoin/` — `BtcTypes` (structs, errors, constants), `BtcEncoding` (varints, little-endian writers, sha256d), `BtcTransactionLib` (`serialize`, `computeTxid`, BIP-143 `buildForSigningSegwit` / `segwitSignatureHash`, `buildWithWitness`), `BtcSignatureLib` (canonical DER + sighash byte, P2WPKH witness helper). Txids at the struct level are display order; encoders reverse to wire order.
- `contracts/utils/` — `TestEVMTxBuilder` / `TestBtcTxBuilder`: thin external harnesses over the libraries plus `requestSignatureFor…` demos of the `IChainSignatures.sign` MPC flow.
- `contracts/interfaces/IChainSignatures.sol`, `contracts/mocks/` — MPC signer interface, test mocks.

## Tests

Unit tests are byte-for-byte golden tests against independent oracles: viem (EVM serialization), bitcoinjs-lib (BTC serialization, txids, BIP-143 digests, PSBT-signed assembly), `@noble/curves` (DER), the official BIP-143 spec vectors, and fixtures generated from the signet.rs crate itself.

```shell
pnpm install
pnpm test:unit        # full golden suite on the local Hardhat node
pnpm compile && pnpm lint && pnpm typecheck && pnpm format
```

End-to-end suites:

```shell
# EVM: broadcast on-chain-built transactions against the local Hardhat node (part of test:unit)
pnpm hardhat test nodejs test/evm/EVMTransactionLib.e2e.test.ts

# Bitcoin: spend a real P2WPKH UTXO on a throwaway bitcoind regtest node (Docker; auto-skips when unreachable)
./scripts/btc-regtest.sh start
pnpm test:integration:btc
./scripts/btc-regtest.sh stop
```

## Deployment

Copy `.env.example` to `.env` and fill in the Sepolia RPC URL, private key, and Etherscan API key, then:

```shell
pnpm deploy:sepolia   # TestEVMTxBuilder via Ignition
pnpm hardhat ignition deploy ignition/modules/TestBtcTxBuilder.ts --network sepolia
```

The Sepolia MPC integration test (`pnpm test:integration`) is a work in progress and currently skipped.
