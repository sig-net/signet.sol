// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BtcEncoding} from "../bitcoin/BtcEncoding.sol";
import {BtcSignatureLib} from "../bitcoin/BtcSignatureLib.sol";
import {BtcTransactionLib} from "../bitcoin/BtcTransactionLib.sol";
import {BitcoinTransaction, OutPoint, TxIn, TxOut} from "../bitcoin/BtcTypes.sol";
import {IChainSignatures} from "../interfaces/IChainSignatures.sol";

/// @title TestBtcTxBuilder
/// @dev Thin external harness over the Bitcoin libraries for tests, plus the
///      ChainSignatures MPC request demo.
contract TestBtcTxBuilder {
    IChainSignatures public immutable signer;

    constructor(address _signer) {
        signer = IChainSignatures(_signer);
    }

    function writeVarInt(uint64 v) external pure returns (bytes memory) {
        return BtcEncoding.writeVarInt(v);
    }

    function writeVarSlice(bytes memory data) external pure returns (bytes memory) {
        return BtcEncoding.writeVarSlice(data);
    }

    function writeUint32LE(uint32 v) external pure returns (bytes memory) {
        return BtcEncoding.writeUint32LE(v);
    }

    function writeUint64LE(uint64 v) external pure returns (bytes memory) {
        return BtcEncoding.writeUint64LE(v);
    }

    function reverseBytes32(bytes32 v) external pure returns (bytes32) {
        return BtcEncoding.reverseBytes32(v);
    }

    function sha256d(bytes memory data) external pure returns (bytes32) {
        return BtcEncoding.sha256d(data);
    }

    function serialize(BitcoinTransaction memory transaction) external pure returns (bytes memory) {
        return BtcTransactionLib.serialize(transaction);
    }

    function computeTxid(BitcoinTransaction memory transaction) external pure returns (bytes32) {
        return BtcTransactionLib.computeTxid(transaction);
    }

    function buildForSigningSegwit(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) external pure returns (bytes memory) {
        return BtcTransactionLib.buildForSigningSegwit(transaction, inputIndex, scriptCode, value);
    }

    function segwitSignatureHash(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes memory scriptCode,
        uint64 value
    ) external pure returns (bytes32) {
        return BtcTransactionLib.segwitSignatureHash(transaction, inputIndex, scriptCode, value);
    }

    function buildWithWitness(
        BitcoinTransaction memory transaction,
        uint256 inputIndex,
        bytes[] memory witnessStack
    ) external pure returns (bytes memory) {
        return BtcTransactionLib.buildWithWitness(transaction, inputIndex, witnessStack);
    }

    function serializeEcdsaSignature(bytes32 r, bytes32 s) external pure returns (bytes memory) {
        return BtcSignatureLib.serializeEcdsaSignature(r, s);
    }

    function p2wpkhWitness(
        bytes32 r,
        bytes32 s,
        bytes memory pubkey
    ) external pure returns (bytes[] memory) {
        return BtcSignatureLib.p2wpkhWitness(r, s, pubkey);
    }

    /// @dev Demo of the MPC flow: build a 1-in/1-out P2WPKH spend, compute the
    ///      BIP-143 digest on-chain, and request the signature from ChainSignatures.
    function requestSignatureForBtcTransfer(
        bytes32 prevTxid,
        uint32 prevVout,
        bytes memory scriptCode,
        uint64 inputValue,
        bytes memory recipientScriptPubkey,
        uint64 sendValue,
        uint32 keyVersion,
        string memory path,
        string memory algo,
        string memory dest,
        string memory params
    ) external payable {
        TxIn[] memory inputs = new TxIn[](1);
        inputs[0] = TxIn({
            previousOutput: OutPoint({txid: prevTxid, vout: prevVout}),
            scriptSig: "",
            sequence: 0xffffffff,
            witness: new bytes[](0)
        });
        TxOut[] memory outputs = new TxOut[](1);
        outputs[0] = TxOut({value: sendValue, scriptPubkey: recipientScriptPubkey});

        BitcoinTransaction memory transaction =
            BitcoinTransaction({version: 2, lockTime: 0, inputs: inputs, outputs: outputs});

        signer.sign{value: msg.value}(
            IChainSignatures.SignRequest({
                payload: BtcTransactionLib.segwitSignatureHash(transaction, 0, scriptCode, inputValue),
                path: path,
                keyVersion: keyVersion,
                algo: algo,
                dest: dest,
                params: params
            })
        );
    }
}
