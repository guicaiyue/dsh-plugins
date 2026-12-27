# UI 设计演示规范

> 本知识库里每一项设计的 `demoHtml` 都要遵守这份规范。
> agent 新建/修改设计前，先调用 `ui_design`（action="guide"）读它。
> 目的：让 demo 在卡片预览（约 400×176）、放大弹窗（约 740×733）、浅色/深色/纸质主题下都表现一致，
> 不再反复返工。

## 一、必须遵守（硬性）

### 1. demoHtml 是完整 HTML 文档
- 从 `<!doctype html>` 到 `</html>`，自己带全部样式和脚本，不依赖外层页面。
- 不访问 `localStorage` / cookie / 父页面；只用普通 DOM 和 CSS。
- 想跟随宿主主题就用 `--ui-*` 变量（见第 2 条），不要写死颜色；**配色方案类设计是例外**（本身就是固定色板，见「配色方案：统一模板」）。

### 2. 配色只用 `--ui-*` 变量
父页面（工作台 UI设计页）会把当前主题的 token 注入到 demo 的 `:root`：

| 变量 | 用途 |
|---|---|
| `--ui-bg` | 页面/画布背景 |
| `--ui-surface` | 卡片、面板背景 |
| `--ui-surface-2` | 悬停、次级表面 |
| `--ui-border` | 边框、分隔线 |
| `--ui-text` | 正文 |
| `--ui-text-dim` | 次要文字 |
| `--ui-brand` | 主色（按钮、强调、高亮） |
| `--ui-success` / `--ui-warn` / `--ui-danger` | 状态色 |

- 写死颜色只在 demo 本身就是「特定配色」时允许（并在 `prompt` 里说明）。
- 品牌色按钮的文字用 `var(--ui-bg)`，不要用 `#fff`——深色主题的 brand 是白色，白字白底会消失。
- 渐变、发光用 `color-mix(in srgb, var(--ui-brand) 20%, transparent)` 这类写法，不要写死 rgba。
- `color-mix` 给一条纯色兜底：`background:var(--ui-bg); background:radial-gradient(...var(--ui-brand)...)`。

#### ⚠️ demo 里绝不能定义 `--ui-*` 变量（2026-11-16 实测，血泪）

**任何**形式的 `--ui-*` 定义都会破坏主题跟随，包括：

```css
/* ❌ 全部禁止 */
:root{ --ui-bg:#fff; --ui-text:#111 }      /* 盖掉宿主注入 */
[data-theme="dark"]{ --ui-bg:#000 }        /* 内置主题变体 */
background: var(--ui-bg, #fafafa)          /* fallback 也是内置色值！ */
```

**为什么**：工作台把 token 注入到 demo 的 `:root`（specificity `0,1,0`）。demo 里任何同或更高优先级的 `--ui-*` 定义都会**覆盖注入**，于是 demo 锁死在那个色值上——切主题永远不变，而且**看起来"能跑"**，极难发现。曾经有一个设计这样内置了浅色板，被当成"正确参照"用来对比别的东西，导致好几轮都对不上。

**唯一允许的写法**：独立打开时给一份中性兜底，且用 `:where()` 把 specificity 降到 0：

```css
/* ✅ specificity 0，宿主注入的 :root 必胜；独立打开时这份兜底生效 */
:where(:root){
  --ui-bg:#fafafa; --ui-surface:#fff; --ui-text:#171717;
  --ui-text-dim:#737373; --ui-border:#e5e5e5; --ui-brand:#171717;
}
```

- **只给一份**，不要写深色/纸质变体
- 这份兜底放中性灰即可，不要放"好看的品牌色"
- 删主题机制时**连 `data-theme` 属性一起删**，只删规则会留下信号误导后续排查

#### 「三主题」是验收方法，不是实现要求

- **验收**：新建/修改后，在当前的浅色/深色/纸质（或宿主配置的任何配色）下各看一眼，能暴露"浅色隐形""深色看不见"这类问题——这一步必须做
- **实现**：demo 只写 `var(--ui-*)`，**不要为三主题写任何分支**；`prompt` 里也不要写「三主题下都好看」，要写「**只用 `--ui-*` 变量，适应任意符合规范的配色方案**」
- 理由：三主题只是某个宿主的具体配置，不是库的通用规范。写成"三主题"会让后来人以为要硬适配这三套，反而写死

#### 浅色主题的 token 陷阱（2026-11-08 实测）

浅色 / 纸质主题下 `--ui-surface`、`--ui-surface-2`、`--ui-bg` 可能解析成同一个白值，`--ui-border` 也接近透明（约 4% 黑）。直接拿它们当卡片底、开关轨道、输入框边框，在浅色页面里会「隐形」——深色里反而一切正常，所以只验深色很容易放过。

