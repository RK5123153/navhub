import {
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  scrypt,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

/**
 * 管理员密钥（Ed25519）。
 *
 * ## 为什么从口令换成私钥
 *
 * 现在的口令方案有个实实在在的问题：`data/.auth` 里存的是**明文口令**
 * 加一份 scrypt 派生值——磁盘被读到就等于管理员权限泄露。
 * 而局域网里口令是明文传输的，嗅探一次也拿到了。
 *
 * 换成非对称密钥后：
 * - 服务器上**只有公钥**。磁盘泄露、流量被嗅探都拿不到管理员权限；
 * - 登录走「一次性挑战 + 签名」，签名不可重放；
 * - 验签不可爆破，现有的「同一 IP 每分钟 5 次」限速对密钥登录不适用。
 *
 * ## 协议
 *
 * 1. `POST /api/auth/challenge` → `{ challengeId, nonce }`，nonce 是 32 随机字节；
 * 2. 浏览器用私钥签 nonce（WebCrypto），得到 64 字节签名；
 * 3. `POST /api/auth/verify` → `{ challengeId, keyId, signature }`，服务端验签后建会话。
 *
 * nonce 一次性且两分钟过期，所以签名即使被截获也只能用一次。
 *
 * ## 私钥在哪
 *
 * **不在服务器上。** 服务端只存公钥（`data/admin-keys.json`）。
 * 私钥由用户保管（导出成 .pem 文件），浏览器按需导入。
 */

/** 挑战有效期：两分钟。够签名了，又不至于让堆积的挑战活太久。 */
const CHALLENGE_TTL_MS = 2 * 60 * 1000;

/** nonce 字节数。 */
const CHALLENGE_BYTES = 32;

/**
 * 一次性挑战。
 *
 * 放内存而不是落库：挑战本来就是「几十秒内用掉一次」的东西，
 * 服务重启后作废没有任何副作用（用户重新点一次登录而已）。
 */
const challenges = new Map();

/* ───────────────────────── 密钥文件 ───────────────────────── */

/** 读密钥库。文件不存在或损坏时返回空库（不抛错，别把服务拖垮）。 */
export function readKeyStore(file) {
  if (!existsSync(file)) {
    return { keys: [], recovery: null };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return {
      keys: Array.isArray(parsed.keys) ? parsed.keys : [],
      recovery: parsed.recovery ?? null,
    };
  } catch {
    // 文件损坏：按空库处理。用户可以用恢复码或重新生成密钥对恢复管理能力。
    return { keys: [], recovery: null };
  }
}

/** 写密钥库。权限收紧到仅本机可读。 */
export function writeKeyStore(file, store) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows 上 chmod 的语义与 POSIX 不同，失败不致命：目录本身是本机的。
  }
}

/** 生成一对 Ed25519 密钥。 */
export function generateKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** 加一把公钥进库里。 */
export function addKey(file, publicKeyPem, label = '') {
  const store = readKeyStore(file);
  const key = {
    id: `k_${randomBytes(6).toString('hex')}`,
    label: typeof label === 'string' ? label.slice(0, 40) : '',
    publicKeyPem: String(publicKeyPem),
    createdAt: Date.now(),
    lastUsedAt: null,
    revokedAt: null,
  };
  store.keys.push(key);
  writeKeyStore(file, store);
  return key;
}

/** 列出公钥（不暴露私钥——本来也没有）。 */
export function listKeys(file) {
  return readKeyStore(file).keys.map((key) => ({
    id: key.id,
    label: key.label,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
    publicKeyPem: key.publicKeyPem,
  }));
}

/** 吊销一把密钥。已吊销的密钥不能再登录。 */
export function revokeKey(file, id) {
  const store = readKeyStore(file);
  const key = store.keys.find((item) => item.id === id);
  if (!key) {
    return false;
  }
  key.revokedAt = Date.now();
  writeKeyStore(file, store);
  return true;
}

/* ───────────────────────── 挑战与验签 ───────────────────────── */

/** 发起一次挑战。 */
export function issueChallenge() {
  const challengeId = randomBytes(16).toString('hex');
  const nonce = randomBytes(CHALLENGE_BYTES);
  challenges.set(challengeId, { nonce, expiresAt: Date.now() + CHALLENGE_TTL_MS });
  // 顺手清掉过期的，免得 Map 无限增长。
  for (const [id, entry] of challenges) {
    if (entry.expiresAt < Date.now()) {
      challenges.delete(id);
    }
  }
  return { challengeId, nonce: nonce.toString('base64') };
}

