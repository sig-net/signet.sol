// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IChainSignatures} from "../interfaces/IChainSignatures.sol";

contract MockChainSignatures is IChainSignatures {
    SignRequest public lastRequest;
    uint256 public lastValue;

    function sign(SignRequest memory _request) external payable {
        lastRequest = _request;
        lastValue = msg.value;
    }
}