做法：用 `color-mix` 叠一层 `--ui-text` 拉开层次，**保留原变量作兜底声明**，三套主题都不用单独判断：

```css
background: var(--ui-surface);
background: color-mix(in srgb, var(--ui-text) 6%, var(--ui-surface));
border: 1px solid var(--ui-border);
border-color: color-mix(in srgb, var(--ui-text) 14%, transparent);
```

新建设计验收时，**浅色主题必须单独看一眼**：卡片底、开关轨道、输入框边框、分割线这四类最容易消失。

#### 容器类 demo 的滚动区必须自绘滚动条

卡片预览和弹窗跑在 Windows/Chromium 上，系统滚动条带上下箭头、灰白条，出现在 demo 里很丑，而且和知识库里「滚动条」这项设计自相矛盾。任何 `overflow:auto` / `overflow:scroll` 的容器都要套用那套样式：

```css
.scroller::-webkit-scrollbar{width:10px;height:10px}
.scroller::-webkit-scrollbar-button{display:none;width:0;height:0}
.scroller::-webkit-scrollbar-track{background:transparent;margin:6px 0}
.scroller::-webkit-scrollbar-thumb{
  background:color-mix(in srgb,var(--ui-text) 30%,transparent);
  border:3px solid transparent;border-right-width:4px;
  background-clip:padding-box;border-radius:999px}
.scroller::-webkit-scrollbar-thumb:hover{
  background:color-mix(in srgb,var(--ui-text) 50%,transparent);
  background-clip:padding-box}
.scroller::-webkit-scrollbar-corner{background:transparent}
/* 只有不认 webkit 伪元素的浏览器才需要标准属性，必须包在 @supports 里 */
@supports not selector(::-webkit-scrollbar){
  .scroller{scrollbar-width:thin;scrollbar-color:var(--ui-text-dim) transparent}
}
```

**坑（实测踩过）**：只要在主选择器上直接写 `scrollbar-width` / `scrollbar-color`，Chromium 就会**整体忽略** `::-webkit-scrollbar` 伪元素，直接退回带箭头的系统滚动条。必须像上面那样包进 `@supports not selector(::-webkit-scrollbar)`。

#### 低对比表面：纸感 / 深色卡在主题里会「隐形」（2026-11 实测）

做纸感、卡片、深色面板时，`color-mix(in srgb, var(--ui-text) 2%, var(--ui-bg))` 这种「只差一点」的底色，在浅色和深色主题下都会跟背景几乎同色，卡片像浮在空气里（信封、小票踩过）。

- 底色用 **surface 打底**：`color-mix(in srgb, var(--ui-text) 1.5%, var(--ui-surface))`，而不是混 `--ui-bg`；
- 需要「有厚度」的纸边 / 卡片边用 `filter: drop-shadow(...)`：它会沿 `clip-path` / `mask` 的锯齿走，撕口才有立体感；普通 `box-shadow` 是沿矩形边界走的；
- 信封、信纸这类两层叠放的，让两层分别比对方亮/暗一档（浅色下信纸更亮、深色下更暗），三套主题都能分出层次。

### 3. 自动播放只在卡片预览里跑（`window.__uiInteractive`）
父页面注入 `window.__uiInteractive`：
- 卡片预览（不可交互）= `false`：跑自动演示，循环展示动画。
- 放大弹窗（可交互）= `true`：**不要启动自动循环**，否则用户操作到一半会被定时器顶掉。

写法：

```js
function restart(){ if(!window.__uiInteractive) start(); }
restart();
```

所有 `setInterval` / 自动切换都要被这个开关挡住；手动交互（click/hover）永远保留。

- **自动演示里不要调 `el.click()`**：点击监听器通常第一行就 `stopAuto()`，自动序列「自己点自己」会把演示提前掐断（「结果逐步可用」踩过：点完复制后，后面两块再也不出现）。拆成 `doSave()` 业务函数，click 监听只负责 `stopAuto(); doSave();`，自动演示直接调业务函数。

### 4. 点击类演示要有「点击过程」
用父页面注入的演示光标 `window.__uiDemoCursor()`：

```js
var cursor = window.__uiDemoCursor();
cursor.moveTo(btn);              // 移到目标（CSS 过渡 .5s）
setTimeout(function(){
  cursor.press();                // 按下：缩小 + 点击波纹
  btn.classList.add('pressing'); // 被点元素自己也要有按下反馈
  setTimeout(function(){
    cursor.release();
    btn.classList.remove('pressing');
    doRealAction();              // 再触发真实逻辑
  }, 190);
}, 560);
```

- 被点元素加 `.pressing { transform: scale(.96) }` 这类按下反馈，不要只让光标动。
- 一轮演示结束时光标要 `cursor.hide()`，下一轮开头再显示（否则光标停在画面里显得没结束）。

