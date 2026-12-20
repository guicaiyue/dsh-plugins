// dsh-credentials-vaultwarden — Client half.
//
// Registers:
//   - the Credential vault page into `dsh-cockpit`'s `cockpit.page`
//     keyed child slot (native React, no iframe); the cockpit owns the
//     only sidebar/main page entry;
//   - connection settings (status, server/account, last sync, counts, legacy,
//     refresh, read-only switch) live in a dialog inside the page, not in DSH
//     Settings. Credential CRUD lives on this page only.
//
// The page talks to the owner-fenced Host routes under
// /api/credentials-vaultwarden. Lists never carry values; a value reaches the
// page only through the explicit POST reveal route (or is sent on create /
// update), lives in component state only, and is cleared when the dialog
// closes, the tab changes, the list refreshes, or the component unmounts.
window.__ModuleLoader__.load({
  id: '@xirizhi/dsh-credentials-vaultwarden',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'credentialsVaultwarden'
    const PANEL_ID = 'credentials-vaultwarden'
    const POLL_MS = 10000

    const API = {
      state: '/api/credentials-vaultwarden/state',
      credentials: '/api/credentials-vaultwarden/credentials',
      reveal: '/api/credentials-vaultwarden/credentials/reveal',
      create: '/api/credentials-vaultwarden/credentials/create',
      update: '/api/credentials-vaultwarden/credentials/update',
      delete: '/api/credentials-vaultwarden/credentials/delete',
      records: '/api/credentials-vaultwarden/private-records',
      record: '/api/credentials-vaultwarden/private-records/get',
    }

    const KEY_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/
    const MAX_KEY = 128
    const MAX_VALUE_BYTES = 64 * 1024
    const MAX_DESCRIPTION = 500

    const zh = {
      nav: "凭证库",
      pageTitle: "凭证库",
      pageIntro: "管理可共享给 agent CLI 的凭证，以及 DSH 插件私有状态。",
      tabsLabel: "凭证库视图",
      tabCredentials: "凭证",
      tabPrivate: "插件私有状态",
      connectionSettings: "连接设置",
      status: "状态",
      stateUnconfigured: "未配置",
      stateConnecting: "连接中",
      stateReady: "已连接",
      stateDegraded: "降级（仅缓存）",
      stateError: "错误",
      stateUnknown: "未知状态",
      server: "服务器",
      account: "账号",
      lastSync: "上次同步",
      never: "从未",
      refs: "引用（refs）",
      records: "记录（records）",
      legacy: "旧 .credentials.yaml",
      legacyAvailable: "可用（只读回退）",
      legacyUnavailable: "不可用",
      legacyImported: "已导入",
      legacyNotImported: "未导入",
      readOnly: "只读",
      readOnlyHint: "开启只读后，来自 DSH 的所有写入都会被拒绝。如果旧凭证文件尚未迁移，它仍可只读回退；关闭只读后才会执行迁移。",
      refresh: "刷新 / 重连",
      refreshing: "刷新中…",
      retry: "重试",
      loading: "加载中…",
      error: "最近错误",
      unknown: "未知",
      unconfiguredHint: "请先在 profile 中配置 serverUrl、account、password。",
      degradedHint: "Vaultwarden 暂不可用，列表可能来自缓存；写操作已禁用。",
      readOnlyBanner: "只读模式：仅可查看，无法新增、修改或删除。",
      refreshList: "刷新",
      refreshingList: "刷新中…",
      refreshLabel: "刷新凭证库",
      writeDisabledReadOnly: "只读模式已开启，无法写入",
      writeDisabledUnavailable: "Vaultwarden 未就绪，无法写入",
      addCredential: "新增凭证",
      addLabel: "新增凭证",
      searchLabel: "搜索凭证",
      searchPlaceholder: "按 key 或描述搜索",
      clearSearch: "清空搜索",
      filterCount: "显示 {shown} / {total} 条",
      loadingCredentials: "正在读取凭证…",
      emptyTitle: "还没有凭证",
      emptyHint: "新增一个凭证，保存后即可在 DSH 和其他 agent CLI 中使用。",
      noMatchTitle: "没有匹配的凭证",
      noMatchHint: "换个关键词，或清空搜索。",
      colKey: "Key",
      colDescription: "描述",
      colValue: "值",
      colUpdated: "更新时间",
      colActions: "操作",
      show: "显示",
      hide: "隐藏",
      copyKey: "复制 key",
      copyValue: "复制值",
      view: "查看",
      edit: "编辑",
      delete: "删除",
      cancel: "取消",
      close: "关闭",
      save: "保存",
      saving: "保存中…",
      creating: "创建中…",
      deleting: "删除中…",
      createTitle: "新增凭证",
      editTitle: "编辑凭证",
      viewTitle: "查看凭证",
      deleteTitle: "删除凭证",
      fieldKey: "Key",
      fieldValue: "值",
      fieldDescription: "描述（可选）",
      keyHint: "创建后不可修改；允许字母、数字、点、下划线和连字符，以字母或下划线开头，最长 128 个字符。",
      valueHint: "必填，可多行，最长 64 KiB。",
      valueKeepHint: "留空表示保持当前值不变。",
      descriptionHint: "单行，最长 500 个字符。",
      valueMasked: "••••••••",
      revealHint: "值默认隐藏；显示或复制时才会向 Host 请求明文，并只保存在页面内存中。",
      deleteConfirm: "确定删除凭证「{key}」吗？",
      deleteSoftNote: "这是软删除，可在 Vaultwarden 回收站恢复；不会修改旧 .credentials.yaml。",
      copiedKey: "已复制 key",
      copiedValue: "已复制值",
      copyFailed: "复制失败，请检查浏览器剪贴板权限。",
      saved: "已保存",
      created: "已创建",
      deleted: "已删除",
      noDescription: "—",
      privateIntro: "这些记录由 DSH 插件自动维护；本版本只读查看。",
      privateEmptyTitle: "没有私有状态记录",
      privateEmptyHint: "DSH 插件写入私有状态后会出现在这里。",
      colKind: "类型",
      recordTitle: "私有状态详情",
      recordReadonly: "只读：本版本不提供修改或删除。",
      summaryTitle: "摘要",
      summaryHasKey: "包含 key",
      summaryHasEnv: "包含环境变量",
      summaryEnvNames: "环境变量名",
      summaryNone: "无",
      yes: "是",
      no: "否",
      detailLoading: "正在读取详情…",
      detailLoadFailed: "无法读取详情：{message}",
      recordsLoadFailed: "无法读取私有状态：{message}",
      credentialsLoadFailed: "无法读取凭证：{message}",
      errorWithCode: "{message}（{code}）",
      errInvalidRequest: "请求无效",
      errCredentialExists: "该 key 已存在",
      errCredentialNotFound: "找不到该凭证",
      errInvalidKey: "key 不合法",
      errInvalidValue: "值不合法",
      errInvalidDescription: "描述不合法",
      errReadOnly: "当前为只读模式",
      errVaultwardenUnavailable: "Vaultwarden 不可用",
      errVaultwardenConflict: "该凭证已在其他地方被修改，请刷新后重试",
      errVaultwardenAuthFailed: "Vaultwarden 登录失败",
      errPrivateRecordReadonly: "私有状态在本版本只读",
      errUnauthorized: "没有访问权限，请重新登录",
      errHttp: "请求失败（{code}）",
      errUnknown: "操作失败（{code}）",
      clientKeyError: "key 只能包含字母、数字、点、下划线和连字符，以字母或下划线开头，最长 128 个字符。",
      clientValueError: "值不能为空。",
      clientValueTooLarge: "值过大（最多 64 KiB）。",
      clientDescriptionError: "描述必须为单行且不超过 500 个字符。",
      showValueLabel: "显示 {key} 的值",
      hideValueLabel: "隐藏 {key} 的值",
      copyValueLabel: "复制 {key} 的值",
      copyKeyLabel: "复制 key {key}",
      viewLabel: "查看 {key}",
      editLabel: "编辑 {key}",
      deleteLabel: "删除 {key}",
      recordViewLabel: "查看私有状态 {key}",
      viewRecord: "查看",
      discardTitle: "放弃未保存的修改？",
      discardHint: "关闭后，表单里尚未保存的内容（包括 value）会被丢弃。",
      discardConfirm: "放弃修改",
      keepEditing: "继续编辑"
    }

    const en = {
      nav: "Credential vault",
      pageTitle: "Credential vault",
      pageIntro: "Manage credentials you can share with agent CLIs, and DSH plugin private state.",
      tabsLabel: "Credential vault views",
      tabCredentials: "Credentials",
      tabPrivate: "Plugin private state",
      connectionSettings: "Connection settings",
      status: "Status",
      stateUnconfigured: "Not configured",
      stateConnecting: "Connecting",
      stateReady: "Connected",
      stateDegraded: "Degraded (cache only)",
      stateError: "Error",
      stateUnknown: "Unknown state",
      server: "Server",
      account: "Account",
      lastSync: "Last sync",
      never: "Never",
      refs: "References",
      records: "Records",
      legacy: "Legacy .credentials.yaml",
      legacyAvailable: "Available (read-only fallback)",
      legacyUnavailable: "Not available",
      legacyImported: "Imported",
      legacyNotImported: "Not imported",
      readOnly: "Read-only",
      readOnlyHint: "When read-only is on, all writes from DSH are refused. If the legacy file has not been migrated, it stays available read-only; turn read-only off to let migration run.",
      refresh: "Refresh / reconnect",
      refreshing: "Refreshing…",
      retry: "Retry",
      loading: "Loading…",
      error: "Last error",
      unknown: "Unknown",
      unconfiguredHint: "Configure serverUrl, account and password in the profile first.",
      degradedHint: "Vaultwarden is unavailable; lists may come from cache and writes are disabled.",
      readOnlyBanner: "Read-only mode: you can view but not create, edit, or delete.",
      refreshList: "Refresh",
      refreshingList: "Refreshing…",
      refreshLabel: "Refresh credential vault",
      writeDisabledReadOnly: "Read-only mode is on; writes are disabled",
      writeDisabledUnavailable: "Vaultwarden is not ready; writes are disabled",
      addCredential: "Add credential",
      addLabel: "Add credential",
      searchLabel: "Search credentials",
      searchPlaceholder: "Search by key or description",
      clearSearch: "Clear search",
      filterCount: "Showing {shown} of {total}",
      loadingCredentials: "Loading credentials…",
      emptyTitle: "No credentials yet",
      emptyHint: "Add a credential to use it in DSH and other agent CLIs.",
      noMatchTitle: "No matching credentials",
      noMatchHint: "Try another keyword or clear the search.",
      colKey: "Key",
      colDescription: "Description",
      colValue: "Value",
      colUpdated: "Updated",
      colActions: "Actions",
      show: "Show",
      hide: "Hide",
      copyKey: "Copy key",
      copyValue: "Copy value",
      view: "View",
      edit: "Edit",
      delete: "Delete",
      cancel: "Cancel",
      close: "Close",
      save: "Save",
      saving: "Saving…",
      creating: "Creating…",
      deleting: "Deleting…",
      createTitle: "Add credential",
      editTitle: "Edit credential",
      viewTitle: "View credential",
      deleteTitle: "Delete credential",
      fieldKey: "Key",
      fieldValue: "Value",
      fieldDescription: "Description (optional)",
      keyHint: "Cannot be changed after creation; letters, digits, dot, underscore and hyphen, starting with a letter or underscore, up to 128 characters.",
      valueHint: "Required, multi-line, up to 64 KiB.",
      valueKeepHint: "Leave empty to keep the current value.",
      descriptionHint: "Single line, up to 500 characters.",
      valueMasked: "••••••••",
      revealHint: "Values are hidden by default; showing or copying requests the plaintext from the Host and keeps it in page memory only.",
      deleteConfirm: "Delete credential \"{key}\"?",
      deleteSoftNote: "This is a soft delete recoverable from the Vaultwarden trash; the legacy .credentials.yaml is not modified.",
      copiedKey: "Key copied",
      copiedValue: "Value copied",
      copyFailed: "Copy failed; check the browser clipboard permission.",
      saved: "Saved",
      created: "Created",
      deleted: "Deleted",
      noDescription: "—",
      privateIntro: "These records are maintained by DSH plugins; this version is read-only.",
      privateEmptyTitle: "No private-state records",
      privateEmptyHint: "Private-state records written by DSH plugins will appear here.",
      colKind: "Kind",
      recordTitle: "Private-state detail",
      recordReadonly: "Read-only: editing and deletion are not available in this version.",
      summaryTitle: "Summary",
      summaryHasKey: "Has key",
      summaryHasEnv: "Has environment variables",
      summaryEnvNames: "Environment variable names",
      summaryNone: "None",
      yes: "Yes",
      no: "No",
      detailLoading: "Loading detail…",
      detailLoadFailed: "Could not read detail: {message}",
      recordsLoadFailed: "Could not read private state: {message}",
      credentialsLoadFailed: "Could not read credentials: {message}",
      errorWithCode: "{message} ({code})",
      errInvalidRequest: "Invalid request",
      errCredentialExists: "This key already exists",
      errCredentialNotFound: "Credential not found",
      errInvalidKey: "Invalid key",
      errInvalidValue: "Invalid value",
      errInvalidDescription: "Invalid description",
      errReadOnly: "Read-only mode is on",
      errVaultwardenUnavailable: "Vaultwarden is unavailable",
      errVaultwardenConflict: "This credential changed elsewhere; refresh and try again",
      errVaultwardenAuthFailed: "Vaultwarden authentication failed",
      errPrivateRecordReadonly: "Private state is read-only in this version",
      errUnauthorized: "Not authorized; sign in again",
      errHttp: "Request failed ({code})",
      errUnknown: "Operation failed ({code})",
      clientKeyError: "Key may contain letters, digits, dot, underscore and hyphen, start with a letter or underscore, and be at most 128 characters.",
      clientValueError: "Value must not be empty.",
      clientValueTooLarge: "Value is too large (64 KiB max).",
      clientDescriptionError: "Description must be a single line of at most 500 characters.",
      showValueLabel: "Show value for {key}",
      hideValueLabel: "Hide value for {key}",
      copyValueLabel: "Copy value for {key}",
      copyKeyLabel: "Copy key {key}",
      viewLabel: "View {key}",
      editLabel: "Edit {key}",
      deleteLabel: "Delete {key}",
      recordViewLabel: "View private state {key}",
      viewRecord: "View",
      discardTitle: "Discard unsaved changes?",
      discardHint: "Closing drops everything in the form that has not been saved, including the value.",
      discardConfirm: "Discard",
      keepEditing: "Keep editing"
    }

    const CSS = `
.dsh-cv{display:flex;flex-direction:column;gap:14px;max-width:760px;color:var(--dsw-alias-label-primary);font-size:13px;}
.dsh-cv-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.dsh-cv-head h3{margin:0;font-size:14px;}
.dsh-cv-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.dsh-cv-btn{appearance:none;box-sizing:border-box;min-height:32px;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.4;padding:5px 10px;cursor:pointer;white-space:nowrap;}
.dsh-cv-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l3);}
.dsh-cv-btn:disabled{opacity:.55;cursor:default;}
.dsh-cv-btn:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-cv-btn-primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground);}
.dsh-cv-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);border-color:transparent;}
.dsh-cv-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);background:transparent;}
.dsh-cv-btn-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger);border-color:var(--dsw-alias-state-error-primary);}
.dsh-cv-btn-icon{min-width:32px;padding:4px 8px;}
.dsh-cv-link{appearance:none;box-sizing:border-box;min-height:32px;border:0;background:transparent;padding:4px 6px;color:var(--dsw-alias-link);font:inherit;font-size:12px;cursor:pointer;border-radius:var(--dsw-radius-sm);white-space:nowrap;}
.dsh-cv-link:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.dsh-cv-link:disabled{opacity:.55;cursor:default;}
.dsh-cv-link:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-cv-link-danger{color:var(--dsw-alias-state-error-primary);}
.dsh-cv-card{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);padding:12px 14px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1);}
.dsh-cv-row{display:grid;grid-template-columns:minmax(110px,170px) 1fr;gap:10px;align-items:baseline;}
.dsh-cv-label{color:var(--dsw-alias-label-secondary);font-size:12px;}
.dsh-cv-value{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);}
.dsh-cv-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
.dsh-cv-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;}
.dsh-cv-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5;margin:0;}
.dsh-cv-state{border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 8px;font-size:11.5px;display:inline-block;}
.dsh-cv-state-ready{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-state-degraded,.dsh-cv-state-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-switch{appearance:none;display:inline-flex;align-items:center;gap:8px;min-height:32px;border:0;background:transparent;padding:0;font:inherit;color:var(--dsw-alias-label-primary);cursor:pointer;}
.dsh-cv-switch:disabled{opacity:.55;cursor:default;}
.dsh-cv-switch:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:2px;}
.dsh-cv-track{width:30px;height:17px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);position:relative;flex:0 0 auto;}
.dsh-cv-knob{position:absolute;top:1px;left:1px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .12s ease;}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-track{border-color:var(--dsw-alias-brand-primary);}
.dsh-cv-switch[aria-checked="true"] .dsh-cv-knob{transform:translateX(13px);background:var(--dsw-alias-brand-primary);}
.dsh-cv-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.5;}
.dsh-cv-page{box-sizing:border-box;flex:1 1 auto;min-height:0;height:100%;overflow-y:auto;padding:calc(24px + var(--dsh-frame-top-clearance, 0px)) 24px 32px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5;}
.dsh-cv-inner{max-width:1040px;margin:0 auto;display:flex;flex-direction:column;gap:16px;min-width:0;}
.dsh-cv-heading{min-width:0;}
.dsh-cv-title{margin:0;font-size:18px;font-weight:600;line-height:26px;}
.dsh-cv-intro{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;}
.dsh-cv-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.dsh-cv-badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;padding:2px 10px;font-size:12px;line-height:18px;white-space:nowrap;}
.dsh-cv-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary);flex:0 0 auto;}
.dsh-cv-badge-ready{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-badge-ready .dsh-cv-dot{background:var(--dsw-alias-state-success-primary);}
.dsh-cv-badge-degraded{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary);}
.dsh-cv-badge-degraded .dsh-cv-dot{background:var(--dsw-alias-state-warn-primary);}
.dsh-cv-badge-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-badge-error .dsh-cv-dot{background:var(--dsw-alias-state-error-primary);}
.dsh-cv-badge-connecting{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary);}
.dsh-cv-badge-connecting .dsh-cv-dot{background:var(--dsw-alias-state-business-primary);}
.dsh-cv-banner{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 12px;font-size:12px;line-height:1.5;background:var(--dsw-alias-bg-layer-1);}
.dsh-cv-banner-warn{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary);}
.dsh-cv-banner-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-banner-info{color:var(--dsw-alias-label-secondary);}
.dsh-cv-banner-text{min-width:0;overflow-wrap:anywhere;}
.dsh-cv-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 12px;font-size:12px;background:var(--dsw-alias-bg-layer-1);}
.dsh-cv-notice-ok{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}
.dsh-cv-notice-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}
.dsh-cv-tabs{display:inline-flex;gap:2px;padding:3px;border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);align-self:flex-start;max-width:100%;overflow-x:auto;}
.dsh-cv-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;min-height:34px;padding:5px 12px;border-radius:var(--dsw-radius-md);cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;}
.dsh-cv-tab:hover{color:var(--dsw-alias-label-primary);}
.dsh-cv-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:var(--dsw-shadow-lv1);}
.dsh-cv-tab:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.dsh-cv-tab-count{font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dsh-cv-panel{display:flex;flex-direction:column;gap:12px;min-width:0;}
.dsh-cv-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.dsh-cv-search{flex:1 1 220px;min-width:0;}
.dsh-cv-input{box-sizing:border-box;width:100%;min-height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;padding:5px 10px;}
.dsh-cv-input::placeholder{color:var(--dsw-alias-label-tertiary);}
.dsh-cv-input:focus-visible{outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-1px;}
.dsh-cv-textarea{min-height:96px;resize:vertical;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;}
.dsh-cv-table{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);overflow:hidden;}
.dsh-cv-thead,.dsh-cv-trow{display:grid;grid-template-columns:minmax(140px,1.1fr) minmax(120px,1fr) minmax(140px,1fr) minmax(110px,.7fr) auto;gap:10px;align-items:start;padding:10px 12px;}
.dsh-cv-thead{font-size:12px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l2);}
.dsh-cv-trow + .dsh-cv-trow{border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-cv-trow:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dsh-cv-cell{min-width:0;overflow-wrap:anywhere;}
.dsh-cv-cell-label{display:none;}
.dsh-cv-key{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:500;}
.dsh-cv-desc{color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere;}
.dsh-cv-secret{display:flex;flex-direction:column;gap:2px;align-items:flex-start;min-width:0;}
.dsh-cv-secret .dsh-cv-actions-cell{justify-content:flex-start;}
.dsh-cv-table-records .dsh-cv-thead,.dsh-cv-table-records .dsh-cv-trow{grid-template-columns:minmax(140px,1.1fr) minmax(120px,.8fr) minmax(110px,.7fr) auto;}
.dsh-cv-secret-value{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap;}
.dsh-cv-actions-cell{display:flex;gap:2px;flex-wrap:wrap;justify-content:flex-end;align-items:center;}
.dsh-cv-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:36px 16px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);color:var(--dsw-alias-label-secondary);}
.dsh-cv-empty-title{margin:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dsh-cv-empty-hint{margin:0;font-size:12px;line-height:1.6;}
.dsh-cv-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;}
.dsh-cv-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);}
.dsh-cv-dialog{position:relative;z-index:1;box-sizing:border-box;width:min(560px,100%);max-height:calc(100vh - 48px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel);box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);}
.dsh-cv-dialog:focus{outline:none;}
.dsh-cv-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:16px 20px 10px;}
.dsh-cv-dialog-title{margin:0;font-size:16px;font-weight:600;line-height:24px;}
.dsh-cv-dialog-body{padding:4px 20px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;}
.dsh-cv-dialog-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px 18px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-cv-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.dsh-cv-field-label{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dsh-cv-field-hint{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.5;}
.dsh-cv-field-error{margin:0;font-size:12px;color:var(--dsw-alias-state-error-primary);line-height:1.5;}
.dsh-cv-detail{display:grid;grid-template-columns:minmax(90px,140px) 1fr;gap:8px 12px;font-size:13px;}
.dsh-cv-detail-label{color:var(--dsw-alias-label-secondary);font-size:12px;}
.dsh-cv-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
@media (max-width:720px){
  .dsh-cv-row{grid-template-columns:1fr;gap:2px;}
  .dsh-cv-page{padding:calc(16px + var(--dsh-frame-top-clearance, 0px)) 16px 24px;}
  .dsh-cv-thead{display:none;}
  .dsh-cv-table{border:0;background:transparent;display:flex;flex-direction:column;gap:10px;overflow:visible;}
  .dsh-cv-trow{display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:12px;}
  .dsh-cv-trow + .dsh-cv-trow{border-top:1px solid var(--dsw-alias-border-l2);}
  .dsh-cv-cell-label{display:block;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:2px;}
  .dsh-cv-actions-cell{justify-content:flex-start;}
  .dsh-cv-detail{grid-template-columns:1fr;gap:2px;}
  .dsh-cv-overlay{padding:12px;}
  .dsh-cv-dialog{width:100%;max-height:calc(100vh - 24px);}
}
`

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head || typeof document.createElement !== 'function') return null
      if (typeof document.querySelector === 'function') {
        const existing = document.querySelector('style[data-dsh-credentials-vaultwarden]')
        if (existing) return existing
      }
      const style = document.createElement('style')
      style.setAttribute('data-dsh-credentials-vaultwarden', '')
      style.textContent = CSS
      document.head.appendChild(style)
      return style
    }

    const STATE_KEYS = {
      unconfigured: 'stateUnconfigured',
      connecting: 'stateConnecting',
      ready: 'stateReady',
      degraded: 'stateDegraded',
      error: 'stateError',
      unknown: 'stateUnknown',
    }

    const ERROR_KEYS = {
      'invalid-request': 'errInvalidRequest',
      'credential-exists': 'errCredentialExists',
      'credential-not-found': 'errCredentialNotFound',
      'invalid-key': 'errInvalidKey',
      'invalid-value': 'errInvalidValue',
      'invalid-description': 'errInvalidDescription',
      'read-only': 'errReadOnly',
      'vaultwarden-unavailable': 'errVaultwardenUnavailable',
      'vaultwarden-conflict': 'errVaultwardenConflict',
      'vaultwarden-auth-failed': 'errVaultwardenAuthFailed',
      'private-record-readonly': 'errPrivateRecordReadonly',
      'copy-failed': 'copyFailed',
    }

    function stateLabel(state, t) {
      return t(STATE_KEYS[state] ?? 'unknown')
    }

    function stateClass(state) {
      if (state === 'ready') return 'ready'
      if (state === 'degraded') return 'degraded'
      if (state === 'error') return 'error'
      if (state === 'connecting') return 'connecting'
      return 'other'
    }

    function formatTime(value, t, emptyKey) {
      if (typeof value !== 'string' || value.length === 0) return t(emptyKey ?? 'unknown')
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return t('unknown')
      try {
        return date.toLocaleString()
      } catch {
        return value
      }
    }

    function errorText(code, t) {
      const safe = typeof code === 'string' && code.length > 0 ? code : 'unknown'
      if (safe === 'http-401' || safe === 'http-403') return t('errorWithCode', { message: t('errUnauthorized'), code: safe })
      const key = ERROR_KEYS[safe]
      if (key !== undefined) return t('errorWithCode', { message: t(key), code: safe })
      if (safe.startsWith('http-')) return t('errorWithCode', { message: t('errHttp', { code: safe }), code: safe })
      return t('errorWithCode', { message: t('errUnknown', { code: safe }), code: safe })
    }

    async function callApi(method, path, body) {
      const init = {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      }
      if (body !== undefined) {
        init.headers['content-type'] = 'application/json'
        init.body = JSON.stringify(body)
      }
      let response
      try {
        response = await fetch(path, init)
      } catch {
        const error = new Error('vaultwarden-unavailable')
        error.code = 'vaultwarden-unavailable'
        throw error
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const code = payload && payload.error && typeof payload.error.code === 'string'
          ? payload.error.code
          : `http-${response.status}`
        const error = new Error(code)
        error.code = code
        throw error
      }
      return payload.value
    }

    async function writeClipboard(text) {
      try {
        if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
          throw new Error('no clipboard')
        }
        await navigator.clipboard.writeText(text)
      } catch {
        const error = new Error('copy-failed')
        error.code = 'copy-failed'
        throw error
      }
    }

    function validateKey(key) {
      if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY || !KEY_RE.test(key)) return 'clientKeyError'
      return null
    }

    function valueByteLength(value) {
      if (typeof TextEncoder === 'function') {
        try { return new TextEncoder().encode(value).length } catch {}
      }
      return value.length
    }

    function validateValue(value) {
      if (typeof value !== 'string' || value.length === 0) return 'clientValueError'
      if (valueByteLength(value) > MAX_VALUE_BYTES) return 'clientValueTooLarge'
      return null
    }

    function validateDescription(description) {
      if (typeof description !== 'string') return 'clientDescriptionError'
      if (description.length > MAX_DESCRIPTION || /[\r\n]/.test(description)) return 'clientDescriptionError'
      return null
    }

    function row(key, label, value, extraClass) {
      return h(
        'div',
        { className: 'dsh-cv-row', key },
        h('div', { className: 'dsh-cv-label' }, label),
        h('div', { className: `dsh-cv-value${extraClass === undefined ? '' : ` ${extraClass}`}` }, value),
      )
    }

    function dialogErrorText(error, t) {
      if (!error || typeof error !== 'object') return t('errUnknown', { code: 'unknown' })
      if (error.kind === 'client' && typeof error.textKey === 'string') return t(error.textKey)
      return errorText(error.code, t)
    }

    function Modal(props) {
      const t = props.t
      const dialogRef = React.useRef(null)
      const openerRef = React.useRef(null)
      React.useEffect(() => {
        openerRef.current = typeof document !== 'undefined' ? document.activeElement : null
        const node = dialogRef.current
        if (node && typeof node.focus === 'function') {
          const target = typeof node.querySelector === 'function'
            ? (node.querySelector('[data-autofocus]') ?? node.querySelector('input, textarea, button'))
            : null
          if (target && typeof target.focus === 'function') target.focus()
          else node.focus()
        }
        return () => {
          const opener = openerRef.current
          if (opener && typeof opener.focus === 'function') opener.focus()
        }
      }, [])
      const onKeyDown = React.useCallback((event) => {
        if (event.key === 'Escape') {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
          props.onClose()
          return
        }
        if (event.key !== 'Tab') return
        const node = dialogRef.current
        if (!node || typeof node.querySelectorAll !== 'function') return
        const items = Array.from(node.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        if (items.length === 0) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          return
        }
        const first = items[0]
        const last = items[items.length - 1]
        const active = typeof document !== 'undefined' ? document.activeElement : null
        if (event.shiftKey) {
          if (active === first || !node.contains(active)) {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (last && typeof last.focus === 'function') last.focus()
          }
        } else if (active === last) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (first && typeof first.focus === 'function') first.focus()
        }
      }, [props.onClose])
      return h(
        'div',
        { className: 'dsh-cv-overlay', role: 'presentation' },
        h('div', { className: 'dsh-cv-mask', 'aria-hidden': 'true', onClick: props.onClose }),
        h(
          'div',
          {
            className: 'dsh-cv-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': props.labelledBy,
            tabIndex: -1,
            ref: dialogRef,
            onKeyDown,
          },
          h(
            'div',
            { className: 'dsh-cv-dialog-head' },
            h('h2', { className: 'dsh-cv-dialog-title', id: props.labelledBy }, props.title),
            h('button', { type: 'button', className: 'dsh-cv-btn dsh-cv-btn-icon', 'aria-label': t('close'), onClick: props.onClose }, '×'),
          ),
          h('div', { className: 'dsh-cv-dialog-body' }, props.children),
          props.footer === undefined || props.footer === null
            ? null
            : h('div', { className: 'dsh-cv-dialog-foot' }, props.footer),
        ),
      )
    }

    function VaultPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key, params) => (params === undefined ? key : `${key}(${JSON.stringify(params)})`)
      const [state, setState] = React.useState(null)
      const [statePhase, setStatePhase] = React.useState('loading')
      const [stateError, setStateError] = React.useState(null)
      const [tab, setTab] = React.useState('credentials')
      const [creds, setCreds] = React.useState(null)
      const [credsPhase, setCredsPhase] = React.useState('loading')
      const [credsError, setCredsError] = React.useState(null)
      const [records, setRecords] = React.useState(null)
      const [recordsPhase, setRecordsPhase] = React.useState('loading')
      const [recordsError, setRecordsError] = React.useState(null)
      const [search, setSearch] = React.useState('')
      const [revealed, setRevealed] = React.useState({})
      const [dialog, setDialog] = React.useState(null)
      const [busy, setBusy] = React.useState(null)
      const [settingsBusy, setSettingsBusy] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [refreshing, setRefreshing] = React.useState(false)
      const tabRefs = React.useRef({})

      const loadState = React.useCallback(async () => {
        try {
          const value = await callApi('GET', API.state)
          setState(value && typeof value === 'object' ? value : null)
          setStatePhase('ready')
          setStateError(null)
        } catch (error) {
          setStateError(error && error.code ? String(error.code) : 'unknown')
          setStatePhase((current) => (current === 'ready' ? current : 'error'))
        }
      }, [])

      const loadCredentials = React.useCallback(async () => {
        try {
          const list = await callApi('GET', API.credentials)
          setCreds(Array.isArray(list) ? list : [])
          setCredsPhase('ready')
          setCredsError(null)
        } catch (error) {
          setCredsError(error && error.code ? String(error.code) : 'unknown')
          setCredsPhase((current) => (current === 'ready' ? current : 'error'))
        }
      }, [])

      const loadRecords = React.useCallback(async () => {
        try {
          const list = await callApi('GET', API.records)
          setRecords(Array.isArray(list) ? list : [])
          setRecordsPhase('ready')
          setRecordsError(null)
        } catch (error) {
          setRecordsError(error && error.code ? String(error.code) : 'unknown')
          setRecordsPhase((current) => (current === 'ready' ? current : 'error'))
        }
      }, [])

      React.useEffect(() => {
        loadState()
        loadCredentials()
        loadRecords()
      }, [loadState, loadCredentials, loadRecords])

      const refreshAll = React.useCallback(async () => {
        setRefreshing(true)
        setNotice(null)
        setRevealed({})
        try {
          const value = await callApi('POST', API.state, { action: 'refresh' })
          if (value && typeof value === 'object') {
            setState(value)
            setStatePhase('ready')
            setStateError(null)
          }
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'unknown' })
        }
        await Promise.all([loadCredentials(), loadRecords()])
        setRefreshing(false)
      }, [loadCredentials, loadRecords])

      const refreshCredentials = React.useCallback(async () => {
        setRevealed({})
        setNotice(null)
        await loadCredentials()
      }, [loadCredentials])

      const refreshRecords = React.useCallback(async () => {
        setNotice(null)
        await loadRecords()
      }, [loadRecords])

      const stateValue = state && typeof state === 'object' ? state : null
      const stateName = stateValue && typeof stateValue.state === 'string'
        ? stateValue.state
        : (statePhase === 'loading' ? 'connecting' : 'unknown')
      const readOnly = stateValue !== null && stateValue.readOnly === true
      const writable = stateValue !== null && stateValue.writable === true && !readOnly
      const writeReason = readOnly ? t('writeDisabledReadOnly') : (writable ? null : t('writeDisabledUnavailable'))

      const toggleReadOnly = React.useCallback(async () => {
        setSettingsBusy('readOnly')
        setNotice(null)
        try {
          const value = await callApi('POST', API.state, { action: 'setReadOnly', readOnly: !readOnly })
          if (value && typeof value === 'object') {
            setState(value)
            setStatePhase('ready')
            setStateError(null)
          }
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'unknown' })
        } finally {
          setSettingsBusy(null)
        }
      }, [readOnly])

      const selectTab = React.useCallback((next) => {
        setTab(next)
        setRevealed({})
        setDialog(null)
        setNotice(null)
      }, [])

      const onTabKeyDown = React.useCallback((event, index) => {
        let next
        switch (event.key) {
          case 'ArrowLeft': next = (index + 1) % 2; break
          case 'ArrowRight': next = (index + 1) % 2; break
          case 'Home': next = 0; break
          case 'End': next = 1; break
          default: return
        }
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (typeof event.stopPropagation === 'function') event.stopPropagation()
        const value = next === 0 ? 'credentials' : 'private'
        selectTab(value)
        const node = tabRefs.current[value]
        if (node && typeof node.focus === 'function') node.focus()
      }, [selectTab])

      const reveal = React.useCallback(async (key) => {
        const value = await callApi('POST', API.reveal, { key })
        return value && typeof value.value === 'string' ? value.value : ''
      }, [])

      const toggleReveal = React.useCallback(async (key) => {
        if (Object.prototype.hasOwnProperty.call(revealed, key)) {
          setRevealed((prev) => {
            const next = { ...prev }
            delete next[key]
            return next
          })
          return
        }
        setBusy({ type: 'reveal', key })
        setNotice(null)
        try {
          const value = await reveal(key)
          setRevealed((prev) => ({ ...prev, [key]: value }))
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'unknown' })
        } finally {
          setBusy(null)
        }
      }, [revealed, reveal])

      const copyKey = React.useCallback(async (key) => {
        setNotice(null)
        try {
          await writeClipboard(key)
          setNotice({ kind: 'ok', textKey: 'copiedKey' })
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'copy-failed' })
        }
      }, [])

      const copyValue = React.useCallback(async (key) => {
        setBusy({ type: 'copy', key })
        setNotice(null)
        try {
          const value = await reveal(key)
          await writeClipboard(value)
          setNotice({ kind: 'ok', textKey: 'copiedValue' })
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'copy-failed' })
        } finally {
          setBusy(null)
        }
      }, [reveal])

      const closeDialog = React.useCallback(() => {
        setDialog(null)
        setRevealed({})
      }, [])

      const requestClose = React.useCallback(() => {
        setDialog((prev) => {
          if (prev === null) return null
          const editable = prev.type === 'create' || prev.type === 'edit'
          if (editable && prev.dirty === true && prev.busy !== true) return { ...prev, confirmDiscard: true }
          return null
        })
        setRevealed({})
      }, [])

      const dismissDiscard = React.useCallback(() => {
        setDialog((prev) => (prev === null ? null : { ...prev, confirmDiscard: false }))
      }, [])

      const patchDialog = React.useCallback((patch) => {
        setDialog((prev) => {
          if (prev === null) return null
          const editable = prev.type === 'create' || prev.type === 'edit'
          const next = { ...prev, ...patch }
          if (editable && (('key' in patch) || ('value' in patch) || ('description' in patch))) next.dirty = true
          return next
        })
      }, [])

      const openCreate = React.useCallback(() => {
        setRevealed({})
        setNotice(null)
        setDialog({ type: 'create', key: '', value: '', description: '', error: null, busy: false, dirty: false, confirmDiscard: false })
      }, [])

      const openSettings = React.useCallback(() => {
        setRevealed({})
        setNotice(null)
        setDialog({ type: 'settings' })
      }, [])

      const openEdit = React.useCallback((item) => {
        setRevealed({})
        setNotice(null)
        setDialog({
          type: 'edit',
          key: item.key,
          description: typeof item.description === 'string' ? item.description : '',
          value: '',
          revealed: undefined,
          error: null,
          busy: false,
          dirty: false,
          confirmDiscard: false,
        })
      }, [])

      const openView = React.useCallback((item) => {
        setRevealed({})
        setNotice(null)
        setDialog({
          type: 'view',
          key: item.key,
          description: typeof item.description === 'string' ? item.description : '',
          revealed: undefined,
          error: null,
          busy: false,
          dirty: false,
          confirmDiscard: false,
        })
      }, [])

      const openDelete = React.useCallback((item) => {
        setRevealed({})
        setNotice(null)
        setDialog({ type: 'delete', key: item.key, error: null, busy: false })
      }, [])

      const openRecord = React.useCallback(async (key) => {
        setRevealed({})
        setNotice(null)
        setDialog({ type: 'record', key, detail: null, loading: true, error: null })
        try {
          const detail = await callApi('POST', API.record, { key })
          setDialog((prev) => (prev !== null && prev.type === 'record' && prev.key === key
            ? { ...prev, detail, loading: false, error: null }
            : prev))
        } catch (error) {
          setDialog((prev) => (prev !== null && prev.type === 'record' && prev.key === key
            ? { ...prev, loading: false, error: { kind: 'api', code: error && error.code ? String(error.code) : 'unknown' } }
            : prev))
        }
      }, [])

      const submitCreate = React.useCallback(async () => {
        if (dialog === null || dialog.type !== 'create') return
        const key = dialog.key.trim()
        const keyProblem = validateKey(key)
        if (keyProblem !== null) { patchDialog({ error: { kind: 'client', textKey: keyProblem } }); return }
        const valueProblem = validateValue(dialog.value)
        if (valueProblem !== null) { patchDialog({ error: { kind: 'client', textKey: valueProblem } }); return }
        const descProblem = validateDescription(dialog.description)
        if (descProblem !== null) { patchDialog({ error: { kind: 'client', textKey: descProblem } }); return }
        patchDialog({ busy: true, error: null })
        try {
          await callApi('POST', API.create, { key, value: dialog.value, description: dialog.description })
          setDialog(null)
          setRevealed({})
          await loadCredentials()
          setNotice({ kind: 'ok', textKey: 'created' })
        } catch (error) {
          patchDialog({ busy: false, error: { kind: 'api', code: error && error.code ? String(error.code) : 'unknown' } })
        }
      }, [dialog, patchDialog, loadCredentials])

      const submitEdit = React.useCallback(async () => {
        if (dialog === null || dialog.type !== 'edit') return
        const descProblem = validateDescription(dialog.description)
        if (descProblem !== null) { patchDialog({ error: { kind: 'client', textKey: descProblem } }); return }
        const body = { key: dialog.key, description: dialog.description }
        if (dialog.value !== '') {
          const valueProblem = validateValue(dialog.value)
          if (valueProblem !== null) { patchDialog({ error: { kind: 'client', textKey: valueProblem } }); return }
          body.value = dialog.value
        }
        patchDialog({ busy: true, error: null })
        try {
          await callApi('POST', API.update, body)
          setDialog(null)
          setRevealed({})
          await loadCredentials()
          setNotice({ kind: 'ok', textKey: 'saved' })
        } catch (error) {
          patchDialog({ busy: false, error: { kind: 'api', code: error && error.code ? String(error.code) : 'unknown' } })
        }
      }, [dialog, patchDialog, loadCredentials])

      const submitDelete = React.useCallback(async () => {
        if (dialog === null || dialog.type !== 'delete') return
        patchDialog({ busy: true, error: null })
        try {
          await callApi('POST', API.delete, { key: dialog.key })
          setDialog(null)
          setRevealed({})
          await loadCredentials()
          setNotice({ kind: 'ok', textKey: 'deleted' })
        } catch (error) {
          patchDialog({ busy: false, error: { kind: 'api', code: error && error.code ? String(error.code) : 'unknown' } })
        }
      }, [dialog, patchDialog, loadCredentials])

      const toggleDialogReveal = React.useCallback(async () => {
        if (dialog === null || (dialog.type !== 'edit' && dialog.type !== 'view')) return
        if (dialog.revealed !== undefined) { patchDialog({ revealed: undefined }); return }
        try {
          const value = await reveal(dialog.key)
          patchDialog({ revealed: value })
        } catch (error) {
          patchDialog({ error: { kind: 'api', code: error && error.code ? String(error.code) : 'unknown' } })
        }
      }, [dialog, patchDialog, reveal])

      const copyDialogValue = React.useCallback(async () => {
        if (dialog === null || dialog.type !== 'view') return
        setBusy({ type: 'copy-dialog', key: dialog.key })
        setNotice(null)
        try {
          const value = dialog.revealed !== undefined ? dialog.revealed : await reveal(dialog.key)
          await writeClipboard(value)
          setNotice({ kind: 'ok', textKey: 'copiedValue' })
        } catch (error) {
          setNotice({ kind: 'error', code: error && error.code ? String(error.code) : 'copy-failed' })
        } finally {
          setBusy(null)
        }
      }, [dialog, reveal])

      const tabCount = (count) => (typeof count === 'number' ? h('span', { className: 'dsh-cv-tab-count' }, String(count)) : null)

      const tabButton = (value, labelKey, count, index) => h(
        'button',
        {
          key: value,
          id: `dsh-cv-tab-${value}`,
          type: 'button',
          role: 'tab',
          className: 'dsh-cv-tab',
          'aria-selected': tab === value ? 'true' : 'false',
          'aria-controls': `dsh-cv-panel-${value}`,
          tabIndex: tab === value ? 0 : -1,
          ref: (node) => { tabRefs.current[value] = node },
          onClick: () => selectTab(value),
          onKeyDown: (event) => onTabKeyDown(event, index),
        },
        h('span', null, t(labelKey)),
        tabCount(count),
      )

      const credItems = Array.isArray(creds) ? creds : []
      const query = search.trim().toLowerCase()
      const filteredCreds = query === ''
        ? credItems
        : credItems.filter((item) => {
            const key = typeof item.key === 'string' ? item.key.toLowerCase() : ''
            const description = typeof item.description === 'string' ? item.description.toLowerCase() : ''
            return key.includes(query) || description.includes(query)
          })

      const cell = (labelKey, content, extraClass) => h(
        'div',
        { className: `dsh-cv-cell${extraClass === undefined ? '' : ` ${extraClass}`}`, role: 'cell' },
        h('span', { className: 'dsh-cv-cell-label' }, t(labelKey)),
        content,
      )

      const renderCredentialRow = (item) => {
        const key = String(item.key)
        const secret = Object.prototype.hasOwnProperty.call(revealed, key) ? revealed[key] : undefined
        const showing = secret !== undefined
        const rowBusy = busy !== null
        const desc = typeof item.description === 'string' && item.description.length > 0
          ? h('span', { className: 'dsh-cv-desc', title: item.description }, item.description)
          : h('span', { className: 'dsh-cv-muted' }, t('noDescription'))
        return h(
          'div',
          { key, className: 'dsh-cv-trow', role: 'row' },
          cell('colKey', h('span', { className: 'dsh-cv-key' }, key)),
          cell('colDescription', desc),
          cell('colValue', h(
            'div',
            { className: 'dsh-cv-secret' },
            h('span', { className: showing ? 'dsh-cv-secret-value' : 'dsh-cv-muted' }, showing ? secret : t('valueMasked')),
            h(
              'div',
              { className: 'dsh-cv-actions-cell' },
              h('button', {
                type: 'button',
                className: 'dsh-cv-link',
                'aria-label': showing ? t('hideValueLabel', { key }) : t('showValueLabel', { key }),
                disabled: rowBusy,
                onClick: () => toggleReveal(key),
              }, showing ? t('hide') : t('show')),
              h('button', {
                type: 'button',
                className: 'dsh-cv-link',
                'aria-label': t('copyKeyLabel', { key }),
                disabled: rowBusy,
                onClick: () => copyKey(key),
              }, t('copyKey')),
              h('button', {
                type: 'button',
                className: 'dsh-cv-link',
                'aria-label': t('copyValueLabel', { key }),
                disabled: rowBusy,
                onClick: () => copyValue(key),
              }, t('copyValue')),
            ),
          )),
          cell('colUpdated', h('span', { className: 'dsh-cv-muted' }, formatTime(item.updatedAt, t, 'unknown'))),
          h(
            'div',
            { className: 'dsh-cv-cell dsh-cv-actions-cell', role: 'cell' },
            h('span', { className: 'dsh-cv-cell-label' }, t('colActions')),
            h('button', {
              type: 'button',
              className: 'dsh-cv-link',
              'aria-label': t('viewLabel', { key }),
              onClick: () => openView(item),
            }, t('view')),
            h('button', {
              type: 'button',
              className: 'dsh-cv-link',
              'aria-label': t('editLabel', { key }),
              disabled: !writable,
              title: writeReason ?? undefined,
              onClick: () => openEdit(item),
            }, t('edit')),
            h('button', {
              type: 'button',
              className: 'dsh-cv-link dsh-cv-link-danger',
              'aria-label': t('deleteLabel', { key }),
              disabled: !writable,
              title: writeReason ?? undefined,
              onClick: () => openDelete(item),
            }, t('delete')),
          ),
        )
      }

      const renderCredentialTable = () => h(
        'div',
        { className: 'dsh-cv-table', role: 'table', 'aria-label': t('tabCredentials') },
        h(
          'div',
          { className: 'dsh-cv-thead', role: 'row' },
          h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colKey')),
          h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colDescription')),
          h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colValue')),
          h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colUpdated')),
          h('div', { className: 'dsh-cv-cell dsh-cv-actions-cell', role: 'columnheader' }, t('colActions')),
        ),
        filteredCreds.map(renderCredentialRow),
      )

      const renderCredentialBody = () => {
        if (creds === null && (credsPhase === 'loading' || credsPhase === 'idle')) {
          return h('div', { className: 'dsh-cv-empty', 'aria-busy': 'true' }, h('p', { className: 'dsh-cv-empty-hint' }, t('loadingCredentials')))
        }
        if (creds === null) {
          return h(
            'div',
            { className: 'dsh-cv-empty', role: 'alert' },
            h('p', { className: 'dsh-cv-field-error' }, t('credentialsLoadFailed', { message: errorText(credsError, t) })),
            h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => refreshCredentials() }, t('retry')),
          )
        }
        if (credItems.length === 0) {
          return h(
            'div',
            { className: 'dsh-cv-empty' },
            h('p', { className: 'dsh-cv-empty-title' }, t('emptyTitle')),
            h('p', { className: 'dsh-cv-empty-hint' }, t('emptyHint')),
            h('button', {
              type: 'button',
              className: 'dsh-cv-btn dsh-cv-btn-primary',
              disabled: !writable,
              title: writeReason ?? undefined,
              onClick: openCreate,
            }, t('addCredential')),
          )
        }
        if (filteredCreds.length === 0) {
          return h(
            'div',
            { className: 'dsh-cv-empty' },
            h('p', { className: 'dsh-cv-empty-title' }, t('noMatchTitle')),
            h('p', { className: 'dsh-cv-empty-hint' }, t('noMatchHint')),
            h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => setSearch('') }, t('clearSearch')),
          )
        }
        return renderCredentialTable()
      }

      const renderCredentialsPanel = () => h(
        'div',
        { className: 'dsh-cv-panel', role: 'tabpanel', id: 'dsh-cv-panel-credentials', 'aria-labelledby': 'dsh-cv-tab-credentials', tabIndex: 0 },
        credsError !== null && creds !== null
          ? h(
              'div',
              { className: 'dsh-cv-banner dsh-cv-banner-error', role: 'alert' },
              h('span', { className: 'dsh-cv-banner-text' }, t('credentialsLoadFailed', { message: errorText(credsError, t) })),
              h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => refreshCredentials() }, t('retry')),
            )
          : null,
        h(
          'div',
          { className: 'dsh-cv-toolbar' },
          h('div', { className: 'dsh-cv-search' },
            h('input', {
              type: 'search',
              className: 'dsh-cv-input',
              value: search,
              placeholder: t('searchPlaceholder'),
              'aria-label': t('searchLabel'),
              onChange: (event) => { setSearch(event.target.value); setRevealed({}) },
            })),
          h('button', { type: 'button', className: 'dsh-cv-btn', disabled: refreshing || credsPhase === 'loading', onClick: () => refreshCredentials() }, t('refreshList')),
          h('button', {
            type: 'button',
            className: 'dsh-cv-btn dsh-cv-btn-primary',
            disabled: !writable,
            title: writeReason ?? undefined,
            'aria-label': t('addLabel'),
            onClick: openCreate,
          }, t('addCredential')),
        ),
        stateValue !== null && !writable && writeReason !== null
          ? h('p', { className: 'dsh-cv-muted' }, writeReason)
          : null,
        creds !== null
          ? h('div', { className: 'dsh-cv-muted' }, t('filterCount', { shown: filteredCreds.length, total: credItems.length }))
          : null,
        renderCredentialBody(),
      )

      const renderRecordRow = (item) => {
        const key = String(item.key)
        return h(
          'div',
          { key, className: 'dsh-cv-trow', role: 'row' },
          cell('colKey', h('span', { className: 'dsh-cv-key' }, key)),
          cell('colKind', h('span', { className: 'dsh-cv-mono' }, typeof item.kind === 'string' ? item.kind : t('unknown'))),
          cell('colUpdated', h('span', { className: 'dsh-cv-muted' }, formatTime(item.updatedAt, t, 'unknown'))),
          h(
            'div',
            { className: 'dsh-cv-cell dsh-cv-actions-cell', role: 'cell' },
            h('span', { className: 'dsh-cv-cell-label' }, t('colActions')),
            h('button', {
              type: 'button',
              className: 'dsh-cv-link',
              'aria-label': t('recordViewLabel', { key }),
              onClick: () => openRecord(key),
            }, t('viewRecord')),
          ),
        )
      }

      const renderRecordsPanel = () => {
        let body
        if (records === null && (recordsPhase === 'loading' || recordsPhase === 'idle')) {
          body = h('div', { className: 'dsh-cv-empty', 'aria-busy': 'true' }, h('p', { className: 'dsh-cv-empty-hint' }, t('loading')))
        } else if (records === null) {
          body = h(
            'div',
            { className: 'dsh-cv-empty', role: 'alert' },
            h('p', { className: 'dsh-cv-field-error' }, t('recordsLoadFailed', { message: errorText(recordsError, t) })),
            h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => refreshRecords() }, t('retry')),
          )
        } else if (records.length === 0) {
          body = h(
            'div',
            { className: 'dsh-cv-empty' },
            h('p', { className: 'dsh-cv-empty-title' }, t('privateEmptyTitle')),
            h('p', { className: 'dsh-cv-empty-hint' }, t('privateEmptyHint')),
          )
        } else {
          body = h(
            'div',
            { className: 'dsh-cv-table dsh-cv-table-records', role: 'table', 'aria-label': t('tabPrivate') },
            h(
              'div',
              { className: 'dsh-cv-thead', role: 'row' },
              h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colKey')),
              h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colKind')),
              h('div', { className: 'dsh-cv-cell', role: 'columnheader' }, t('colUpdated')),
              h('div', { className: 'dsh-cv-cell dsh-cv-actions-cell', role: 'columnheader' }, t('colActions')),
            ),
            records.map(renderRecordRow),
          )
        }
        return h(
          'div',
          { className: 'dsh-cv-panel', role: 'tabpanel', id: 'dsh-cv-panel-private', 'aria-labelledby': 'dsh-cv-tab-private', tabIndex: 0 },
          h('div', { className: 'dsh-cv-banner dsh-cv-banner-info' }, h('span', { className: 'dsh-cv-banner-text' }, t('privateIntro'))),
          recordsError !== null && records !== null
            ? h(
                'div',
                { className: 'dsh-cv-banner dsh-cv-banner-error', role: 'alert' },
                h('span', { className: 'dsh-cv-banner-text' }, t('recordsLoadFailed', { message: errorText(recordsError, t) })),
                h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => refreshRecords() }, t('retry')),
              )
            : null,
          h(
            'div',
            { className: 'dsh-cv-toolbar' },
            h('button', { type: 'button', className: 'dsh-cv-btn', disabled: refreshing || recordsPhase === 'loading', onClick: () => refreshRecords() }, t('refreshList')),
          ),
          body,
        )
      }

      const renderDiscardPrompt = () => {
        if (dialog === null || dialog.confirmDiscard !== true) return null
        return h(
          'div',
          { className: 'dsh-cv-banner dsh-cv-banner-warn', role: 'alert' },
          h('div', { className: 'dsh-cv-banner-text' },
            h('p', { className: 'dsh-cv-value' }, t('discardTitle')),
            h('p', { className: 'dsh-cv-hint' }, t('discardHint')),
            h('div', { className: 'dsh-cv-inline' },
              h('button', { type: 'button', className: 'dsh-cv-btn', onClick: dismissDiscard }, t('keepEditing')),
              h('button', { type: 'button', className: 'dsh-cv-btn dsh-cv-btn-danger', onClick: closeDialog }, t('discardConfirm')),
            ),
          ),
        )
      }

      const renderDialogError = () => {
        if (dialog === null || dialog.error === null) return null
        const conflict = dialog.error.kind === 'api' && dialog.error.code === 'vaultwarden-conflict'
        return h(
          'div',
          { className: 'dsh-cv-inline' },
          h('p', { className: 'dsh-cv-field-error', role: 'alert' }, dialogErrorText(dialog.error, t)),
          conflict
            ? h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => loadCredentials() }, t('refreshList'))
            : null,
        )
      }

      const field = (id, labelKey, control, hintKey, hintId) => h(
        'div',
        { className: 'dsh-cv-field' },
        h('label', { className: 'dsh-cv-field-label', htmlFor: id }, t(labelKey)),
        control,
        hintKey === undefined ? null : h('p', { className: 'dsh-cv-field-hint', id: hintId }, t(hintKey)),
      )

      const renderCreateDialog = () => h(
        Modal,
        {
          title: t('createTitle'),
          labelledBy: 'dsh-cv-dialog-title',
          t,
          onClose: requestClose,
          footer: [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-cv-btn', onClick: requestClose }, t('cancel')),
            h('button', {
              key: 'save',
              type: 'button',
              className: 'dsh-cv-btn dsh-cv-btn-primary',
              disabled: dialog.busy === true,
              onClick: submitCreate,
            }, dialog.busy === true ? t('creating') : t('save')),
          ],
        },
        renderDiscardPrompt(),
        renderDialogError(),
        field('dsh-cv-create-key', 'fieldKey', h('input', {
          id: 'dsh-cv-create-key',
          type: 'text',
          className: 'dsh-cv-input dsh-cv-mono',
          value: dialog.key,
          autoComplete: 'off',
          spellCheck: false,
          'aria-describedby': 'dsh-cv-key-hint',
          'data-autofocus': '',
          onChange: (event) => patchDialog({ key: event.target.value }),
        }), 'keyHint', 'dsh-cv-key-hint'),
        field('dsh-cv-create-value', 'fieldValue', h('textarea', {
          id: 'dsh-cv-create-value',
          className: 'dsh-cv-input dsh-cv-textarea',
          value: dialog.value,
          'aria-describedby': 'dsh-cv-value-hint',
          onChange: (event) => patchDialog({ value: event.target.value }),
        }), 'valueHint', 'dsh-cv-value-hint'),
        field('dsh-cv-create-desc', 'fieldDescription', h('input', {
          id: 'dsh-cv-create-desc',
          type: 'text',
          className: 'dsh-cv-input',
          value: dialog.description,
          'aria-describedby': 'dsh-cv-desc-hint',
          onChange: (event) => patchDialog({ description: event.target.value }),
        }), 'descriptionHint', 'dsh-cv-desc-hint'),
      )

      const renderEditDialog = () => h(
        Modal,
        {
          title: t('editTitle'),
          labelledBy: 'dsh-cv-dialog-title',
          t,
          onClose: requestClose,
          footer: [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-cv-btn', onClick: requestClose }, t('cancel')),
            h('button', {
              key: 'save',
              type: 'button',
              className: 'dsh-cv-btn dsh-cv-btn-primary',
              disabled: dialog.busy === true,
              onClick: submitEdit,
            }, dialog.busy === true ? t('saving') : t('save')),
          ],
        },
        renderDiscardPrompt(),
        renderDialogError(),
        h('div', { className: 'dsh-cv-field' },
          h('span', { className: 'dsh-cv-field-label' }, t('fieldKey')),
          h('span', { className: 'dsh-cv-key' }, dialog.key),
          h('p', { className: 'dsh-cv-field-hint' }, t('keyHint')),
        ),
        field('dsh-cv-edit-value', 'fieldValue', h('textarea', {
          id: 'dsh-cv-edit-value',
          className: 'dsh-cv-input dsh-cv-textarea',
          value: dialog.value,
          placeholder: t('valueKeepHint'),
          'aria-describedby': 'dsh-cv-value-hint',
          onChange: (event) => patchDialog({ value: event.target.value }),
        }), 'valueHint', 'dsh-cv-value-hint'),
        h('div', { className: 'dsh-cv-inline' },
          h('button', { type: 'button', className: 'dsh-cv-btn', onClick: toggleDialogReveal }, dialog.revealed !== undefined ? t('hide') : t('show')),
          dialog.revealed !== undefined ? h('span', { className: 'dsh-cv-secret-value' }, dialog.revealed) : h('span', { className: 'dsh-cv-muted' }, t('valueMasked')),
        ),
        field('dsh-cv-edit-desc', 'fieldDescription', h('input', {
          id: 'dsh-cv-edit-desc',
          type: 'text',
          className: 'dsh-cv-input',
          value: dialog.description,
          'aria-describedby': 'dsh-cv-desc-hint',
          onChange: (event) => patchDialog({ description: event.target.value }),
        }), 'descriptionHint', 'dsh-cv-desc-hint'),
      )

      const renderViewDialog = () => h(
        Modal,
        {
          title: t('viewTitle'),
          labelledBy: 'dsh-cv-dialog-title',
          t,
          onClose: requestClose,
          footer: [h('button', { key: 'close', type: 'button', className: 'dsh-cv-btn', onClick: closeDialog }, t('close'))],
        },
        renderDialogError(),
        h('div', { className: 'dsh-cv-detail' },
          h('span', { className: 'dsh-cv-detail-label' }, t('fieldKey')),
          h('span', { className: 'dsh-cv-key' }, dialog.key),
          h('span', { className: 'dsh-cv-detail-label' }, t('fieldDescription')),
          h('span', { className: 'dsh-cv-desc' }, dialog.description.length > 0 ? dialog.description : t('noDescription')),
          h('span', { className: 'dsh-cv-detail-label' }, t('fieldValue')),
          h('div', { className: 'dsh-cv-secret' },
            h('span', { className: dialog.revealed !== undefined ? 'dsh-cv-secret-value' : 'dsh-cv-muted' }, dialog.revealed !== undefined ? dialog.revealed : t('valueMasked')),
            h('div', { className: 'dsh-cv-inline' },
              h('button', { type: 'button', className: 'dsh-cv-link', onClick: toggleDialogReveal }, dialog.revealed !== undefined ? t('hide') : t('show')),
              h('button', { type: 'button', className: 'dsh-cv-link', disabled: busy !== null, onClick: copyDialogValue }, t('copyValue')),
            ),
          ),
        ),
        h('p', { className: 'dsh-cv-field-hint' }, t('revealHint')),
      )

      const renderDeleteDialog = () => h(
        Modal,
        {
          title: t('deleteTitle'),
          labelledBy: 'dsh-cv-dialog-title',
          t,
          onClose: requestClose,
          footer: [
            h('button', { key: 'cancel', type: 'button', className: 'dsh-cv-btn', onClick: requestClose }, t('cancel')),
            h('button', {
              key: 'delete',
              type: 'button',
              className: 'dsh-cv-btn dsh-cv-btn-danger',
              disabled: dialog.busy === true,
              onClick: submitDelete,
            }, dialog.busy === true ? t('deleting') : t('delete')),
          ],
        },
        renderDialogError(),
        h('p', { className: 'dsh-cv-value' }, t('deleteConfirm', { key: dialog.key })),
        h('p', { className: 'dsh-cv-hint' }, t('deleteSoftNote')),
      )

      const renderRecordDialog = () => {
        let content
        if (dialog.loading === true) {
          content = h('p', { className: 'dsh-cv-muted', 'aria-busy': 'true' }, t('detailLoading'))
        } else if (dialog.error !== null) {
          content = h(
            'div',
            { className: 'dsh-cv-empty', role: 'alert' },
            h('p', { className: 'dsh-cv-field-error' }, t('detailLoadFailed', { message: dialogErrorText(dialog.error, t) })),
            h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => openRecord(dialog.key) }, t('retry')),
          )
        } else {
          const detail = dialog.detail && typeof dialog.detail === 'object' ? dialog.detail : {}
          const summary = detail.summary && typeof detail.summary === 'object' ? detail.summary : {}
          const envNames = Array.isArray(summary.envNames) ? summary.envNames.filter((name) => typeof name === 'string') : []
          content = h(
            'div',
            { className: 'dsh-cv-detail' },
            h('span', { className: 'dsh-cv-detail-label' }, t('colKey')),
            h('span', { className: 'dsh-cv-key' }, typeof detail.key === 'string' ? detail.key : dialog.key),
            h('span', { className: 'dsh-cv-detail-label' }, t('colKind')),
            h('span', { className: 'dsh-cv-mono' }, typeof detail.kind === 'string' ? detail.kind : t('unknown')),
            h('span', { className: 'dsh-cv-detail-label' }, t('colUpdated')),
            h('span', null, formatTime(detail.updatedAt, t, 'unknown')),
            h('span', { className: 'dsh-cv-detail-label' }, t('summaryTitle')),
            h('div', { className: 'dsh-cv-detail' },
              h('span', { className: 'dsh-cv-detail-label' }, t('summaryHasKey')),
              h('span', null, summary.hasKey === true ? t('yes') : t('no')),
              h('span', { className: 'dsh-cv-detail-label' }, t('summaryHasEnv')),
              h('span', null, summary.hasEnv === true ? t('yes') : t('no')),
              h('span', { className: 'dsh-cv-detail-label' }, t('summaryEnvNames')),
              h('span', { className: 'dsh-cv-mono' }, envNames.length > 0 ? envNames.join(', ') : t('summaryNone')),
            ),
          )
        }
        return h(
          Modal,
          {
            title: t('recordTitle'),
            labelledBy: 'dsh-cv-dialog-title',
            t,
            onClose: closeDialog,
            footer: [h('button', { key: 'close', type: 'button', className: 'dsh-cv-btn', onClick: closeDialog }, t('close'))],
          },
          content,
          h('p', { className: 'dsh-cv-hint' }, t('recordReadonly')),
        )
      }

      const renderSettingsDialog = () => {
        const value = stateValue
        const legacy = value !== null && value.legacy && typeof value.legacy === 'object' ? value.legacy : {}
        const counts = value !== null && value.counts && typeof value.counts === 'object' ? value.counts : {}
        const currentState = value !== null && typeof value.state === 'string' ? value.state : stateName
        const currentReadOnly = value !== null && value.readOnly === true
        const legacyText = `${legacy.available === true ? t('legacyAvailable') : t('legacyUnavailable')} · ${
          legacy.imported === true ? t('legacyImported') : t('legacyNotImported')}`
        const serverUrl = value !== null && typeof value.serverUrl === 'string' && value.serverUrl.length > 0 ? value.serverUrl : t('unknown')
        const account = value !== null && typeof value.account === 'string' && value.account.length > 0 ? value.account : t('unknown')
        const lastSync = value !== null ? formatTime(value.lastSyncAt, t, 'never') : t('unknown')
        const refs = String(value !== null && typeof counts.refs === 'number' ? counts.refs : 0)
        const records = String(value !== null && typeof counts.records === 'number' ? counts.records : 0)
        const lastError = value !== null && value.lastError && typeof value.lastError === 'object' && typeof value.lastError.code === 'string'
          ? row('lastError', t('error'), value.lastError.code, 'dsh-cv-mono')
          : null
        return h(
          Modal,
          {
            title: t('connectionSettings'),
            labelledBy: 'dsh-cv-dialog-title',
            t,
            onClose: closeDialog,
            footer: [
              h('button', {
                key: 'refresh',
                type: 'button',
                className: 'dsh-cv-btn',
                disabled: refreshing,
                onClick: () => refreshAll(),
              }, refreshing ? t('refreshing') : t('refresh')),
              h('button', { key: 'close', type: 'button', className: 'dsh-cv-btn', onClick: closeDialog }, t('close')),
            ],
          },
          notice === null ? null : h('p', { className: 'dsh-cv-error', role: 'alert' }, errorText(notice.code, t)),
          h(
            'div',
            { className: 'dsh-cv-card' },
            row('status', t('status'), h('span', {
              className: `dsh-cv-state dsh-cv-state-${stateClass(currentState)}`,
            }, stateLabel(currentState, t))),
            row('server', t('server'), serverUrl, 'dsh-cv-mono'),
            row('account', t('account'), account, 'dsh-cv-mono'),
            row('lastSync', t('lastSync'), lastSync),
            row('refs', t('refs'), refs),
            row('records', t('records'), records),
            row('legacy', t('legacy'), legacyText),
            lastError,
          ),
          h(
            'div',
            { className: 'dsh-cv-card' },
            h(
              'button',
              {
                type: 'button',
                role: 'switch',
                'aria-checked': currentReadOnly ? 'true' : 'false',
                className: 'dsh-cv-switch',
                disabled: settingsBusy !== null,
                onClick: toggleReadOnly,
              },
              h('span', { className: 'dsh-cv-track' }, h('span', { className: 'dsh-cv-knob' })),
              h('span', null, t('readOnly')),
            ),
            h('p', { className: 'dsh-cv-hint' }, t('readOnlyHint')),
          ),
        )
      }

      let dialogNode = null
      if (dialog !== null) {
        if (dialog.type === 'create') dialogNode = renderCreateDialog()
        else if (dialog.type === 'edit') dialogNode = renderEditDialog()
        else if (dialog.type === 'view') dialogNode = renderViewDialog()
        else if (dialog.type === 'delete') dialogNode = renderDeleteDialog()
        else if (dialog.type === 'record') dialogNode = renderRecordDialog()
        else if (dialog.type === 'settings') dialogNode = renderSettingsDialog()
      }

      const banners = []
      if (stateError !== null) {
        banners.push(h(
          'div',
          { key: 'state-error', className: 'dsh-cv-banner dsh-cv-banner-error', role: 'alert' },
          h('span', { className: 'dsh-cv-banner-text' }, errorText(stateError, t)),
          h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => loadState() }, t('retry')),
        ))
      }
      if (stateValue !== null && stateName === 'unconfigured') {
        banners.push(h('div', { key: 'unconfigured', className: 'dsh-cv-banner dsh-cv-banner-warn', role: 'status' },
          h('span', { className: 'dsh-cv-banner-text' }, t('unconfiguredHint'))))
      }
      if (stateValue !== null && (stateName === 'degraded' || stateName === 'error')) {
        const detail = stateValue.lastError && typeof stateValue.lastError === 'object' && typeof stateValue.lastError.code === 'string'
          ? errorText(stateValue.lastError.code, t)
          : t('degradedHint')
        banners.push(h(
          'div',
          { key: 'degraded', className: 'dsh-cv-banner dsh-cv-banner-error', role: 'alert' },
          h('span', { className: 'dsh-cv-banner-text' }, `${stateLabel(stateName, t)}：${detail}`),
          h('button', { type: 'button', className: 'dsh-cv-btn', onClick: () => refreshAll() }, t('retry')),
        ))
      }
      if (stateValue !== null && stateName === 'connecting') {
        banners.push(h('div', { key: 'connecting', className: 'dsh-cv-banner dsh-cv-banner-info', role: 'status' },
          h('span', { className: 'dsh-cv-banner-text' }, t('stateConnecting'))))
      }
      if (readOnly) {
        banners.push(h('div', { key: 'readonly', className: 'dsh-cv-banner dsh-cv-banner-warn', role: 'status' },
          h('span', { className: 'dsh-cv-banner-text' }, t('readOnlyBanner'))))
      }

      const noticeNode = notice === null
        ? null
        : h(
            'div',
            { className: `dsh-cv-notice ${notice.kind === 'ok' ? 'dsh-cv-notice-ok' : 'dsh-cv-notice-error'}`, role: notice.kind === 'ok' ? 'status' : 'alert' },
            h('span', null, typeof notice.textKey === 'string' ? t(notice.textKey) : errorText(notice.code, t)),
            h('button', { type: 'button', className: 'dsh-cv-btn dsh-cv-btn-icon', 'aria-label': t('close'), onClick: () => setNotice(null) }, '×'),
          )

      return h(
        'div',
        { className: 'dsh-cv-page' },
        h(
          'div',
          { className: 'dsh-cv-inner' },
          h(
            'div',
            { className: 'dsh-cv-head' },
            h(
              'div',
              { className: 'dsh-cv-heading' },
              h('h1', { className: 'dsh-cv-title' }, t('pageTitle')),
              h('p', { className: 'dsh-cv-intro' }, t('pageIntro')),
            ),
            h(
              'div',
              { className: 'dsh-cv-head-actions' },
              h('span', { className: `dsh-cv-badge dsh-cv-badge-${stateClass(stateName)}` },
                h('span', { className: 'dsh-cv-dot', 'aria-hidden': 'true' }),
                stateLabel(stateName, t)),
              h('button', {
                type: 'button',
                className: 'dsh-cv-btn',
                onClick: openSettings,
              }, t('connectionSettings')),
              h('button', {
                type: 'button',
                className: 'dsh-cv-btn',
                disabled: refreshing,
                'aria-label': t('refreshLabel'),
                onClick: () => refreshAll(),
              }, refreshing ? t('refreshingList') : t('refreshList')),
            ),
          ),
          banners.length > 0 ? banners : null,
          noticeNode,
          h(
            'div',
            { className: 'dsh-cv-tabs', role: 'tablist', 'aria-label': t('tabsLabel') },
            tabButton('credentials', 'tabCredentials', creds === null ? null : credItems.length, 0),
            tabButton('private', 'tabPrivate', records === null ? null : records.length, 1),
          ),
          tab === 'credentials' ? renderCredentialsPanel() : renderRecordsPanel(),
        ),
        dialogNode,
      )
    }

    return {
      name: '@xirizhi/dsh-credentials-vaultwarden',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const style = ensureStyles()
          return () => {
            if (style && typeof style.remove === 'function') style.remove()
          }
        }, 'credentials-vaultwarden: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'credentials-vaultwarden: dictionaries')
        const t = ctx.locale.bind(NS)

        // The cockpit owns the only page entry; this plugin only
        // contributes its page into the hub's child slot.
        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            {
              name: 'cockpit.page',
              key: PANEL_ID,
              order: 30,
              label: () => t('nav'),
              locale: NS,
              inject: () => ({ t }),
            },
            VaultPage,
          ),
        )

      },
    }
  },
})
