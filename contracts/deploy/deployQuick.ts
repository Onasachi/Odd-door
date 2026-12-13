import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

/**
 * Quick match: the same OddDoor contract deployed a second time, with 1-minute rounds, under its own
 * deployment name. The keeper's house players join a short round as soon as it is within HOUSE_JOIN_SECS
 * (default 60) of closing, which for a 1-minute round is as soon as the first player seals a door.
 * Override the round length with QUICK_ROUND_SECS.
 */
const QUICK_ROUND_SECS = Number(process.env.QUICK_ROUND_SECS ?? 60);

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const d = await hre.deployments.deploy("OddDoorQuick", {
    contract: "OddDoor",
    from: deployer,
    args: [QUICK_ROUND_SECS],
    log: true,
  });
  console.log(`OddDoorQuick (round ${QUICK_ROUND_SECS}s): ${d.address}`);
};
export default func;
func.id = "deploy_oddDoorQuick";
func.tags = ["OddDoorQuick"];
