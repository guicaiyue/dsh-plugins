/**
 * `@dsh-harness/ui/gallery` —— 按需的陈列数据（只给设计系统页的按需块用）。
 *
 * 与 `./theme` 完全分开：页面块只 import 这里，入口只 import `./theme`，
 * 于是 `GALLERY_HTML`（最大的一块）不进首屏，也不产生入口与页面之间的共享块。
 */
export { GALLERY_HTML, PAGE_CSS } from './generated/design-data.ts'