/**
 * 取出并作废一次挑战。
 *
 * **取出即删**：同一个 challengeId 只能验一次，这是防重放的关键。
 */
function consumeChallenge(challengeId) {
  const entry = challenges.get(challengeId);
  challenges.delete(challengeId);
  if (!entry || entry.expiresAt < Date.now()) {
    return null;
  }
  return entry.nonce;
}

/**
 * 验签。
 *
 * **不要求客户端知道 keyId**：签名本身就指明了是哪把钥匙——
 * 逐把试过去，命中哪把就是哪把。密钥通常只有一两把，这个开销可以忽略，
 * 但它让「另一台设备生成的密钥」不需要额外登记 id 就能登录。
 *
 * @returns {{ ok: true, keyId: string } | { ok: false, reason: string }}
 */
export function verifyChallengeSignature(file, challengeId, signatureBase64) {
  const nonce = consumeChallenge(challengeId);
  if (!nonce) {
    return { ok: false, reason: 'challenge-expired' };
  }

  const store = readKeyStore(file);
  const active = store.keys.filter((item) => !item.revokedAt);
  if (active.length === 0) {
    return { ok: false, reason: 'no-keys' };
  }

  let signature;
  try {
    signature = Buffer.from(String(signatureBase64 ?? ''), 'base64');
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (signature.length !== 64) {
    // Ed25519 签名固定 64 字节；长度不对的直接拒，省得进 expensive 的验签。
    return { ok: false, reason: 'bad-signature' };
  }

  for (const key of active) {
    let publicKey;
    try {
      publicKey = createPublicKey(key.publicKeyPem);
    } catch {
      // 坏公钥：跳过，别让一把坏钥匙挡住其它钥匙。
      continue;
    }
    // Ed25519 的算法参数必须是 null。
    if (!verify(null, nonce, publicKey, signature)) {
      continue;
    }
    key.lastUsedAt = Date.now();
    writeKeyStore(file, store);
    return { ok: true, keyId: key.id };
  }

  return { ok: false, reason: 'no-matching-key' };
}

/* ───────────────────────── 恢复码 ───────────────────────── */

/** 给一段秘密生成哈希（scrypt + 随机盐）。 */
export async function hashSecret(secret) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scryptAsync(String(secret), salt, 64);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

/** 常量时间比对一段秘密与它存下来的哈希。 */
export async function verifySecret(secret, stored) {
  if (typeof stored !== 'string') {
    return false;
  }
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) {
    return false;
  }
  const derived = await scryptAsync(String(secret), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== derived.length) {
    return false;
  }
  return timingSafeEqual(derived, expected);
}

/** 生成恢复码：16 字节随机（128 位），服务端只留它的哈希。 */
export async function generateRecoveryCode() {
  const code = randomBytes(16).toString('hex');
  return { code, hash: await hashSecret(code) };
}

/** 把恢复码的哈希写进密钥库。 */
export function setRecoveryHash(file, hash) {
  const store = readKeyStore(file);
  store.recovery = { hash, createdAt: Date.now() };
  writeKeyStore(file, store);
}

/**
 * 用恢复码换一把新密钥。
 *
 * 恢复码是一把「能铸新钥匙的万能钥匙」，所以它必须足够强（128 位），
 * 且服务端只存它的哈希。
 *
 * 旧的密钥全部吊销：私钥丢了可能是「找不到了」，也可能是「被人拿走了」，
 * 两种情况都不该让旧密钥继续有效。
 *
 * @returns {{ key: object, privateKeyPem: string }}
 */
export async function recoverAdminAccess(file, code) {
  const store = readKeyStore(file);
  if (!store.recovery) {
    throw new Error('还没有设置恢复码。');
  }
  const ok = await verifySecret(code, store.recovery.hash);
  if (!ok) {
    throw new Error('恢复码不对。');
  }

  const { publicKeyPem, privateKeyPem } = generateKeyPair();
  const key = {
    id: `k_${randomBytes(6).toString('hex')}`,
    label: '恢复码生成的密钥',
    publicKeyPem,
    createdAt: Date.now(),
    lastUsedAt: null,
    revokedAt: null,
  };
  store.keys = [key];
  writeKeyStore(file, store);
  return { key, privateKeyPem };
}
