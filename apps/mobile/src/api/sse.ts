/**
 * 基于 XMLHttpRequest 的 SSE 读取器。
 *
 * 为什么不用 fetch：安卓 RN 的 XHR 对分块响应有 2048 字节的缓冲阈值，宿主专门用 SSE 注释
 * 补齐来绕过它；原生 XHR 的 onprogress 才能稳定拿到“已经到达的字节”。
 */

export interface SseCallbacks {
  onOpen?: () => void;
  /** 每条 SSE 记录聚合后的 data 字段（可能是多行 JSON 拼成的一条）。 */
  onData: (data: string) => void;
  /** 连接结束（服务端关闭或网络错误）时回调一次。 */
  onClose?: (reason: 'error' | 'end' | 'abort') => void;
}

export interface SseSubscription {
  close: () => void;
}

export function openSse(
  url: string,
  headers: Record<string, string>,
  callbacks: SseCallbacks,
): SseSubscription {
  const xhr = new XMLHttpRequest();
  let offset = 0;
  let buffer = '';
  let closed = false;
  let finished = false;

  const finish = (reason: 'error' | 'end' | 'abort') => {
    if (finished) {
      return;
    }
    finished = true;
    callbacks.onClose?.(reason);
  };

  const parseAvailable = () => {
    const text = xhr.responseText ?? '';
    if (text.length <= offset) {
      return;
    }
    buffer += text.slice(offset);
    offset = text.length;
    // SSE 行分隔符是 \n，允许 \r\n；孤立 \r 先留着，等下一块拼成 \r\n。
    buffer = buffer.replace(/\r\n/g, '\n');
    for (;;) {
      const cut = buffer.indexOf('\n\n');
      if (cut < 0) {
        break;
      }
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) {
          continue;
        }
        if (line.startsWith('data:')) {
          let value = line.slice(5);
          if (value.startsWith(' ')) {
            value = value.slice(1);
          }
          dataLines.push(value);
        }
      }
      if (dataLines.length > 0) {
        try {
          callbacks.onData(dataLines.join('\n'));
        } catch (error) {
          // 单帧解不开不应该把整条流打断（可能是乱序/中间层插帧）；把错误抛给调用方
          // 处理会杀掉连接，这里交给 onError 语义由上层决定。当前实现保持连接。
          console.warn('[sse] frame handler failed', error);
        }
      }
    }
  };

  xhr.open('GET', url, true);
  xhr.setRequestHeader('Accept', 'text/event-stream');
  xhr.setRequestHeader('Cache-Control', 'no-cache');
  for (const [key, value] of Object.entries(headers)) {
    xhr.setRequestHeader(key, value);
  }
  xhr.onreadystatechange = () => {
    if (closed) {
      return;
    }
    if (xhr.readyState === 3) {
      parseAvailable();
      if (xhr.status >= 200 && xhr.status < 300) {
        callbacks.onOpen?.();
      }
    } else if (xhr.readyState === 4) {
      parseAvailable();
      if (xhr.status >= 200 && xhr.status < 300) {
        finish('end');
      } else {
        finish('error');
      }
    }
  };
  xhr.onprogress = () => {
    if (!closed) {
      parseAvailable();
    }
  };
  xhr.onerror = () => finish('error');
  xhr.ontimeout = () => finish('error');
  xhr.onabort = () => finish('abort');
  xhr.send();

  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      finish('abort');
    },
  };
}
