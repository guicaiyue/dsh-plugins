// Fixture: module entry that pulls a permanent contribution closure.
import { Dock } from './Dock.tsx'
import { AlphaPage } from './AlphaPage.tsx'
import { kit } from './kit/index.ts'
import { installStyles } from './styles.ts'
import type { AlphaThing } from './types.ts'

export function install(): void {
  void Dock
  void AlphaPage
  void kit
  installStyles()
  const thing: AlphaThing = { ok: true }
  void thing
}
