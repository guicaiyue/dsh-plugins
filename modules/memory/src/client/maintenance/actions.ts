/**
 * 维护页的写操作入口（逐字搬自旧包 `client.js` 的 `applyDecision` 与 `askCreateTag` /
 * `askDeleteTag` / `askPlace` / `askCut` / `askSet` / `askUpdate` / `askDelete` 包装段）。
 *
 * 为什么拆出来：`model.ts` 只留 effect / 请求 / 确认执行，写操作的「读当前表单 → 调
 * `writes.ts` 的纯校验 → 交给 `failWrite`/`askWrite`」放这里，文件都控制在 400 行以内。
 * 校验口径与旧包逐字一致（纯函数在 `writes.ts`）。
 */
import type { Translate } from '../kit/types.ts'
import type { MaintenanceState } from './state.ts'
import type { WriteSection } from './constants.ts'
import {
  decideCreateTag,
  decideCut,
  decideDelete,
  decideDeleteTag,
  decidePlace,
  decideSet,
  decideUpdate,
} from './writes.ts'
import type { WriteDecision } from './writes.ts'

/** `createAskActions` 的参数。 */
export interface AskActionsArgs {
  readonly t: Translate
  readonly tokensOf: (value: unknown) => string[]
  readonly state: MaintenanceState
  readonly failWrite: (section: WriteSection, message: string) => void
  readonly askWrite: (
    section: WriteSection,
    command: string,
    args: string[],
    danger: boolean,
  ) => void
}

/** 建写操作入口（缓存一条失败 / 待确认决策到页面状态）。 */
export function createAskActions(args: AskActionsArgs) {
  const { t, tokensOf, failWrite, askWrite } = args
  const {
    newTag,
    deleteTagName,
    placeSuggested,
    placeOwner,
    placeRank,
    cutSuggested,
    cutOwner,
    cutBoth,
    setTarget,
    setProp,
    setValue,
    setLifespan,
    setActivationRule,
    setMatchPattern,
    setTool,
    setAdapter,
    setArgsPattern,
    setJev,
    setJevThreshold,
    updateTarget,
    updateMode,
    updateAppend,
    updateOld,
    updateNew,
    deleteTarget,
    deleteKind,
    deleteValue,
  } = args.state
  const applyDecision = (decision: WriteDecision): void => {
    if (decision.kind === 'fail') {
      failWrite(decision.section, decision.message)
      return
    }
    askWrite(decision.section, decision.command, decision.args, decision.danger)
  }

  const askCreateTag = (): void =>
    applyDecision(decideCreateTag(newTag.trim(), t('maintMissingArgs')))
  const askDeleteTag = (): void =>
    applyDecision(decideDeleteTag(deleteTagName.trim(), t('maintMissingArgs')))
  const askPlace = (): void =>
    applyDecision(
      decidePlace(
        placeSuggested,
        placeOwner,
        placeRank,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askCut = (): void =>
    applyDecision(
      decideCut(cutSuggested, cutOwner, cutBoth, tokensOf, t('maintMissingArgs')),
    )
  const askSet = (): void =>
    applyDecision(
      decideSet(
        {
          target: setTarget,
          prop: setProp,
          value: setValue,
          lifespan: setLifespan,
          activationRule: setActivationRule,
          matchPattern: setMatchPattern,
          tool: setTool,
          adapter: setAdapter,
          argsPattern: setArgsPattern,
          jev: setJev,
          jevThreshold: setJevThreshold,
        },
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askUpdate = (): void =>
    applyDecision(
      decideUpdate(
        updateTarget,
        updateMode,
        updateAppend,
        updateOld,
        updateNew,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )
  const askDelete = (): void =>
    applyDecision(
      decideDelete(
        deleteTarget,
        deleteKind,
        deleteValue,
        t('maintMissingArgs'),
        t('maintInvalidArgs'),
      ),
    )

  return { askCreateTag, askDeleteTag, askPlace, askCut, askSet, askUpdate, askDelete }
}