### 5. 鼠标移动类要用连续插值
- 光斑、跟随类效果：用 `requestAnimationFrame` 每帧更新位置（`--mx/--my` 或 `left/top`），不要每 2 秒瞬间跳到下一处。
- 扫过多个元素时做成**一整段连续动画**：从第一个元素左边进场，一路移到最后一个元素右边，经过谁点亮谁。
- 每帧更新光标位置时给 `.sweeping` 类禁用过渡（`transition:none`），否则会被 CSS 过渡拖成滞后。

### 6. 动画用 `el.animate()`，不要依赖 CSS transition 的 FLIP
- 重排（拖拽让位、列表插入）的动画：先记录**插入前**每项的 `getBoundingClientRect().top`，
  插入后用 `el.animate([{transform:'translateY(delta)'},{transform:'translateY(0)'}], 220ms)` 播放。
- 不要用「设 transform → 强制 reflow → 改 transition」的写法：Chromium 常把它合并成瞬移。
- 不要用 DOM 元素当对象 key（会全部塌缩成 `"[object HTMLDivElement]"`）——
  存 `{ el, top }` 数组或 `Map`。

### 7. 小视口（卡片预览）要能看全
卡片预览 iframe 只有 176px 高。用媒体查询压缩布局：

```css
@media (max-height:420px){
  body{padding:14px;gap:10px}
  .card{padding:12px 10px}
  .desc{display:none}
  .hint{display:none}
}
```

- 底部 `.hint` 在 `max-height:420px` 时隐藏（卡片上已有 summary）。
- 固定高度的 flex 子项（品牌行、工具栏）加 `flex:0 0 auto`，否则会被压缩、`overflow:hidden` 裁掉。
- 演示光标坐标 `at()` 会自动夹在视口内，但布局本身不要溢出。
- **默认 `opacity:0` 的 hover 元素在卡片预览里等于不存在**——卡片是无人操作的静态环境，只靠 hover 才出现的入口（行尾「⋯」、次要操作按钮、删除图标）在预览里根本看不到。这类「非拖动/非 hover 替代入口」默认给 `.55~.6` 透明度，hover / 打开态再提到 1，让预览里也能看出入口存在（「滑动删除」踩过）。

#### 放大弹窗（740×733）要单独适配，不能只按 176px 设计（2026-11-11 实测）

卡片预览和弹窗是**两套尺寸**。只按 367×176 写死尺寸的交互类 demo，到弹窗里会变成中间一个小方块——看不清、也没法用鼠标试。这不是「内容偏小」的美观问题，是**没法用**：

- **给弹窗单独一套放大规则**：`@media (min-height:421px){…}`，手机框 / 卡片 / 控件按比例放大（例：174×152 的手机 → 340×600，字号 9.5px → 15px），命中区同步放大（26px → 56px）。
- **拖动类命中区在弹窗里至少 44px**，并且要有可见暗示：`hover` 时边缘垫一层品牌色淡底 + 加粗竖条、`cursor:grab`。窄条不亮的话几乎没人找得到「从这儿拖」。
- **放大后内容要撑满**：按卡片尺寸设计的 4 行列表，放大到 600px 高的手机里下半截全空，像没做完；改成 7–9 行。
- **滚动类 demo 的内容必须明显超过容器高度**：只在卡片里能滚不够——740×733 的弹窗里内容比容器还矮时，「纵向不劫持 / 滚动」的分支根本体验不到，用户会以为功能坏了。至少准备 30 行，并在标题旁写「纵向可滚 · 共 N 条」。
- 反之，**小视口下要收**：给弹窗加了行之后，卡片 176px 里会切到半行，用 `@media (max-height:420px)` 里 `:nth-child(n+5){display:none}` 之类收掉多余行。

### 8. 首次执行要等布局完成
iframe 刚加载时 `getBoundingClientRect()` 可能全是 0。
- 首轮演示延迟 300ms 左右开始，或用 `requestAnimationFrame` 等一帧。
- 读 rect 后检查 `if(!r.width || !r.height) return;`，避免用 0 坐标。

#### canvas demo 必须等容器尺寸 > 0 再首绘（2026-11-11 实测）

工作台的卡片 / 弹窗 iframe **可能先以 0 尺寸创建**（懒加载、FLIP 过渡期间）。此时 `cv.clientWidth` 是 0，画布会被设成 `0×0`，之后**不会自愈**——表现为「卡片或弹窗一片空白，只剩左上角标签」，控制台却不报错。

