import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { onlyDigits } from '@alta/shared';

export class CpfVault {
  private readonly key: Buffer;

  constructor(
    private readonly hashSecret: string,
    encryptionKeyHex: string,
  ) {
    this.key = Buffer.from(encryptionKeyHex, 'hex');
  }

  /** HMAC determinístico: permite localizar o CPF sem armazená-lo em claro. */
  hash(cpf: string): string {
    return createHmac('sha256', this.hashSecret).update(onlyDigits(cpf)).digest('hex');
  }

  encrypt(cpf: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(onlyDigits(cpf), 'utf8'), cipher.final()]);
    return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
  }

  decrypt(payload: string): string {
    const [iv, tag, data] = payload.split('.');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv!, 'base64'));
    decipher.setAuthTag(Buffer.from(tag!, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data!, 'base64')), decipher.final()]).toString('utf8');
  }
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
