export type Sm4Mode = 'CBC' | 'ECB' | 'CFB' | 'OFB' | 'CTR';
export type Sm4Padding = 'PKCS7' | 'None' | 'Zeros' | 'ANSIX923' | 'ISO10126';
export type Sm4Encoding = 'utf8' | 'hex';
export type Sm4KeyFormat = 'text' | 'hex';
export type Sm4OutputFormat = 'base64' | 'hex';

export interface Sm4CryptOptions {
  text: string;
  key: string;
  keyFormat: Sm4KeyFormat;
  iv: string;
  ivFormat: Sm4KeyFormat;
  mode: Sm4Mode;
  padding: Sm4Padding;
  textEncoding: Sm4Encoding;
  outputFormat: Sm4OutputFormat;
}

export interface Sm4CryptResult {
  data: string;
  plainBytes: number;
  dataBytes: number;
  mode: string;
  padding: string;
  noPadding: boolean;
}

declare const SM4: {
  MODES: Sm4Mode[];
  PADDINGS: Sm4Padding[];
  STREAM_MODES: Record<string, number>;
  encrypt(options: Sm4CryptOptions): Sm4CryptResult;
  decrypt(options: Sm4CryptOptions): Sm4CryptResult;
  bytesToHex(bytes: Uint8Array): string;
  hexToBytes(text: string): Uint8Array;
  bytesToBase64(bytes: Uint8Array): string;
  base64ToBytes(text: string): Uint8Array;
  utf8ToBytes(text: string): Uint8Array;
  bytesToUtf8(bytes: Uint8Array): string;
};

export default SM4;
