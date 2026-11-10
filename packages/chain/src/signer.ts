// The Signer interface (spec 9.3, 10.2; plan P2.7). The service never holds a production key
// in memory: production signs through a key service (AWS KMS, secp256k1, Phase 8) behind this
// same interface. The local-key implementation is for development and tests only.
import type { Address, Hex, LocalAccount, TransactionSerializable } from "viem";
import { generatePrivateKey, privateKeyToAccount, toAccount } from "viem/accounts";

export interface Signer {
  /** The signer's address, lowercase. */
  readonly address: Address;
  /** Sign a transaction and return it serialized, ready to send. */
  signTransaction(tx: TransactionSerializable): Promise<Hex>;
}

/** A signer holding its key in memory. Development and tests only; never a real key. */
export class LocalKeySigner implements Signer {
  readonly address: Address;
  private readonly account: LocalAccount;

  constructor(privateKey: Hex) {
    this.account = privateKeyToAccount(privateKey);
    this.address = this.account.address.toLowerCase() as Address;
  }

  static random(): LocalKeySigner {
    return new LocalKeySigner(generatePrivateKey());
  }

  signTransaction(tx: TransactionSerializable): Promise<Hex> {
    return this.account.signTransaction(tx);
  }
}

/** A viem account that signs transactions through a Signer and nothing else. */
export function signerAccount(signer: Signer): LocalAccount {
  const refuse = async (): Promise<Hex> => {
    throw new Error("this signer signs registry transactions only");
  };
  return toAccount({
    address: signer.address,
    signTransaction: (tx) => signer.signTransaction(tx),
    signMessage: refuse,
    signTypedData: refuse,
  });
}
