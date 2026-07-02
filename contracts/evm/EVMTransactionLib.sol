// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LibRLP} from "solady/src/utils/LibRLP.sol";

/// @title EVMTransactionLib
/// @notice Builds EIP-1559 (type-2) transaction payloads on-chain. Solidity port of
///         signet.rs `EVMTransaction`: `buildForSigning` returns `0x02 || RLP(fields)`
///         for hashing and MPC signing; `buildWithSignature` returns broadcast bytes.
/// @dev All txids/signatures come from outside; this library never signs.
library EVMTransactionLib {
    using LibRLP for LibRLP.List;

    uint8 internal constant EIP1559_TX_TYPE = 0x02;

    struct AccessListEntry {
        address addr;
        bytes32[] storageKeys;
    }

    /// @dev v is the y-parity (0 or 1), per EIP-1559.
    struct Signature {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @dev The nine canonical EIP-1559 fields in RLP order.
    ///      `to == address(0)` means contract creation (empty RLP destination);
    ///      a call to the zero address is not expressible.
    struct EVMTransaction {
        uint64 chainId;
        uint64 nonce;
        uint128 maxPriorityFeePerGas;
        uint128 maxFeePerGas;
        uint128 gasLimit;
        address to;
        uint128 value;
        bytes input;
        AccessListEntry[] accessList;
    }

    function buildForSigning(EVMTransaction memory transaction) internal pure returns (bytes memory) {
        return abi.encodePacked(EIP1559_TX_TYPE, LibRLP.encode(_coreFields(transaction)));
    }

    function buildWithSignature(
        EVMTransaction memory transaction,
        Signature memory signature
    ) internal pure returns (bytes memory) {
        LibRLP.List memory fields = _coreFields(transaction);
        // v/r/s are RLP unsigned integers: minimal big-endian, leading zeros trimmed.
        fields = fields.p(uint256(signature.v)).p(uint256(signature.r)).p(uint256(signature.s));
        return abi.encodePacked(EIP1559_TX_TYPE, LibRLP.encode(fields));
    }

    function hashForSigning(EVMTransaction memory transaction) internal pure returns (bytes32) {
        return keccak256(buildForSigning(transaction));
    }

    function _coreFields(EVMTransaction memory transaction) private pure returns (LibRLP.List memory) {
        LibRLP.List memory accessList = LibRLP.p();
        for (uint256 i = 0; i < transaction.accessList.length; i++) {
            LibRLP.List memory keys = LibRLP.p();
            for (uint256 j = 0; j < transaction.accessList[i].storageKeys.length; j++) {
                keys = keys.p(abi.encodePacked(transaction.accessList[i].storageKeys[j]));
            }
            accessList = accessList.p(
                LibRLP.p(abi.encodePacked(transaction.accessList[i].addr)).p(keys)
            );
        }

        LibRLP.List memory fields = LibRLP
            .p(uint256(transaction.chainId))
            .p(uint256(transaction.nonce))
            .p(uint256(transaction.maxPriorityFeePerGas))
            .p(uint256(transaction.maxFeePerGas))
            .p(uint256(transaction.gasLimit));
        if (transaction.to == address(0)) {
            fields = fields.p(bytes(""));
        } else {
            fields = fields.p(abi.encodePacked(transaction.to));
        }
        return fields.p(uint256(transaction.value)).p(transaction.input).p(accessList);
    }
}
