/**
 * 生成管理员密钥对。
 *
 * 跑法：
 *   node scripts/admin-keygen.mjs [私钥文件路径]
 *
 * 它做四件事：
 * 1. 生成一对 Ed25519 密钥；
 * 2. **私钥**写入 .pem 文件（权限 600）——服务器上不存私钥；
 * 3. **公钥**登记进 `data/admin-keys.json`；
 * 4. 生成一串**恢复码**，只打印一次（服务端只留它的哈希）。
 *
 * ## 为什么恢复码不落在服务器上
 *
 * 恢复码是一把「能铸新管理员密钥」的万能钥匙。把它存在同一台服务器上，
 * 就等于把万能钥匙和锁放在一起——磁盘一泄露，管理权限就没了。
 * 所以它只打印这一次，请你自己抄进密码管理器或抄在纸上。
 *
 * ## 换设备
 *
 * 每台设备生成一对，服务器上就有几把公钥。哪台设备不用了，
 * 在设置页把那把公钥吊销掉即可，其余设备不受影响。
 */

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addKey,
  generateKeyPair,
  generateRecoveryCode,
  setRecoveryHash,
} from '../server/admin-keys.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');

const DATA_DIR = resolve(process.env.NAVHUB_DATA_DIR ?? join(PROJECT_ROOT, 'data'));
const KEYS_FILE = join(DATA_DIR, 'admin-keys.json');

const stamp = new Date().toISOString().slice(0, 10);
const privateKeyPath = resolve(process.argv[2] ?? join(PROJECT_ROOT, `navhub-admin-key-${stamp}.pem`));

const { publicKeyPem, privateKeyPem } = generateKeyPair();
const { code: recoveryCode, hash: recoveryHash } = await generateRecoveryCode();

// 私钥：写文件，权限收紧到仅本机可读。
mkdirSync(dirname(privateKeyPath), { recursive: true });
writeFileSync(privateKeyPath, privateKeyPem, { mode: 0o600 });
try {
  chmodSync(privateKeyPath, 0o600);
} catch {
  // Windows 上 chmod 语义与 POSIX 不同：失败不致命，提醒用户自己确认权限。
}

// 公钥 + 恢复码哈希：进服务器。
mkdirSync(DATA_DIR, { recursive: true });
addKey(KEYS_FILE, publicKeyPem, '命令行生成');
setRecoveryHash(KEYS_FILE, recoveryHash);

console.log('[NavHub] 管理员密钥已生成。\n');
console.log('私钥文件：');
console.log(`  ${privateKeyPath}`);
console.log('  这一行只出现一次。私钥不会存在服务器上，也不会再被打印。\n');
console.log('恢复码：');
console.log(`  ${recoveryCode}`);
console.log('  这一行只出现一次，服务器上只留它的哈希。请立刻抄走——');
console.log('  私钥丢了之后，只有它能让你换一把新密钥。\n');
console.log('接下来：');
console.log('  1. 把 .pem 文件复制到你常用的浏览器所在的机器（别放在这台服务器上）；');
console.log('  2. 打开网页 → 顶栏钥匙图标 → 用私钥登录 → 导入这个 .pem；');
console.log('  3. 确认能登录之后，删掉 data/.auth —— 口令登录就此关闭。');
