/** Join class names, dropping falsy parts — the library's only class utility (no clsx dep). */
export function cx(...parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ')
}