- 启动写成「等尺寸就绪再首绘」：
  ```js
  var started = false;
  function boot(tries){
    tries = tries || 0;
    if ((cv.clientWidth < 8 || cv.clientHeight < 8) && tries < 80){   // 80×120ms ≈ 9.6s
      setTimeout(function(){ boot(tries + 1); }, 120); return;
    }
    build(); draw();
    if (!started && !reduced()){ started = true; raf = requestAnimationFrame(tick); }
  }
  boot();
  ```
- **别用 `cv.clientWidth || window.innerWidth` 兜底**：iframe 未布局时两者都可能是 0，兜底只会把 0 写成画布尺寸，看起来像「画了但看不见」。
- **rAF 循环也要推迟到就绪之后再启动**，否则 tick 在 W=0 时先跑一轮。
- 判断影响面：每帧全量重算的 demo（等高线）能自愈；**「预渲染一次 + 局部更新」的（字符艺术、半调网点）会永久空白**——后者尤其要加这个守卫。
- 验收要真的在**工作台页面**里点开卡片和弹窗看，自建验收页（iframe 一加载就有正确尺寸）会掩盖这个问题。

### 9. 文案与提示行
- **操作提示不写在 demo 里**：写进设计的 `hint` 字段，由页面统一渲染在演示区外面。
  demoHtml 里不要出现 `.hint` 元素或定位在底部的提示行——它们必然和演示内容重叠，怎么调都会别扭。
- hint 用中文、写操作说明（「点击『产品』展开」「按住拖动，松手落位」），不要承诺自动演示。
- 不要中英混杂（`shimmer 1.4s linear infinite` 写成「高光每 1.4 秒扫一轮」）。
- 时间单位用「秒」，不用 `ms`。

### 10. 交互与无障碍
- 点击用 `addEventListener`，不要 `onclick=` 内联。
- 有状态的控件加 `aria-expanded` / `aria-selected` 等；Esc 关闭按需支持。

#### 焦点和滚动都不要把父页面带走（实测被用户反馈）

demo 跑在 367×176 的卡片 iframe 里，自动播时会反复调 `focus()` 和 `scrollIntoView()`。**两者都会跨框架把父页面滚到这张卡片** —— 用户滚到设计库页面底部看卡片，几秒后整页被拽回顶部。

- `focus()` 一律带 `preventScroll`：`el.focus({ preventScroll: true })`；键盘导航移焦、关弹层还焦点也一样。
- **不要在 demo 里用 `scrollIntoView()`**。iframe 内的 `scrollIntoView` 会把「所有祖先框架」滚进来，包括外层设计库页面。要「滚到某一项」就自己算容器 `scrollTop`：
  ```js
  var r = item.getBoundingClientRect(), lr = box.getBoundingClientRect();
  if (r.top < lr.top) box.scrollTop -= (lr.top - r.top);
  else if (r.bottom > lr.bottom) box.scrollTop += (r.bottom - lr.bottom);
  ```
- 不要靠 try/catch 的 fallback 再裸 focus 一次 —— fallback 分支一样会滚。
- 机检会抓：有 `.focus(` 但整份没有 `preventScroll` → 失败；有 `.scrollIntoView(` → 失败。

#### 提示词必须自包含

`prompt` 的用途是「**把这串文字单独复制到别处，那边的 AI 也能照做**」—— 不能预设对方读过本规范、见过本库的 demo、或者手里有「统一模板」。

所以 prompt 里：

- **不要写**「按《设计规范》…」「见统一模板那节」「参考本库的其他设计」这类引用
- 色值、尺寸、动画参数、交互细节都要**直接写进 prompt**
- 需要复用某个模式时，把那个模式的**关键参数抄进来**，而不是引用

例外：**展示型设计**（配色方案这类）不需要做到「复刻色卡」—— 色卡本身不是真实使用场景。它们的 prompt 要能指导「用这套配色做界面」：色值表 + 每个色在真实组件里的角色 + 分层方式 + 氛围场景 + 本套特有的坑。

### 11. 动效实现的硬坑（2026-11 实测）

