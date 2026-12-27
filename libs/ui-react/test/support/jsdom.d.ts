/**
 * 只给 node --test 的纯 DOM 测试用：仓库没有装 @types/jsdom，这里声明实际用到的最小面。
 */
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string, options?: { pretendToBeVisual?: boolean })
    readonly window: Window & typeof globalThis
  }
}
