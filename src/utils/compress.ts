/**
 * 压缩 / 解压工具：基于浏览器原生 CompressionStream，零第三方依赖。
 *
 * 为什么需要压缩：快照要存多份，不压缩的话 5000 条库单份就要 42% 配额，
 * 一份都存不下。gzip 对书签数据收益很大——字段骨架（`description:""`、
 * `tags:[]`、`visits:0`）完全相同，压缩比能到 0.13~0.3。
 *
 * 为什么不用第三方库：pako / fflate 都要额外引入体积，而这个 API 在
 * Chrome 80+ / Firefox 113+ / Safari 16.4+ 都可用（Baseline Widely Available）。
 *
 * 兼容性降级：不支持时 isCompressionSupported() 返回 false，调用方应
 * 明确放弃快照功能并告知用户，而不是静默存一份未压缩的快照撑爆配额。
 */

/** 压缩后文本的标记头：解压时据此判断是否为压缩内容。 */
const COMPRESSED_MARKER = 'gz:';

/** 校验和分隔符：格式为 `gz:<checksum>.<base64>`。 */
const CHECKSUM_SEPARATOR = '.';

/** base64 分块大小：String.fromCharCode 用展开运算符传参，参数过多会栈溢出。 */
const BASE64_CHUNK = 0x2000;

/** 浏览器是否支持原生压缩流。 */
export function isCompressionSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.CompressionStream === 'function' &&
    typeof window.DecompressionStream === 'function'
  );
}

/**
 * 计算文本的校验和（FNV-1a 32 位）。
 *
 * 为什么需要它：gzip 自带 CRC32，但它校验的是**解压后的数据**。
 * 如果篡改恰好落在 base64 的尾部填充区，atob 会宽容地丢弃多余字符，
 * gzip 仍然能解出「看起来正常」的内容——损坏的快照会静默变成错误数据，
 * 而用户回滚后以为数据恢复了。
 *
 * 这里对**压缩后的 base64 文本**算校验和，任何改动都会被发现。
 * 不用 crypto.subtle（异步、且 Safari 有版本门槛），FNV-1a 足够检测意外损坏；
 * 它不是安全哈希，也不需要是——防的是存储损坏，不是恶意篡改。
 */
function checksum(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Uint8Array → base64，必须分块：一次性展开大数组会超出调用栈上限。 */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    const slice = bytes.subarray(i, i + BASE64_CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** base64 → Uint8Array。 */
function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** 收集 ReadableStream 的全部字节。 */
async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    total += value.length;
  }
  const merged = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * 压缩字符串，返回带标记头与校验和的文本。
 *
 * 格式：`gz:<checksum>.<base64>`。标记头的作用是让解压方区分「压缩过的内容」
 * 与「原始 JSON」，这样即使未来换压缩算法，也能靠标记头识别旧格式；
 * 校验和的作用是让任何存储损坏都被发现，而不是静默解出错误数据。
 */
export async function compress(text: string): Promise<string> {
  if (!isCompressionSupported()) {
    throw new Error('当前浏览器不支持原生压缩，无法保存快照。');
  }
  const source = new TextEncoder().encode(text);
  const stream = new Blob([source])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  const base64 = toBase64(await collect(stream));
  return `${COMPRESSED_MARKER}${checksum(base64)}${CHECKSUM_SEPARATOR}${base64}`;
}

/** 判断字符串是否为 compress() 的产物。 */
export function isCompressed(text: string): boolean {
  return text.startsWith(COMPRESSED_MARKER);
}

/**
 * 解压 compress() 的产物；输入不是压缩内容、或内容已损坏时抛错，由调用方处理。
 *
 * 校验和不匹配时必须抛错：宁可让用户看到「这份备份点已损坏」，
 * 也不能把一份被改坏的数据当成正常快照回滚——那比没有快照更危险。
 */
export async function decompress(text: string): Promise<string> {
  if (!isCompressionSupported()) {
    throw new Error('当前浏览器不支持原生解压，无法读取快照。');
  }
  if (!isCompressed(text)) {
    throw new Error('快照内容格式不正确（缺少压缩标记）。');
  }
  const body = text.slice(COMPRESSED_MARKER.length);
  const separator = body.indexOf(CHECKSUM_SEPARATOR);
  if (separator === -1) {
    throw new Error('快照内容格式不正确（缺少校验和）。');
  }
  const expected = body.slice(0, separator);
  const base64 = body.slice(separator + 1);
  if (checksum(base64) !== expected) {
    throw new Error('快照内容已损坏（校验和不匹配），无法读取。');
  }
  const bytes = fromBase64(base64);
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new TextDecoder().decode(await collect(stream));
}
