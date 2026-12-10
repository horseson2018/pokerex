# Pokerex

[English](README.md)

**Pokerex** 是面向 **Mac Rex** 的 iPhone 移动端伴侣应用，通过双向 TLS（局域网直连或中继）让你在手机上流畅查看与操作 Mac 本机的终端及 AI 编程代理（**Codex**、**Claude Code**、**agy**）。

> **Mac 端配套 CLI** 位于独立仓库 **[horseson2018/pokerex-cli](https://github.com/horseson2018/pokerex-cli)**。

## 快速开始

1. 在 Mac 上安装并启动配套 CLI。

   ```bash
   git clone https://github.com/horseson2018/pokerex-cli.git
   cd pokerex-cli && npm install && npm link
   pokerex start && pokerex pair
   ```

2. 在本仓库安装 iOS App 的依赖。

   ```bash
   npm install && (cd ios && pod install)
   ```

   使用 Xcode 打开 `ios/PaneFerryRN.xcworkspace`，选择签名 Team 与你的 iPhone 编译安装即可。

## 验证

```bash
npm test              # TypeScript、ESLint（零警告）、Prettier、历史、发件箱、逻辑与 Jest 回归
npm run check:logic   # 仅纯逻辑 node:test，最快
npm run format        # 自动修复 App.tsx、src、specs 的格式
```
