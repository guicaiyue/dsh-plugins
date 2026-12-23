// 浏览器层引 node 内置及其子路径：fs/promises、path/posix 都必须被 client-no-node-builtin 报出。
import fsp from 'node:fs/promises'
import posix from 'node:path/posix'

export const probe = [fsp, posix]
