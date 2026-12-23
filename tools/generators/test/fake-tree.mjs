// 自测用内存 tree：形状对齐 Nx 的 FsTree（exists / read / write / delete），但一个字节都不落盘。
// 生成器只通过这些方法写文件，所以拿它做自测不会碰真实工作树。
export class FakeTree {
  constructor(seed = {}) {
    this.files = new Map(Object.entries(seed))
    this.deleted = new Set()
    this.log = []
  }

  /** 文件或目录存在（真实 FsTree 的 exists 对目录也返回 true）。 */
  exists(filePath) {
    if (this.files.has(filePath) && !this.deleted.has(filePath)) return true
    for (const key of this.files.keys()) {
      if (!this.deleted.has(key) && key.startsWith(`${filePath}/`)) return true
    }
    return false
  }

  read(filePath, encoding) {
    if (!this.exists(filePath)) return null
    const value = this.files.get(filePath)
    return encoding ? value : Buffer.from(value)
  }

  write(filePath, content) {
    this.files.set(filePath, String(content))
    this.deleted.delete(filePath)
    this.log.push(`write ${filePath}`)
  }

  delete(filePath) {
    for (const key of this.files.keys()) {
      if (key === filePath || key.startsWith(`${filePath}/`)) this.deleted.add(key)
    }
    this.log.push(`delete ${filePath}`)
  }

  /** 还活着的文件（已 delete 的不算）。 */
  list() {
    return [...this.files.keys()].filter((key) => !this.deleted.has(key)).sort()
  }

  readText(filePath) {
    return this.exists(filePath) ? this.files.get(filePath) : null
  }
}