- **`<svg><text>` 没有 `getTotalLength()`**：SVGTextElement 不是 SVGGeometryElement，也不吃 `pathLength`，所以文字**不能**直接做 stroke-dash 书写动画（设了 dasharray 只会整块显示或整块消失）。要描文字必须先把字形转成 `<path>`——用 fontTools 的 `SVGPathPen` 提字形，一个汉字约 500 字符路径，直接内联进 demo 完全可接受。
- **WAAPI keyframe 的属性名必须 camelCase**：`el.animate([{strokeDashoffset: L}], …)` 有效，而 `{'stroke-dashoffset': L}` **不报错也不生效**——动画看起来完全没跑，computed 值停在初始值。同理 `strokeOpacity` / `fillOpacity`。style 值用无单位数值最稳，别拼 `px`。
- **每帧写 `transform` 的元素不要同时有 `transform` 的 CSS transition**：两个控制源会打架（形变停滞或抖动）。只给 `border-color` / `box-shadow` / `filter` 留 transition。
- **`clip-path` 会把按钮和 `box-shadow` 一起裁掉**：用 `clip-path` 做异形 / 揭角时，落在裁剪范围外的自定义元素（关闭按钮、悬浮工具条）和阴影都会消失。要外露的元素放到 `clip-path` 容器的**外层**，或改用 `mask`。
- **多个 SVG 的内联 `id` 是全局的，会互相覆盖**：渐变 / 滤镜 / `clipPath` 的 id 同名时全部引用到第一个。每个 SVG 的 id 加自己的前缀（`fan-grad` / `helix-grad`），别都用 `#grad`。
- **程序化 click 会误触发「点击切换状态」的 demo**（2026-11-11 实测）：卡片预览里如果有脚本派发的合成 click，翻转/展开类 demo 会自己动起来。在 click 监听器开头加 `if (e.isTrusted === false) return;` —— 真实用户点击的 `isTrusted` 恒为 `true`，不受影响。任何「点一下换状态」的 demo 都建议加这一行。
- **3D 正反面别只靠 `backface-visibility`**：无头合成器在 `rotateY(-22°)` 等中间角度可能画出背面。做法是按归一化角度判断，`90°–270°` 显式切 `visibility:hidden/visible`，`backface-visibility` 只当兜底。
- **`<span>` 放进普通 `<button>` 里仍是 inline**，设 width/height 无效、容器会塌成 0。放 grid/flex 布局里的 `<button>` 子项会被自动 blockify，所以这个问题只在普通流布局里暴露——要显式 `display:block`。

### 12. 状态标注和浮条要占自己的位置（2026-11 实测）

- **淡出整行会连状态标签一起淡掉**：给 `.item{opacity:.36}` 标「旧结果」时，标签只剩 36% 不透明，等于没标。只淡化内容子元素（`.item[data-stale] .content{opacity:.42}`），标签保持满不透明。
- **贴底的浮条必须让出高度**：撤销条 / 操作条用 `position:absolute` 贴底时，容器要常驻 `padding-bottom:42px` 左右，否则一定盖住底部主操作按钮。这段留白要一次算进 176px 的高度预算。

### 13. 跟手交互（拖动 / 手势）的实现范式（2026-11 实测）

- **统一用 Pointer Events**：`pointerdown` 记录起点 → `setPointerCapture(e.pointerId)`（拖出元素后仍能收到事件）→ `pointermove` 更新 → `pointerup` 收尾并 `releasePointerCapture`。鼠标和触屏一套代码。
- **`pointerdown` 时关掉选择与原生手势**：不加 `user-select:none`，拖动会把页面文字一起选中（图表拖出灰块、「滑动删除」把行文本刷蓝）；不加 `touch-action:none`，浏览器原生滚动会抢走手势。两者都要给到被拖元素或 `html` 上。
- **拖动过程每帧直接写 `transform`**（rAF 里写），**不要**用 CSS transition 去追赶指针；松手后的吸附 / 回弹才用缓动或弹簧。这是「跟手」和「卡顿」的分界。
- **方向锁定**：`pointermove` 累计位移，超过 6–8px 阈值后才判定主轴（横向 → 自己处理，纵向 → 放给页面滚动），锁定后不再来回抖。
- **取消要从当前状态接续**：`pointercancel`、反向拖动、快速重复都从**当前可见位置**继续，不能跳回起点再播一遍动画。

### 配色方案：统一模板

所有配色方案设计**套同一份模板**，只靠 CSS 变量换色；特殊展示通过 `data-style` 切换，**不改 DOM 结构**。

**结构（367×176 卡片里三块都要同时可见）**

1. `.head`：配色方案名 + 右上角风格标签胶囊（如「纯白·近黑·无彩色」）
2. `.grid`：2 行 × 4 列色板，每块 = 色条 + 名称 + **大写色值**
   第一行：背景 / 表面 / 主要文字 / 次要文字；第二行：主色 / 成功 / 警告 / 危险
3. `.demo`：组件示例行 —— 小卡片（标题 + 一行说明）+ 主按钮 + 次按钮 + 徽标；需要时把其中一块换成该套的「特殊展示」

**变量**：18 个 CSS 变量控制整套外观（`--bg --surface --text --dim --brand --ok --ok-on --warn --bad --on-brand --line --line-strong --tag-bg --mini-bg --ok-bg --ok-line --shadow --radius`）。`--ok` 是色板展示色，`--ok-on` 是成功徽标上的文字色，两者别混。

**固定色 vs 跟随主题**

