import { basename, dirname, extname } from 'node:path';
import { sha256 } from './hash';

/**
 * 对外发送文本前的最小脱敏工具：识别密钥类内容和“看起来能定位到个人”的文件名。
 * 只输出脱敏后的标签或布尔判定，不保留原始路径。
 */

const SECRET_NAME_TOKENS = [
  'env',
  'credential',
  'credentials',
  'secret',
  'secrets',
  'token',
  'tokens',
  'password',
  'passwd',
  'cookie',
  'cookies',
  'session',
  'authorization',
  'privatekey',
  'private-key',
  'ssh',
  'pem',
  'p12',
  'keychain',
  'keystore',
  '登录',
  '密码',
  '密钥',
  '凭证',
  'idrsa',
  'ided25519',
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?<!\d)(?:1[3-9]\d{9}|\+\d[\d-]{8,}\d)(?!\d)/;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
const SK_RE = /\bsk-[A-Za-z0-9]{8,}\b/;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-+=/]{8,}\b/i;
const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;
const COOKIE_RE = /(?:^|[;\s])(?:Set-Cookie|Cookie)\s*[:=]/i;
const CONN_RE = /(?:postgres(?:ql)?|mysql|mongodb|redis|amqp):\/\/\S+/i;
const PASS_PAIR_RE = /(?:password|passwd|pwd)\s*[:=]\s*\S+/i;

export function normalizeIdentityText(input: string): string {
  return String(input || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[._\-/\s\\]+/g, '');
}

/** 文本里是否含有明显的密钥/凭据内容（这类内容不进入投影，更不发给模型） */
export function detectContentSecrets(text: string): boolean {
  const raw = String(text || '');
  if (!raw) return false;
  return (
    SK_RE.test(raw) ||
    JWT_RE.test(raw) ||
    BEARER_RE.test(raw) ||
    PRIVATE_KEY_RE.test(raw) ||
    COOKIE_RE.test(raw) ||
    CONN_RE.test(raw) ||
    PASS_PAIR_RE.test(raw)
  );
}

export function looksIdentifyingLabel(name: string): boolean {
  const raw = String(name || '');
  if (EMAIL_RE.test(raw) || PHONE_RE.test(raw)) return true;
  const n = normalizeIdentityText(raw);
  return SECRET_NAME_TOKENS.some((t) => n.includes(normalizeIdentityText(t)));
}

/** 把可能含个人信息/密钥语义的文件名收敛成一个不暴露原名的标签 */
export function safeDocumentLabel(name: string, fallbackSeed: string): string {
  const base = basename(String(name || 'file'));
  if (!base || looksIdentifyingLabel(base) || looksIdentifyingLabel(dirname(name))) {
    return `document_${sha256('label', fallbackSeed).slice(0, 12)}`;
  }
  const ext = extname(base).replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
  return ext ? `document_${ext}` : 'document_file';
}

/** 发给模型的序列化负载做最后把关：路径、密钥、内部 id 一律拒绝 */
export function assertModelPayloadSafe(serialized: string): void {
  const text = String(serialized || '');
  if (
    detectContentSecrets(text) ||
    /\/Users\//.test(text) ||
    /\/home\//.test(text) ||
    /sourceExternalId|action_identity|payload_json/.test(text)
  ) {
    throw new Error('DLP_BLOCKED');
  }
}
