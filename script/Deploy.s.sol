// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {QuayProof} from "../contracts/QuayProof.sol";

interface BroadcastVm {
    function startBroadcast() external;
    function stopBroadcast() external;
}

/// @notice Base Sepolia deployment entry point. Public role addresses are explicit;
/// signing keys stay in the selected wallet/keystore, outside the source code.
contract DeployQuayProof {
    BroadcastVm private constant vm = BroadcastVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error WrongChain(uint256 actualChainId);

    function run(address shippingAgent, address forwarder, address terminal, address gate, address platform)
        external
        returns (QuayProof deployed)
    {
        if (block.chainid != 84532) revert WrongChain(block.chainid);
        vm.startBroadcast();
        deployed = new QuayProof(shippingAgent, forwarder, terminal, gate, platform);
        vm.stopBroadcast();
    }
}