- 固定色方案：`:root` 直接写 hex（配色方案本来就该写死），prompt 里注明「这是固定色板，不跟 `--ui-*` 走」
- 「跟随主题」：`:root` 全部读 `var(--ui-*)`、派生 tint 用 `color-mix` 算，色板色值运行时用 `getComputedStyle` 读 —— 换主题自动变

**特殊展示**：写在模板同一份 CSS 里，按 `[data-style="xxx"]` 命中，每份只命中自己那条。例：玻璃卡（背后垫彩色圆斑，纯色底上 blur 看不出来）、纯黑实心按钮、霓虹发光、柔边卡、渐变按钮。

**新增一套配色** = 复制模板 + 换变量 + 改 `data-style` + 改标题与色值表。**不要在单份里改结构、改圆角、改尺寸** —— 用户会把它看成 bug（圆角单独改过，被当成不一致打回）。

**套数会继续增加**：prompt 里不要写「七套」「六套」这类数量描述。

**色块可点击复制**：色块用 `<button>`（`aria-label` + `:focus-visible`），复制走三层兜底 —— `document.execCommand('copy')` → `navigator.clipboard` → 选中文本（设计库卡片是 `sandbox="allow-scripts"` 的 iframe，clipboard API 会被拒，只用它必然永远失败）。

#### 对勾和状态图标用 SVG，不用字符

`✓` `✔` 这类字符由字体渲染：带弧度、跨平台字形不同、尺寸和垂直对齐也不可控（放进圆形节点、小角标、9px 图标里容易歪）。库里前后有 9 处字符对勾，全换成了同一条直线折线：

```html
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.2 4.1 8.8-9.6"/></svg>
```
```css
svg{display:block;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
```

- 颜色用 `currentColor`，跟着父级 `color`（`--ui-success` / `--ui-bg`）走。
- 尺寸按场景给：进度节点 14px、角标 10–12px、大图标 36px。
- CSS 里的 `content:"✓"` 同样要换（改成 HTML 放 SVG 元素，或用 CSS mask + `background:currentColor`）。
- 机检会抓：出现 `✓ ✔ √ ☑` 字符直接报失败。

#### 表单校验的时机（实测被用户打回过）

行内校验**只在点「提交」时**触发，失焦和输入过程中不要判错：

- 失焦即校验 = 用户切一下字段就被打叉，几乎没法编辑；
- 边输入边报错 = 每敲一个字红一次，很吵；
- 正确做法：点提交时校验；**已经报错之后**，输入内容变合法就即时清掉红框（不必再点提交），但要报新的错仍要等下一次提交；
- 错误反馈以「边框变 danger 色 + 提示行红字」为主，抖动幅度 ≤2px / 0.18 秒。4–5px 的大幅抖动连着触发会像整个页面在抖。
- JS 程序赋值 `input.value` 不会触发 `input` 事件，演示里要手动 `dispatchEvent(new Event('input'))`。

## 二、提交前自检

- [ ] 卡片预览（176px 高）里内容完整，没有元素被裁切
- [ ] 弹窗里交互正常，没有被自动播放顶掉
- [ ] 浅色 / 深色 / 纸质三套主题下都看得清（没有写死深色底）
- [ ] 点击类演示有光标移动 + 按下反馈；移动类演示是连续动画
- [ ] 一轮演示结束光标隐藏，下一轮正常开始
- [ ] 没有控制台报错

## 三、summary 只写效果，不写实现（用户明确要求，2026-11-14）

弹窗右上角那段 `summary` 是给用户「一眼看这是什么效果」的，不是技术说明。
**实现细节（用什么 CSS 属性、什么动画函数、什么参数）全部只放 prompt，summary 里一个字都别写。**

- ✅ 好：「纯 CSS 画出的 hero 背景，五种图案一键切换：光晕、网格线、圆点、同心圆、星空，深蓝底配白色细线，不用一张图片。」
- ❌ 差：「……核心技巧是渐变本身就是一张图片、background-size 把图切成格子重复、两个 color stop 放在同一位置形成 hard stop。」

判断标准：把 summary 念给一个不懂前端的人听，他能想象出画面；出现了 `background-size`、`conic-gradient`、`stroke-dashoffset` 这类词就是错的。
长度控制在 60–100 字左右（上限 300 是硬限制，不是目标长度）。

## 四、使用场景（usage / caution，尽量写）

每项设计**尽量**写清「什么时候用」和「什么时候别用」，避免 AI 在项目里照搬不合适的方案。
不是必填（工具不会拦），但能写就写；拿不准就先空着，别硬编。

- `usage`（适用场景）：1–2 句，**不超过 120 字**，具体到「什么页面 / 什么数据条件 / 什么端」。
  例：「顶部导航的多级入口，选项 3–8 个。」
