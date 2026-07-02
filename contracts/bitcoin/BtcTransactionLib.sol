// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {
    BitcoinTransaction,
    TxIn,
    TxOut,
    OutPoint,
    UnsupportedVersion,
    SegwitRequiresVersion2,
    InputIndexOutOfBounds,
    SIGHASH_ALL
} from "./BtcTypes.sol";
import {BtcEncoding} from "./BtcEncoding.sol";

/// @title BtcTransactionLib
/// @notice Solidity port of signet.rs `BitcoinTransaction`: BIP-144 serialization,
///         BIP-141 txid, BIP-143 SegWit v0 signing preimage (SIGHASH_ALL only).
library BtcTransactionLib {
    uint8 internal constant SEGWIT_MARKER = 0x00;
    uint8 internal constant SEGWIT_FLAG = 0x01;

    /// @notice Serializes the transaction: BIP-144 layout when any input carries
    ///         witness data (or, to avoid ambiguity, when there are no inputs),
    ///         legacy layout otherwise. Mirrors signet.rs `serialize()`.
    function serialize(BitcoinTransaction memory transaction) internal pure returns (bytes memory) {
        _checkVersion(transaction.version);
        if (_usesSegwitSerialization(transaction)) {
            bytes memory witnessSection = "";
            for (uint256 i = 0; i < transaction.inputs.length; i++) {
                witnessSection = bytes.concat(
                    witnessSection,
                    BtcEncoding.writeWitnessStack(transaction.inputs[i].witness)
                );
            }
            return bytes.concat(
                BtcEncoding.writeUint32LE(transaction.version),
                abi.encodePacked(SEGWIT_MARKER, SEGWIT_FLAG),
                _encodeInputs(transaction.inputs),
                _encodeOutputs(transaction.outputs),
                witnessSection,
                BtcEncoding.writeUint32LE(transaction.lockTime)
            );
        }
        return _serializeWithoutWitness(transaction);
    }

    /// @notice BIP-141 transaction id: double SHA-256 of the witness-stripped
    ///         serialization, returned in DISPLAY order so it plugs directly into
    ///         `OutPoint.txid`. Mirrors signet.rs `compute_txid()`.
    function computeTxid(BitcoinTransaction memory transaction) internal pure returns (bytes32) {
        _checkVersion(transaction.version);
        return BtcEncoding.reverseBytes32(BtcEncoding.sha256d(_serializeWithoutWitness(transaction)));
    }

    /// @notice The exact BIP-143 signing preimage for `inputIndex`, with the 4-byte
    ///         little-endian SIGHASH_ALL suffix. sha256d of this is the digest to
    ///         sign. Mirrors signet.rs `build_for_signing_segwit()`.
    /// @param scriptCode Raw script (no length prefix): the canonical
    ///        `76a914{pubKeyHash}88ac` for P2WPKH, the witness script for P2WSH.
    /// @param value Satoshi value of the output being spent.
    function buildForSigningSegwit(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) internal pure returns (bytes memory) {
        if (transaction.version != 2) revert SegwitRequiresVersion2(transaction.version);
        if (inputIndex >= transaction.inputs.length) {
            revert InputIndexOutOfBounds(inputIndex, transaction.inputs.length);
        }

        bytes memory prevouts = "";
        bytes memory sequences = "";
        for (uint256 i = 0; i < transaction.inputs.length; i++) {
            prevouts = bytes.concat(prevouts, _encodeOutPoint(transaction.inputs[i].previousOutput));
            sequences = bytes.concat(sequences, BtcEncoding.writeUint32LE(transaction.inputs[i].sequence));
        }

        bytes memory outputs = "";
        for (uint256 i = 0; i < transaction.outputs.length; i++) {
            outputs = bytes.concat(
                outputs,
                BtcEncoding.writeUint64LE(transaction.outputs[i].value),
                BtcEncoding.writeVarSlice(transaction.outputs[i].scriptPubkey)
            );
        }

        // BIP-143 preimage. Note: no BIP-144 marker/flag, and attached witness
        // data on any input has no effect on the preimage.
        return bytes.concat(
            BtcEncoding.writeUint32LE(transaction.version),
            abi.encodePacked(BtcEncoding.sha256d(prevouts)),
            abi.encodePacked(BtcEncoding.sha256d(sequences)),
            _encodeOutPoint(transaction.inputs[inputIndex].previousOutput),
            BtcEncoding.writeVarSlice(scriptCode),
            BtcEncoding.writeUint64LE(value),
            BtcEncoding.writeUint32LE(transaction.inputs[inputIndex].sequence),
            abi.encodePacked(BtcEncoding.sha256d(outputs)),
            BtcEncoding.writeUint32LE(transaction.lockTime),
            BtcEncoding.writeUint32LE(uint32(SIGHASH_ALL))
        );
    }

    /// @notice sha256d of the BIP-143 preimage — the digest handed to the MPC
    ///         signer. Returned raw (BIP-143 digests are not byte-reversed).
    function segwitSignatureHash(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) internal pure returns (bytes32) {
        return BtcEncoding.sha256d(buildForSigningSegwit(transaction, inputIndex, scriptCode, value));
    }

    /// @notice Attaches `witnessStack` to `inputs[inputIndex]` (on the in-memory
    ///         struct) and returns the full BIP-144 serialization. Mirrors
    ///         signet.rs `build_with_witness()`.
    function buildWithWitness(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes[] memory witnessStack
    ) internal pure returns (bytes memory) {
        if (inputIndex >= transaction.inputs.length) {
            revert InputIndexOutOfBounds(inputIndex, transaction.inputs.length);
        }
        transaction.inputs[inputIndex].witness = witnessStack;
        return serialize(transaction);
    }

    function _serializeWithoutWitness(
        BitcoinTransaction memory transaction
    ) private pure returns (bytes memory) {
        return bytes.concat(
            BtcEncoding.writeUint32LE(transaction.version),
            _encodeInputs(transaction.inputs),
            _encodeOutputs(transaction.outputs),
            BtcEncoding.writeUint32LE(transaction.lockTime)
        );
    }

    function _encodeInputs(TxIn[] memory inputs) private pure returns (bytes memory) {
        bytes memory out = BtcEncoding.writeVarInt(uint64(inputs.length));
        for (uint256 i = 0; i < inputs.length; i++) {
            out = bytes.concat(
                out,
                _encodeOutPoint(inputs[i].previousOutput),
                BtcEncoding.writeVarSlice(inputs[i].scriptSig),
                BtcEncoding.writeUint32LE(inputs[i].sequence)
            );
        }
        return out;
    }

    function _encodeOutputs(TxOut[] memory outputs) private pure returns (bytes memory) {
        bytes memory out = BtcEncoding.writeVarInt(uint64(outputs.length));
        for (uint256 i = 0; i < outputs.length; i++) {
            out = bytes.concat(
                out,
                BtcEncoding.writeUint64LE(outputs[i].value),
                BtcEncoding.writeVarSlice(outputs[i].scriptPubkey)
            );
        }
        return out;
    }

    function _encodeOutPoint(OutPoint memory outpoint) private pure returns (bytes memory) {
        // Struct-level txid is display order; the wire wants it reversed.
        return bytes.concat(
            abi.encodePacked(BtcEncoding.reverseBytes32(outpoint.txid)),
            BtcEncoding.writeUint32LE(outpoint.vout)
        );
    }

    function _usesSegwitSerialization(
        BitcoinTransaction memory transaction
    ) private pure returns (bool) {
        for (uint256 i = 0; i < transaction.inputs.length; i++) {
            if (transaction.inputs[i].witness.length > 0) return true;
        }
        // No inputs: use BIP-141 layout to avoid serialization ambiguity
        // (mirrors signet.rs / rust-bitcoin).
        return transaction.inputs.length == 0;
    }

    function _checkVersion(uint32 version) private pure {
        if (version != 1 && version != 2) revert UnsupportedVersion(version);
    }
}
