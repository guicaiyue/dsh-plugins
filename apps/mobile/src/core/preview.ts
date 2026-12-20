/**
 * 预览相关的纯函数：安全序列化与二进制探测。
 * 不依赖 React Native，可在 Node/jest 中直接测试。
 */

/** JSON 序列化；JSON.stringify 拿不到文本或抛错时回退到 String(value)。 */
export function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

/** 含 NUL、控制字符或解码替换符的当作二进制；合法的多字节文本不会命中。 */
export function looksBinary(bytes: Uint8Array, text: string): boolean {
  if (text.includes('\uFFFD')) {
    return true;
  }
  let control = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    if (byte === 0) {
      return true;
    }
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20) || byte === 0x7f) {
      control += 1;
    }
  }
  return bytes.length > 0 && control / bytes.length > 0.1;
}
