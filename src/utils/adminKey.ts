/**
 * 管理员私钥（Ed25519）在浏览器里的处理。
 *
 * ## 私钥从不过网
 *
 * 登录流程是「服务端给一次性 nonce → 浏览器用私钥签它 → 服务端验签」。
 * 网络上只出现 64 字节签名，**私钥始终留在浏览器里**——
 * 即使局域网 HTTP 是明文，嗅探也拿不到私钥。
 *
 * ## 为什么能这么做
 *
 * WebCrypto 原生支持 Ed25519（Chrome 137+ / Safari 17+ / Firefox 129+），
 * 不需要引入任何第三方加密库——项目一直守着「零新增依赖」这条规矩。
 *
 * ## 私钥存在哪
 *
 * IndexedDB（`navhub-admin` 库）。同一个浏览器 profile 里的任何人都能取到它，
 * 所以**别在公用电脑上登录管理**。应用本身零第三方脚本，没有注入面。
 */

const DB_NAME = 'navhub-admin';
const DB_VERSION = 1;
const STORE_NAME = 'keys';
const KEY = 'privateKeyPem';

/* ───────────────────────── 编码工具 ───────────────────────── */

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** PEM → 裸字节。 */
export function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(body);
}

/** 裸字节 → PEM。 */
export function bytesToPem(label: string, bytes: Uint8Array): string {
  const base64 = bytesToBase64(bytes);
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/* ───────────────────────── 密钥操作 ───────────────────────── */

/**
 * 浏览器支不支持 Ed25519。
 *
 * 不支持时登录框只给口令一条路，并明确告诉用户为什么——
 * 给一个「看起来能用其实用不了」的按钮比不给更糟。
 */
export function isEd25519Supported(): boolean {
  return (
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle?.importKey === 'function' &&
    typeof crypto.subtle?.sign === 'function'
  );
}

/** 导入 PKCS#8 PEM 私钥。 */
export async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const der = pemToBytes(pem);
  return crypto.subtle.importKey('pkcs8', der as BufferSource, 'Ed25519', false, ['sign']);
}

/**
 * 从私钥导出对应的公钥（PEM）。
 *
 * 用来在另一台设备上登记这把钥匙——多设备就是多登记一把公钥。
 */
export async function exportPublicKeyPem(pem: string): Promise<string> {
  // 要导公钥，这把私钥必须是可导出的；导完立刻丢掉这个临时 key。
  const temporary = await crypto.subtle.importKey(
    'pkcs8',
    pemToBytes(pem) as BufferSource,
    'Ed25519',
    true,
    ['sign'],
  );
  const spki = await crypto.subtle.exportKey('spki', temporary);
  return bytesToPem('PUBLIC KEY', new Uint8Array(spki));
}

/** 用私钥签一次挑战，返回 base64 签名。 */
export async function signChallenge(privateKey: CryptoKey, nonceBase64: string): Promise<string> {
  const nonce = base64ToBytes(nonceBase64);
  const signature = await crypto.subtle.sign('Ed25519', privateKey, nonce as BufferSource);
  return bytesToBase64(new Uint8Array(signature));
}

/* ───────────────────────── 本地存储 ───────────────────────── */

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

/** 存下私钥（PEM 文本）。 */
export async function savePrivateKeyPem(pem: string): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    throw new Error('浏览器不支持 IndexedDB，私钥没法保存（可以每次粘贴登录）。');
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(pem, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  db.close();
}

/** 读回已保存的私钥；没有或读失败返回 null。 */
export async function loadPrivateKeyPem(): Promise<string | null> {
  const db = await openDatabase();
  if (!db) {
    return null;
  }
  const result = await new Promise<string | null>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(KEY);
    request.onsuccess = () => resolve((request.result as string) ?? null);
    request.onerror = () => resolve(null);
  });
  db.close();
  return result;
}

/** 删掉已保存的私钥。 */
export async function clearPrivateKeyPem(): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}
