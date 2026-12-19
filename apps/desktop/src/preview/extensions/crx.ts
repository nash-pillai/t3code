// oxlint-disable effecttsgo/node-builtin-import -- Synchronous hashing for the extension id outside any Effect runtime.
import * as NodeCrypto from "node:crypto";

/**
 * Chrome Web Store packages (CRX2 and CRX3): a signed header followed by a
 * ZIP archive. Only what installation needs is read: the archive and the
 * public keys, whose hash is the extension id.
 */
export interface CrxPackage {
  readonly proofs: ReadonlyArray<{ readonly key: Uint8Array; readonly signature: Uint8Array }>;
  readonly signedHeader: Uint8Array | null;
  readonly archive: Uint8Array;
}

// oxlint-disable-next-line effecttsgo/extends-native-error -- The binary parser runs synchronously outside Effect.
export class CrxFormatError extends Error {}

const readUint32 = (bytes: Uint8Array, offset: number): number => {
  if (offset + 4 > bytes.length) throw new CrxFormatError("The package is truncated.");
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, true);
};

/** Minimal protobuf walk over the length-delimited fields of one message. */
function* lengthDelimitedFields(
  bytes: Uint8Array,
): Generator<{ readonly field: number; readonly value: Uint8Array }> {
  let offset = 0;
  const varint = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (offset >= bytes.length) throw new CrxFormatError("The package header is truncated.");
      const byte = bytes[offset++]!;
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
      if (shift > 28) throw new CrxFormatError("The package header contains an oversized integer.");
    }
  };
  while (offset < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wireType = tag & 7;
    if (wireType === 0) varint();
    else if (wireType === 1) offset += 8;
    else if (wireType === 5) offset += 4;
    else if (wireType === 2) {
      const length = varint();
      if (offset + length > bytes.length) {
        throw new CrxFormatError("The package header is truncated.");
      }
      yield { field, value: bytes.subarray(offset, offset + length) };
      offset += length;
    } else throw new CrxFormatError(`Unsupported protobuf wire type ${wireType}.`);
  }
}

export function parseCrx(bytes: Uint8Array): CrxPackage {
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== "Cr24") {
    throw new CrxFormatError("Not a Chrome extension package.");
  }
  const version = readUint32(bytes, 4);
  if (version === 2) {
    const keyLength = readUint32(bytes, 8);
    const signatureLength = readUint32(bytes, 12);
    const archiveOffset = 16 + keyLength + signatureLength;
    if (archiveOffset >= bytes.length) throw new CrxFormatError("The package is truncated.");
    return {
      proofs: [
        {
          key: bytes.subarray(16, 16 + keyLength),
          signature: bytes.subarray(16 + keyLength, archiveOffset),
        },
      ],
      signedHeader: null,
      archive: bytes.subarray(archiveOffset),
    };
  }
  if (version !== 3) throw new CrxFormatError(`Unsupported package version ${version}.`);
  const headerLength = readUint32(bytes, 8);
  if (12 + headerLength >= bytes.length) throw new CrxFormatError("The package is truncated.");
  const header = bytes.subarray(12, 12 + headerLength);
  const proofs: Array<{ key: Uint8Array; signature: Uint8Array }> = [];
  let signedHeader: Uint8Array | null = null;
  for (const { field, value } of lengthDelimitedFields(header)) {
    if (field === 10000) signedHeader = value;
    if (field !== 2 && field !== 3) continue;
    let key: Uint8Array | undefined;
    let signature: Uint8Array | undefined;
    for (const proof of lengthDelimitedFields(value)) {
      if (proof.field === 1) key = proof.value;
      if (proof.field === 2) signature = proof.value;
    }
    if (key && signature) proofs.push({ key, signature });
  }
  if (!signedHeader) throw new CrxFormatError("The package has no signed header.");
  return { proofs, signedHeader, archive: bytes.subarray(12 + headerLength) };
}

/** Chrome's id for a public key: the first 128 bits of its SHA-256, written with letters a-p. */
export function extensionIdFromPublicKey(publicKey: Uint8Array): string {
  const digest = NodeCrypto.createHash("sha256").update(publicKey).digest("hex").slice(0, 32);
  return digest.replace(/[0-9a-f]/g, (digit) =>
    String.fromCharCode(97 + Number.parseInt(digit, 16)),
  );
}

/**
 * The manifest `key` for `extensionId`, from the package's matching public
 * key. Electron derives an unpacked extension's id from it, so the extension
 * keeps its Chrome id (which native messaging hosts allow by name).
 */
export function manifestKeyFor(crx: CrxPackage, extensionId: string): string | undefined {
  const proof = crx.proofs.find(({ key }) => extensionIdFromPublicKey(key) === extensionId);
  if (!proof) return undefined;
  try {
    const verifier = NodeCrypto.createVerify(crx.signedHeader ? "sha256" : "sha1");
    if (crx.signedHeader) {
      const id = Array.from(lengthDelimitedFields(crx.signedHeader)).find(
        ({ field }) => field === 1,
      );
      const expectedId = NodeCrypto.createHash("sha256").update(proof.key).digest().subarray(0, 16);
      if (!id || !Buffer.from(id.value).equals(expectedId)) return undefined;
      const headerSize = Buffer.alloc(4);
      headerSize.writeUInt32LE(crx.signedHeader.length);
      verifier.update("CRX3 SignedData\0");
      verifier.update(headerSize);
      verifier.update(crx.signedHeader);
    }
    verifier.update(crx.archive);
    const publicKey = NodeCrypto.createPublicKey({
      key: Buffer.from(proof.key),
      format: "der",
      type: "spki",
    });
    return verifier.verify(publicKey, proof.signature)
      ? Buffer.from(proof.key).toString("base64")
      : undefined;
  } catch {
    return undefined;
  }
}