- `caution`（不适用场景）：1–2 句，**不超过 120 字**，写清限制和替代方案。
  例：「选项超过 12 个改用 mega menu；移动端改用抽屉。」
- `hint`（操作提示）：**不超过 80 字**，页面渲染在演示区外面，demo 里不要写提示行。

> 限长是为了让弹窗右侧的布局稳定：场景说明文字一多，右侧就要滚动，按钮也会被挤出可视区。

写的时候自问：

1. **需要什么数据条件？** 例如：带百分比的进度动画只适用于能拿到进度的任务（上传/下载/安装）；
   拿不到进度就用不确定态 spinner 或骨架屏，不能假装有进度。
2. **什么屏幕 / 输入方式？** hover 类只在桌面；拖拽在移动端要长按；折叠侧栏在手机上要换抽屉。
3. **数量上限？** tab 3–7 个、下拉 3–8 项、拖拽列表 >20 张就别用。
4. **动效偏好？** 有动画的设计要说明 `prefers-reduced-motion` 下怎么降级。
5. **什么时候必须换别的方案？** 写清替代品（Toast / 弹窗 / 骨架屏 / 抽屉…）。

`ui_design` 的 `get` 会同时返回 usage / caution；新建和修改时也会一起写入。

## 五、引用其他设计（related，尽量做）

一项设计经常要说「这种情况换别的方案」——提到别的设计时，**用「」写它的完整设计名**，并把名字登记到 `related` 字段：

```
summary / usage / caution：3–6 步的线性流程用横向「节点进度条」更省空间；纯事件记录用「时间线」，不是它。
related: ["节点进度条", "时间线"]
```

**为什么必须登记**：AI 检索是模糊匹配，可能搜偏；`get` 会把 related 里的设计连同对方的 tag 和一句话说明一起返回，AI 读到时能顺着再做一次确认——这是「搜错时」的兜底。

- 名字必须和库里**完全一致**（含括号、空格，例如「全屏加载动画（无进度）」别简写成「全屏加载动画」）。
- **允许分两次添加**：先写引用、后补被引用的设计。`validate.mjs` 对「引用的设计还不存在」只报警告、不阻断。
- 新建/修改时如果正文引用了已有设计，**同一次 create/update 里就把 related 补上**，别留到以后。
- 改名时记得同步引用：`update` 改名会提示有哪些设计还用旧名引用着你。
- 正文提到的设计名如果没登记，`validate` 会警告——「正文写了」就等于「related 里要有」。
- demoHtml 里的「」是界面文案（按钮文字、状态文字），**不算引用**，不用登记。
- 最多 8 个；只登记真正相关、可能替代/对比的，不要把同 tag 的设计全塞进来。

## 六、tag 怎么标

tag 是检索维度（打分权重仅次于名字和别名）——**标错比不标更糟**，会把不该用的设计推给 AI。

**现有 26 个 tag（不要自造）**

| tag | 用在什么上 |
|---|---|
| 交互 | 用户操作（点击/输入/悬停/选中）触发的反馈与状态变化 |
| 动画 | 有明确动效过程（位移/缩放/透明度/旋转，带时间或缓动参数） |
| 布局 | 页面或容器的空间排布（分区、栅格、位置关系） |
| 表单 | 输入、校验、提交、上传 |
| 提示 | 告知状态/错误/建议（toast、banner、错误页、气泡） |
| 导航 | 在页面/层级/内容之间移动（导航栏、面包屑、目录、步骤条） |
| 展开 | **自带**收起/展开态（下拉、手风琴、抽屉、展开面板） |
| 弹窗 | 浮层覆盖（模态/非模态、对话框、菜单、面板） |
| 拖拽 | 按住移动（拖拽排序、调整尺寸、拖拽放置） |
| 数据 | 数据展示与可视化（图表、表格、对比视图） |
| 加载 | 加载过程的表现（骨架屏、占位、下拉刷新） |
| 切换 | 两种状态/视图之间的转换（视图/主题/标签切换） |
| 配色方案 | 一整套颜色 token |
| 进度 | 显示完成的百分比/步骤（进度条、步骤条、环形进度） |
| 选择 | 从选项里选（下拉、单选、多选、级联、日期选择） |
| 遮罩 | 半透明覆盖层（灯箱背板、抽屉背板、加载遮罩） |
| 对话 | AI 对话/消息结构（气泡、流式输出、消息操作、回答上的折叠卡） |
| 层级 | 上下层/嵌套关系（树形、层级图、引用角标） |
| 按钮 | 按钮本身的设计（按钮组、悬浮按钮、加载按钮） |
| 媒体 | 图片/视频/音频的展示或操作 |
| 搜索 | 查找内容（搜索框、自动补全、命令面板） |
| 目录 | 内容索引（锚点目录、侧边栏内容导航） |
| 日期 | 日期/时间的选择与展示 |
| 分页 | 翻页 |
| 筛选 | 过滤条件 |
| 评分 | 打分/评价 |

