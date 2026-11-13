# Contributing to Context Anchor / 贡献指南

[English](#english) | [简体中文](#简体中文)

---

## English

Contributions are welcome! Please keep the plugin **zero-dependency** (Node.js standard library only) so it runs out of the box on macOS, Linux, and Windows without `npm install`.

1. Fork and clone the repository.
2. Make your changes under `scripts/`, `skills/`, `rules/`, or docs.
3. Run the test suite:
   ```bash
   npm test
   ```
4. If you have the Antigravity CLI (`agy`) installed, validate the plugin manifest:
   ```bash
   agy plugin validate --strict .
   ```
5. Open a Pull Request describing the motivation and behavior.

---

## 简体中文

欢迎提交 Issue 和 Pull Request！为了保证插件开箱即用，请保持**零第三方依赖**（仅使用 Node.js 标准库），确保在 macOS、Linux、Windows 上无需 `npm install` 即可直接运行。

1. Fork 并克隆仓库。
2. 修改 `scripts/`、`skills/`、`rules/` 或文档内容。
3. 运行测试套件：
   ```bash
   npm test
   ```
4. 若本地安装了 Antigravity CLI（`agy`），建议校验插件配置：
   ```bash
   agy plugin validate --strict .
   ```
5. 提交 Pull Request 并说明改动动机与验证情况。
