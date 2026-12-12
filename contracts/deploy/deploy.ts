import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/** Round length in seconds (2 minutes for the demo). Override with ROUND_SECS. */
const ROUND_SECS = Number(process.env.ROUND_SECS ?? 120);

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const d = await hre.deployments.deploy("OddDoor", { from: deployer, args: [ROUND_SECS], log: true });
  console.log(`OddDoor (round ${ROUND_SECS}s): ${d.address}`);
};
export default func;
func.id = "deploy_oddDoor";
func.tags = ["OddDoor"];
