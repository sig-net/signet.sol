import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const DEFAULT_SIGNER_ADDRESS = "0x83458E8Bf8206131Fe5c05127007FA164c0948A2"; // ChainSignatures on Sepolia

const TestBtcTxBuilderModule = buildModule("TestBtcTxBuilder", (m) => {
  const signerAddress = m.getParameter("signerAddress", DEFAULT_SIGNER_ADDRESS);
  const testBtcTxBuilder = m.contract("TestBtcTxBuilder", [signerAddress]);
  return { testBtcTxBuilder };
});

export default TestBtcTxBuilderModule;
