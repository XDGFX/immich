import { Injectable } from '@nestjs/common';
import { compareSync, hash } from 'bcrypt';
import jwt from 'jsonwebtoken';
import { createHash, createPublicKey, createVerify, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { FilePatch } from 'src/utils/rotate-file.js';

@Injectable()
export class CryptoRepository {
  randomUUID(): string {
    return randomUUID();
  }

  randomBytes(size: number) {
    return randomBytes(size);
  }

  hashBcrypt(data: string | Buffer, saltOrRounds: string | number) {
    return hash(data, saltOrRounds);
  }

  compareBcrypt(data: string | Buffer, encrypted: string) {
    return compareSync(data, encrypted);
  }

  hashSha256(value: string) {
    return createHash('sha256').update(value).digest();
  }

  verifySha256(value: string, encryptedValue: string, publicKey: string) {
    const publicKeyBuffer = Buffer.from(publicKey, 'base64');
    const cryptoPublicKey = createPublicKey({
      key: publicKeyBuffer,
      type: 'spki',
      format: 'pem',
    });

    const verifier = createVerify('SHA256');
    verifier.update(value);
    verifier.end();
    const encryptedValueBuffer = Buffer.from(encryptedValue, 'base64');
    return verifier.verify(cryptoPublicKey, encryptedValueBuffer);
  }

  hashSha1(value: string | Buffer): Buffer {
    return createHash('sha1').update(value).digest();
  }

  hashFile(filepath: string | Buffer): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const hash = createHash('sha1');
      const stream = createReadStream(filepath);
      stream.on('error', (error) => reject(error));
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest()));
    });
  }

  /** The SHA-1 of the file as it is, and as it would be with the patches applied. */
  async hashPatchedFile(filepath: string, patches: FilePatch[]): Promise<{ before: Buffer; after: Buffer }> {
    const before = createHash('sha1');
    const after = createHash('sha1');
    const pending = patches.toSorted((a, b) => a.position - b.position);
    let position = 0;
    let skipUntil = 0;
    for await (const chunk of createReadStream(filepath, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer>) {
      before.update(chunk);
      const end = position + chunk.length;
      let at = Math.max(position, skipUntil);
      while (pending.length > 0 && pending[0].position < end) {
        const patch = pending.shift()!;
        after.update(chunk.subarray(at - position, patch.position - position));
        after.update(patch.bytes);
        skipUntil = patch.position + patch.length;
        at = skipUntil;
      }
      if (at < end) {
        after.update(chunk.subarray(at - position));
      }
      position = end;
    }
    for (const { bytes } of pending) {
      after.update(bytes);
    }
    return { before: before.digest(), after: after.digest() };
  }

  randomBytesAsText(bytes: number) {
    return randomBytes(bytes).toString('base64').replaceAll(/\W/g, '');
  }

  signJwt(payload: string | object | Buffer, secret: string, options?: jwt.SignOptions): string {
    // eslint-disable-next-line import-x/no-named-as-default-member
    return jwt.sign(payload, secret, { algorithm: 'HS256', ...options });
  }

  verifyJwt<T = any>(token: string, secret: string): T {
    // eslint-disable-next-line import-x/no-named-as-default-member
    return jwt.verify(token, secret, { algorithms: ['HS256'] }) as T;
  }
}
