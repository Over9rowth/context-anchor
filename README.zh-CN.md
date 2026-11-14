<p align="center">
  <img src="./assets/logo.svg" alt="Context Anchor Logo" width="96" height="96" />
</p>

<h1 align="center">Context Anchor</h1>

<p align="center">
  <strong>让正在运行的 Antigravity 智能体自己选择、整理并保留关键上下文，抵御上下文压缩带来的信息丢失。</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="./package.json"><img src="https://img.shields.io/badge/零第三方依赖-Node.js%20标准库-yellow.svg" alt="Zero Dependencies" /></a>
  <a href="https://github.com/Over9rowth"><img src="https://img.shields.io/badge/Author-Over9rowth-purple.svg" alt="Author: Over9rowth" /></a>
  <a href="https://github.com/Over9rowth"><img src="https://img.shields.io/badge/%E7%87%A7%E4%BA%BA%E8%AE%A1%E5%88%92-Suiren%20Plan-f59e0b.svg" alt="燧人计划" /></a>
</p>

<p align="center">
  <a href="https://github.com/Over9rowth">
    <img src="./assets/suiren-badge.svg" alt="OVER9ROWTH · 燧人计划" width="420" />
  </a>
</p>

<p align="center">
  <a href="./README.md">English</a> | 简体中文
</p>

---

## 为什么需要 Context Anchor？

在长对话进行复杂编码、重构或排查 Bug 时，上下文达到阈值后会触发自动压缩。通用摘要压缩往往会丢失精确文件路径、用户硬性约束、已排除的错误方案以及当前任务进度。

目前 Antigravity 并未暴露 `PreCompact` 生命周期钩子，也不支持插件直接改写内置压缩 Prompt。**Context Anchor** 在 Antigravity 原生插件体系内通过以下组合机制解决这一痛点：

1. **智能体自主选材（MCP 工具集）**：为运行中的 AI 提供 `pin_context`、`unpin_context`、`list_pinned_context`、`get_pinned_context`、`replace_session_anchors` 工具，由**智能体自己判断**哪些信息必须保留。
2. **主动预警与压缩后自动恢复（Lifecycle Hooks）**：`PreInvocation` 钩子实时监听 `transcript.jsonl` 中的 token 变化，在临近压缩前提醒 AI 主动沉淀上下文；一旦检测到上下文压缩/骤降，自动按优先级将锚点无损注回会话。
3. **常驻策略规则 + `/context-anchor` 技能**：约束 AI 只保存高信噪比结论与精确指针（不贴大段日志或源码），同时支持你随时输入 `/context-anchor` 手动整理。
4. **零第三方依赖**：纯 Node.js（`>= 18`）标准库实现，无需 `npm install`，开箱兼容 Windows / macOS / Linux。

---

## 工作原理

```mermaid
flowchart LR
    A[SessionStart / PreInvocation Hook] -->|注册 session_id 并读取 transcript.jsonl 尾部| B{Token 状态检查}
    B -->|Tokens >= 80k| C[注入压缩前沉淀提醒]
    C -->|智能体自主筛选关键上下文| D[MCP: pin_context / replace_session_anchors]
    D -->|原子写入 JSON| E[(Session & Workspace 锚点存储)]
    B -->|Token 骤降 >= 35% 或步数重置| F[检测到上下文压缩]
    E -->|按优先级排序: critical > high > normal| F
    F -->|注入 systemMessage| G[智能体无损恢复关键记忆继续执行]
```

---

## 核心组件与功能

### 1. MCP 服务（`anchors` -> `context-anchor_anchors`）

| 工具名称 | 用途说明 |
| :--- | :--- |
| `pin_context` | 保存或原地更新锚点，支持优先级（`critical` / `high` / `normal`）与作用域（`session` / `workspace`）。 |
| `unpin_context` | 按 `anchor_id`、`title` 或 `clear_all` 移除已完成或过期的锚点，保持精简。 |
| `list_pinned_context` | 列出当前所有锚点及其优先级、分类与估算 token 占用。 |
| `get_pinned_context` | 按需拉取格式化后的锚点摘要包。 |
| `replace_session_anchors` | 原子化整理、去重并整体替换当前会话锚点，适合在压缩前做一次精炼收口。 |

**支持的分类（`category`）：** `decision`（架构决策）、`constraint`（用户约束）、`state`（当前状态）、`file_map`（文件/符号指针）、`pitfall`（避坑/已排除方案）、`task`（待办进度）。  
**支持的作用域（`scope`）：**
- `session`（默认）：仅限当前对话 `conversationId`。
- `workspace`：在同一工作区的所有对话间持久化共享。

