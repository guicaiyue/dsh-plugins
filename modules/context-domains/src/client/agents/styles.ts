export const AGENT_CSS = `
.cdx-agents {
  container: cdx-agents / inline-size;
  flex: 1 1 0;
  box-sizing: border-box;
  width: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  block-size: 100%;
  overflow: auto;
  color: var(--text);
  font-size: var(--fs-sm);
  line-height: var(--lh);
  overflow-wrap: anywhere;
}
.cdx-agent-content {
  box-sizing: border-box;
  max-width: 1296px;
  margin-inline: auto;
  padding: var(--sp-5) var(--sp-6) var(--sp-6);
  display: grid;
  gap: var(--sp-4);
}
.cdx-agent-head, .cdx-agent-row, .cdx-agent-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-3);
  min-width: 0;
}
.cdx-agent-head {
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--sp-3) var(--sp-5);
}
.cdx-agent-head h1, .cdx-agent-head h2, .cdx-agent-section h2,
.cdx-agent-copy h3, .cdx-agent-copy h4, .cdx-agent-dialog-copy h3 {
  margin: 0;
  color: var(--text);
  font-weight: 650;
}
.cdx-agent-head h1 { font-size: var(--fs-xl); }
.cdx-agent-head h2, .cdx-agent-section h2 { font-size: var(--fs-lg); }
.cdx-agent-copy h3, .cdx-agent-copy h4, .cdx-agent-dialog-copy h3, .cdx-agent-dialog-copy h4 { font-size: var(--fs-sm); }
.cdx-agent-muted, .cdx-agent-time { color: var(--text-2); }
.cdx-agent-muted { margin: 0; }
.cdx-agent-time { font-size: var(--fs-xs); }
.cdx-agent-code {
  font: inherit;
  font-size: var(--fs-xs);
  font-family: var(--font-mono);
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.cdx-agent-lead { display: grid; gap: var(--sp-1); min-width: 0; }
.cdx-agent-stack, .cdx-agent-copy { display: grid; gap: var(--sp-3); min-width: 0; }
.cdx-agent-stack > * { min-width: 0; }
.cdx-agent-flow { display: grid; gap: var(--sp-4); min-width: 0; }
.cdx-agents .cdx-agent-tabs { flex-wrap: wrap; }
.cdx-agent-flow[hidden] { display: none; }
.cdx-agent-push { margin-inline-start: auto; }
.cdx-agent-list-title { display: grid; gap: var(--sp-1); min-width: 0; }
.cdx-agent-table { overflow: visible; }
.cdx-agent-table table { width: 100%; table-layout: auto; }
.cdx-agent-table td:first-child { min-width: 24%; }
.cdx-agent-table th:last-child, .cdx-agent-table td:last-child { text-align: end; }
.cdx-agent-table .cdx-agent-actions { justify-content: flex-end; }
.cdx-agent-cards { display: none; }
.cdx-agent-cards dl { margin: 0; }
.cdx-agent-pairs {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--sp-3);
}
.cdx-agent-grid {
  display: grid;
  grid-template-columns: minmax(8rem, 172px) minmax(0, 1fr);
  gap: var(--sp-4);
  align-items: start;
}
.cdx-agent-nav {
  display: grid;
  gap: var(--sp-1);
  min-width: 0;
}
.cdx-agent-nav .cdx-agent-nav-item { width: 100%; justify-content: flex-start; }
.cdx-agent-nav-mark { margin-inline-start: auto; }
.cdx-agent-nav-select, .cdx-agent-summary-aside { display: none; }
.cdx-agent-section { display: grid; gap: var(--sp-4); min-width: 0; }
.cdx-agent-section-title { display: grid; gap: var(--sp-1); }
.cdx-agent-section-title p { margin: 0; }
.cdx-agent-group {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  display: grid;
  gap: var(--sp-2);
}
.cdx-agent-group > legend { padding: 0 0 var(--sp-2); font-weight: 650; }
.cdx-agent-choices { display: grid; gap: var(--sp-2); }
.cdx-agent-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-2) var(--sp-3);
  flex-wrap: wrap;
}
.cdx-agent-entries { list-style: none; padding: 0; margin: 0; }
.cdx-agent-entries > li {
  padding-block: var(--sp-3);
  border-block-end: 1px solid var(--border);
}
.cdx-agent-entries > li:last-child { border-block-end: 0; }
.cdx-agent-detail-pair {
  display: grid;
  gap: var(--sp-1) var(--sp-3);
  grid-template-columns: minmax(6ch, 0.7fr) minmax(0, 1fr);
  margin: 0;
}
.cdx-agent-detail-pair > div { display: contents; }
.cdx-agent-detail-pair dt { color: var(--text-2); font-size: var(--fs-xs); }
.cdx-agent-detail-pair dd { margin: 0; }
.cdx-agent-pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
}
.cdx-agent-operate {
  position: sticky;
  bottom: 0;
  z-index: 2;
  padding-block: var(--sp-3);
  background: var(--bg);
  border-block-start: 1px solid var(--border);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-3);
}
.cdx-agent-preview-top { display: grid; gap: var(--sp-3); }
.cdx-agent-diff { display: grid; gap: var(--sp-3); }
.cdx-agent-diff-row {
  display: grid;
  grid-template-columns: minmax(8ch, 0.5fr) repeat(2, minmax(0, 1fr));
  gap: var(--sp-2) var(--sp-3);
  align-items: start;
}
.cdx-agent-diff-row > div > p { margin-block: 0 var(--sp-1); }
.cdx-agent-inspection-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cdx-agent-skeleton { min-block-size: calc(var(--sp-6) * 4); }
:is(.cdx-agents, .cdx-agent-dialog-copy) .cdx-agent-filter-text { flex: 1 1 12rem; width: auto; }
:is(.cdx-agents, .cdx-agent-dialog-copy) .cdx-agent-filter-choice { flex: 0 1 auto; width: auto; }
.cdx-agent-limited { max-block-size: 24rem; overflow: auto; }
.cdx-agent-dialog-copy {
  overflow-wrap: anywhere;
  font-size: var(--fs-sm);
  line-height: var(--lh);
}
.cdx-agent-composition { display: grid; gap: var(--sp-2); min-width: 0; }
.cdx-agent-composition-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-1) var(--sp-3);
  padding-block-end: var(--sp-3);
  border-block-end: 1px solid var(--border);
}
.cdx-agent-composition-summary > p { grid-column: 1 / -1; }
.cdx-agent-composition-layout { display: grid; grid-template-columns: minmax(0, 10rem) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.cdx-agent-composition-nav { position: sticky; top: 0; min-width: 0; }
.cdx-agent-composition-panel { display: grid; gap: var(--sp-3); min-width: 0; }
.cdx-agent-composition-head { display: grid; gap: var(--sp-1); }
.cdx-agent-composition-head h3 { margin: 0; font-size: var(--fs-sm); font-weight: 650; }
.cdx-agent-composition-select { display: none; }
.cdx-agent-dialog-composition { min-block-size: min(52dvh, 28rem); }
.cdx-agent-prompt-title { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-1) var(--sp-3); min-width: 0; }
.cdx-agent-prompt-title .cdx-agent-actions { gap: var(--sp-1) var(--sp-2); }
.cdx-agent-prompt-item { min-width: 0; }
.cdx-agent-prompt-text {
  max-block-size: 22rem;
  overflow: auto;
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  background: var(--bg-input);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cdx-agent-preset-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: var(--sp-3); }
.cdx-agent-preset-summary { display: grid; gap: var(--sp-2); align-content: start; min-width: 0; }
.cdx-agent-preset-summary footer { align-items: center; }
.cdx-agent-composition .cdx-agent-entries > li { padding-block: var(--sp-2); }
@media (max-width: 640px) {
  .cdx-agent-composition-layout { grid-template-columns: minmax(0, 1fr); gap: var(--sp-2); }
  .cdx-agent-composition-nav { display: none; }
  .cdx-agent-composition-select { display: block; }
}
.cdx-agent-usage-option { display: grid; gap: var(--sp-1); }
.cdx-agent-usage-option > p { padding-inline-start: var(--sp-5); }
.cdx-agent-emphasis { color: var(--text); font-weight: 650; }
@container cdx-agents (min-width: 1080px) {
  .cdx-agent-grid {
    grid-template-columns: minmax(8rem, 172px) minmax(0, 1fr) minmax(11rem, 264px);
  }
  .cdx-agent-summary-aside { display: block; }
  .cdx-agent-operate .cdx-agent-summary-trigger { display: none; }
}
@container cdx-agents (max-width: 879px) {
  .cdx-agent-table { display: none; }
  .cdx-agent-cards { display: grid; gap: var(--sp-3); }
}
@container cdx-agents (max-width: 759px) {
  .cdx-agent-content { padding: var(--sp-4) var(--sp-3) var(--sp-5); }
  .cdx-agent-grid { grid-template-columns: minmax(0, 1fr); }
  .cdx-agent-nav { display: none; }
  .cdx-agent-nav-select { display: grid; }
  .cdx-agent-operate { position: static; }
  .cdx-agent-diff-row { grid-template-columns: minmax(0, 1fr); }
  .cdx-agent-inspection-row { grid-template-columns: minmax(0, 1fr); }
}
@container cdx-agents (max-width: 469px) {
  .cdx-agent-pairs { grid-template-columns: minmax(0, 1fr); }
  .cdx-agent-actions .cdx-agent-push { margin-inline-start: 0; }
}
@media (max-width: 759px) {
  .cdx-agent-dialog-copy .cdx-agent-diff-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
`
