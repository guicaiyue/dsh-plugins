#!/usr/bin/env python3
"""CT2 页面搬运对照：旧 client.js（1839 行）vs modules/context-domains/src/client/**。

只读源码，不跑浏览器。检查项：
  1. 旧包的 DOM 类名全部出现在新客户端源码里；
  2. 旧包的中文文案（连续 CJK 片段 + 无占位符的完整字符串）都还在；
  3. role / static aria-label / data-on|data-off 等属性值仍在；
  4. 旧 CSS 与新 styles.ts 的差异只允许两处（删 container-type、加 .cdx-note[role=status] .ds-btn 规则）。
"""
import glob
import re
import sys
from pathlib import Path

repo = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[6])
old_path = repo / "packages/dsh-context-domains/client.js"
new_dir = repo / "modules/context-domains/src/client"
old = old_path.read_text(encoding="utf-8")
new = "\n".join(Path(p).read_text(encoding="utf-8") for p in sorted(glob.glob(str(new_dir / "**/*.*"), recursive=True)))

problems = []

# 1. class names（旧包只用 className: '...' 静态字符串）
old_classes = set()
for m in re.finditer(r"className:\s*'([^']+)'", old):
    old_classes.update(m.group(1).split())
new_classes = set()
for m in re.finditer(r'className="([^"]+)"', new):
    new_classes.update(m.group(1).split())
for m in re.finditer(r"className='([^']+)'", new):
    new_classes.update(m.group(1).split())
missing_classes = sorted(c for c in old_classes if c not in new_classes)
print(f"class names: old={len(old_classes)} missing={len(missing_classes)}")
if missing_classes:
    problems.append(("class", missing_classes))

# 2a. CJK runs：旧文案里的每个连续汉字片段都要在新源码里出现（先去掉 JS 注释，注释不搬是允许的）
old_code = re.sub(r"/\*.*?\*/", "", old, flags=re.S)
old_code = re.sub(r"(?m)^\s*//.*$", "", old_code)
cjk_runs = sorted(set(re.findall(r"[\u4e00-\u9fff]{2,}", old_code)))
missing_runs = [r for r in cjk_runs if r not in new]
print(f"CJK runs (len>=2): old={len(cjk_runs)} missing={len(missing_runs)}")
if missing_runs:
    problems.append(("cjk-run", missing_runs))

# 2b. 无 ${} 的完整字符串字面量（单引号/双引号），去掉前后空白后必须在新源码里出现
plain_literals = set()
for m in re.finditer(r"(?P<q>['\"])(?P<s>(?:(?!\1).)*?[\u4e00-\u9fff](?:(?!\1).)*?)\1", old):
    s = m.group("s")
    if "${" not in s:
        s = s.strip()
        if s:
            plain_literals.add(s)
missing_literals = sorted(s for s in plain_literals if s not in new)
print(f"plain Chinese literals: old={len(plain_literals)} missing={len(missing_literals)}")
if missing_literals:
    problems.append(("literal", missing_literals))

# 3. roles / static aria / data attrs
old_roles = sorted(set(re.findall(r"role:\s*'([^']+)'", old)))
new_roles = sorted(set(re.findall(r'role="([^"]+)"', new)))
print(f"roles: old={old_roles} new={new_roles}")
if old_roles != new_roles:
    problems.append(("roles", old_roles, new_roles))
for attr in ("aria-label", "aria-modal", "aria-hidden", "data-on", "data-off"):
    old_vals = set(re.findall(rf"'{attr}':\s*'([^']*)'", old))
    # 动态值（$ / 三元）从新源码里找字面量不现实；只查静态值
    static_vals = {v for v in old_vals if v and "${" not in v and "'" not in v}
    missing = [v for v in static_vals if v not in new]
    if missing:
        problems.append((attr, missing))
    print(f"{attr}: static old={len(static_vals)} missing={len(missing)}")

# 4. CSS 差异
css_m = re.search(r"const CSS = `\n(.*?)\n`", old, re.S)
new_css_m = re.search(r"export const CONTEXT_DOMAINS_CSS = `\n(.*?)\n`", new, re.S)
if css_m is None or new_css_m is None:
    problems.append(("css", "CSS 提取失败"))
else:
    old_css = css_m.group(1).splitlines()
    new_css = new_css_m.group(1).splitlines()
    import difflib
    diff = [line for line in difflib.unified_diff(old_css, new_css, lineterm="")]
    allowed_new = (
        "/* 提示条里的「知道了」按钮：旧包是行内 style（marginLeft 8px），JSX 里改成这条，避免行内样式字面量 */",
        '.cdx-note[role="status"] .ds-btn{margin-left:var(--sp-2, 8px)}',
        "color:var(--dsw-alias-label-primary)}",  # 旧行去掉 container-type 后的等价行
    )
    unexpected = []
    for line in diff:
        if line.startswith(("---", "+++", "@@", " ")):
            continue
        if line.startswith("-") and "container-type:inline-size" in line:
            continue
        if line.startswith("+") and line[1:].strip() in allowed_new:
            continue
        unexpected.append(line)
    print(f"CSS diff lines={len(diff)} unexpected={len(unexpected)}")
    if unexpected:
        problems.append(("css-unexpected", unexpected))

if problems:
    print("\nFAIL: 页面搬运对照发现差异")
    for item in problems:
        print("  !", item[0], item[1:2] if len(item) == 2 else item[1:])
    sys.exit(1)
print("\nPASS: 类名 / 中文文案 / 属性 / CSS 与旧包一致（CSS 只有两处有意的等价改动）")