**标注规则**

1. 依据只看 `summary` / `usage` / `caution`（`hint` 里的点击行为不算依据，否则展示型设计会被误标成「交互」）。
2. 一项 **2–3 个**，最多 4 个；只有 1 个 tag 通常说明漏标——纯配色、纯动效这类真单维度除外。
3. 「交互」「动画」「布局」是通用维度，**不凑数**：能换成更具体的（拖拽 / 切换 / 展开 / 提示）就换。
4. 「对话」只给聊天消息结构。AI 相关的建议卡、调研卡不算。
5. 「展开」只在设计**自带**收起/展开态时给，外面套个触发按钮不算。
6. 「遮罩」只给半透明覆盖层；玻璃面、裁剪分界都不是。
7. 「导航」只给页面/层级/内容之间的移动；轮播、吸顶标题、状态条都不算。
8. 需要新 tag 时**先提出来讨论**，别自己造——自造 tag 会让筛选栏变碎，也让别的设计无法对齐。

## 七、提示词（prompt）怎么写

`ui_design` 的 `prompt` 是给 AI 复现这套设计用的，写「结构 / 动画参数 / 交互 / 无障碍 / 坑 / 配色变量」，例如：

```
【下拉导航菜单】目标：点击「产品」展开二级面板……
1) 结构：nav > .item > button + .panel，.item 用 position:relative
2) 动画：panel 默认 opacity:0; translateY(-6px) scale(.98)，打开态归位，transition .18s
3) 交互：点击 toggle、点击外部关闭、Esc 关闭
4) 无障碍：aria-haspopup / aria-expanded
5) 坑：不要用 display:none 切换
6) 配色：只用 --ui-* 变量
7) 自动演示：包在 !window.__uiInteractive 里
8) 使用场景：适用……；不适用……（写进 usage / caution 字段）
```

## 八、自用检查（dogfood）

知识库页面本身用到的交互模式（分页导航、标签页、弹窗、加载态、空状态…）**必须先到库里搜一遍**：

- 库里有 → 按那项设计实现（照它的样式、参数、交互、无障碍），不要自己另写一套；
- 库里没有 → 自己写；写的过程中如果觉得这套模式值得复用，按本规范补一项进库。

理由：库里的设计过了验收，页面自写容易出现「同一套东西两副面孔」；页面自己的实际使用也是设计质量的第一道检验——页面都不用它，说明它可能不好用或没被理解。

> 反面案例：分页条曾经手写了「上一页 / 第 N/M 页 / 下一页」，而库里明明有「分页导航」那项（页码窗口跟随当前页 + 当前页高亮）。

## 九、素材与来源（版权风险）

这个库的设计常参考前端讲解视频、同类网页、开源库。**参考「效果和思路」是安全的，照搬「具体表达」不是。** 写 demo 前先过一遍：

### 什么是安全的

- **通用交互模式**：弹窗、加载转圈、骨架屏、下拉、Toast、分页……所有人都这么实现，属于功能层面，不受版权保护；
- **参考实现思路**：比如「用裁剪 + 旋转做进度环」「用 bigram 做模糊匹配」，自己重新写代码；
- **通用视觉风格**：毛玻璃、渐变、圆角卡片、品牌色变量。

### 什么有风险（别做）

1. **具体视觉资产**：demo 里不要用别人的图片、插画、图标集、字体、角色形象。只能用：自绘 SVG/CSS、CC0 素材、MIT/Apache 授权素材（并注明出处）。
2. **品牌复刻**：不要照着某个具体产品「描」出可识别的界面——独特布局、配色组合、图标风格、品牌 logo 都算。整体观感相似也会被认定侵权，不是只有逐像素复制才算。
3. **直接搬代码**：从 GPL/AGPL 项目抄函数 = 衍生作品，必须开源；MIT/Apache 项目抄代码要保留版权声明。最稳的做法是**只看效果、不抄实现**。

### 提交前自检（加进 demo 的素材逐项过）

- [ ] demo 里没有外部图片 / 网络图片，没有未授权字体（系统字体、自绘 SVG 除外）；
- [ ] 没有复刻可识别的品牌界面、logo、角色；
- [ ] 没有从 GPL/AGPL 项目直接复制代码；
- [ ] 如果参考了具体来源，在 `inspiration` 里写一句（链接或说明，可选但推荐）。

### 关于「只开源、不商用」

不商用能显著降低被追责的概率和赔偿风险，但**不等于零风险**：开源发布仍然构成「复制 + 发行」，版权方理论上仍可要求下架。所以素材授权这条，不管商不商用都按上面的清单走——反正成本很低。

