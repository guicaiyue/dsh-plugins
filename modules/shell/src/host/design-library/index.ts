/**
 * 设计资料库（DSG3）模块出口：资料服务、路由、工具、资产校验。
 */
export {
  ASSET_DESIGNS_DIR,
  ASSET_GUIDE_FILE,
  ASSET_INDEX_FILE,
  ASSET_LICENSE_FILE,
  ASSET_PROVENANCE_FILE,
  ASSET_SYNONYMS_FILE,
  DEFAULT_LIST_LIMIT,
  FIELD_LIMITS,
  ID_PATTERN,
  LIBRARY_ASSETS_DIRNAME,
  LIBRARY_DIR_NAME,
  MAX_BODY_BYTES,
  MAX_DELETE_BATCH,
  MAX_IMPORT_ENTRIES,
  MAX_LIST_LIMIT,
  PREVIEW_CSP,
  PREVIEW_SANDBOX,
  RECORDS_DIR_NAME,
  RECORD_VERSION,
  ROUTE_PREFIX,
  TOOL_NAME,
  UPSTREAM_COMMIT,
  UPSTREAM_REPOSITORY,
} from './constants.ts'
export { createDesignLibrary, type DesignLibrary, type DesignLibraryOptions } from './library.ts'
export { ROUTES_EFFECT_LABEL, createDesignLibraryDispatch, registerDesignLibraryHttp } from './http.ts'
export { TOOL_EFFECT_LABEL, createDesignLibraryTool, registerDesignLibraryTool } from './tool.ts'
export { EXPECTED_DESIGN_COUNT, validateLibraryAssets } from './validate.ts'
export { FIELD_WEIGHTS, parseSynonymGroups, searchDesigns, countTags, splitTerms, expandTerms } from './search.ts'
export {
  SEMANTIC_RERANK_DEFAULT_CONFIG,
  SemanticRerankRegistry,
  type SemanticRerankAdapter,
  type SemanticRerankConfig,
  type SemanticRerankInput,
} from './rerank.ts'
export { DesignLibraryError } from './sanitize.ts'
export { libraryAssetCandidates, loadBuiltinLibrary, resolveLibraryAssetsDir } from './assets.ts'
export { DESIGN_PATCH_FIELDS } from './types.ts'
export type {
  BatchDeleteResult,
  DeleteEntry,
  DeleteResult,
  Design,
  DesignDetail,
  DesignInput,
  DesignMeta,
  DesignPreview,
  DesignSource,
  DesignViewMeta,
  ImportResult,
  LibraryStatus,
  ListOptions,
  ListResult,
  RelatedRef,
  ReviewStatus,
  TagCount,
  UserRecord,
} from './types.ts'
