# Deployments

One record per chain the registry is deployed to, written by
[packages/contracts/scripts/deploy.ts](../packages/contracts/scripts/deploy.ts) as `<chainId>.json`: the address, the deterministic deployer
and salt, the deployment transaction and block, the init-code and runtime-bytecode hashes, and the
compiler settings (spec 7.6).

The registry is deployed with CREATE2 through the deterministic deployment proxy at
`0x4e59b44847b379578588920ca78fbf26c0b4956c` with a zero salt, so it has the same address on every
chain. Version 1 is expected at `0x1FA5beB8B8DcD2Ec2C351BD19faD59dDff564E8f`; any change to the
contract's bytecode changes it.

`31337.json` (the local Hardhat network) is not committed. Deploying to Base Sepolia, Ethereum
Sepolia, Base, or Ethereum is an owner step (plan P8.4, P11.3) and needs `DEPLOY_CONFIRM` set to
the chain id.
