// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Bitcoin transaction model, Solidity port of signet.rs's minimal
///         rust-bitcoin-inspired types. Every `bytes32` txid at this level is in
///         DISPLAY order (as block explorers show); encoders reverse to wire order.

/// @dev A reference to a previous transaction output.
struct OutPoint {
    bytes32 txid;
    uint32 vout;
}

struct TxIn {
    OutPoint previousOutput;
    bytes scriptSig;
    uint32 sequence;
    bytes[] witness;
}

struct TxOut {
    uint64 value; // satoshis
    bytes scriptPubkey;
}

struct BitcoinTransaction {
    uint32 version; // 1 or 2 (BIP-68); SegWit signing requires 2
    uint32 lockTime;
    TxIn[] inputs;
    TxOut[] outputs;
}

error UnsupportedVersion(uint32 version);
error SegwitRequiresVersion2(uint32 version);
error InputIndexOutOfBounds(uint256 index, uint256 inputCount);
error HighSValue();
error ZeroSignatureValue();

uint8 constant SIGHASH_ALL = 0x01;