### 2. 生命周期钩子（`hooks.json`）

- **`SessionStart`**：注册活跃会话 `conversationId`、注入 `session_id`，并在存在工作区级锚点时立即恢复。
- **`PreInvocation`**：仅读取 `transcript.jsonl` 末尾 128 KB（大历史下依然毫秒级响应）：
  - 当 prompt tokens 达到 `80k`（及之后每增长 `40k`）时注入提醒，促成压缩前主动选材。
  - 当检测到压缩/`CHECKPOINT` 步骤、步骤数回退或 prompt tokens 骤降 `>= 35%`（且降幅 `>= 10k`）时，自动忽略压缩前旧 `PLANNER_RESPONSE` 的残留 token 读数以避免 `CHECKPOINT` 后二次误触发，并按 `critical -> high -> normal` 优先级与字符预算注入锚点及「压缩后先回顾核心上下文」指令。
- **`Stop`**：记录会话更新时间，不阻塞正常结束。

### 3. CLI 兜底脚本（`scripts/cli.mjs`）

用于终端调试，或在插件安装前就已开启的旧会话中手动管理锚点：

```bash
node ./scripts/cli.mjs pin --title "接口约束" --content "保持 v1 返回结构兼容" --priority critical --category constraint
node ./scripts/cli.mjs list
node ./scripts/cli.mjs get
node ./scripts/cli.mjs unpin --title "接口约束"
```

---

## 安装方式

### 方式一：通过 Antigravity CLI（`agy`）安装

```bash
agy plugin install https://github.com/Over9rowth/context-anchor
```

### 方式二：手动克隆到全局插件目录（Antigravity App / IDE / CLI 通用）

- **macOS / Linux：**
  ```bash
  git clone https://github.com/Over9rowth/context-anchor.git ~/.gemini/config/plugins/context-anchor
  ```
- **Windows (PowerShell)：**
  ```powershell
  git clone https://github.com/Over9rowth/context-anchor.git "$env:USERPROFILE\.gemini\config\plugins\context-anchor"
  ```

> **提示：** 安装完成后请**新开一个对话**，以便客户端将 `context-anchor_anchors` 的 MCP 工具列表完整挂载到会话中。

---

## 使用方法

- **自动模式**：正常对话即可。常驻规则 `rules/AGENTS.md` 与 `PreInvocation` 钩子会引导 AI 主动保存重要信息，在压缩后自动无损恢复并在恢复后的首条回复中简要回顾核心上下文。
- **推荐的 `/context-anchor` -> `/compact` 联动流程**：
  1. 在输入框执行 `/context-anchor`，让 AI 整理、去重并保存关键上下文锚点，并在收尾时提示你触发 `/compact`。
  2. 在聊天框输入 `/compact` 完成窗口压缩*（说明：Antigravity 安全边界限定斜杠命令只能由用户在聊天框触发，插件或智能体无法代为自动执行 `/compact`）*。
  3. 压缩完成后发送任意简短指令（如 `继续` 或 `回顾上下文`），`context-anchor` 会自动注入核心锚点并引导 AI 先回顾确认核心上下文再继续工作。
- **自然语言指令**：直接告诉 AI，例如：*“用 `pin_context` 把目前的关键约束、改过的文件和下一步计划保存下来。”*

---

## 可选环境变量配置

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CONTEXT_ANCHOR_NUDGE_START_TOKENS` | `80000` | 首次触发“压缩前整理提醒”的 token 阈值。 |
| `CONTEXT_ANCHOR_NUDGE_INTERVAL_TOKENS` | `40000` | 每次提醒后，再次提醒所需的 token 增量间隔。 |
| `CONTEXT_ANCHOR_DROP_RATIO` | `0.65` | 判定上下文压缩的比例阈值（`当前 <= 之前 * 比例`）。 |
| `CONTEXT_ANCHOR_MAX_INJECT_CHARS` | `14000` | 压缩恢复时自动注入文本的最大字符预算。 |
| `CONTEXT_ANCHOR_POST_COMPACT_RECAP` | `true` | 检测到压缩恢复时，是否在注入提示中要求 AI 在首条回复开头简要回顾核心上下文（设为 `false` 或 `0` 关闭）。 |
| `CONTEXT_ANCHOR_DATA_DIR` | `$PLUGIN_DATA` 或 `~/.gemini/antigravity/plugin-data/context-anchor` | 自定义锚点 JSON 存储目录。 |

---

## 本地开发与测试

需要 Node.js `>= 18.0.0`，无需安装任何依赖：

```bash
npm test
# 或
node --test ./scripts/test.mjs
```

---

## 开源协议

[MIT](./LICENSE)
