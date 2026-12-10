# Android 推送方案

## 结论

Android 不能只接 FCM：Google Play Services 在国内不可用，必须覆盖华为、小米、OPPO、vivo、荣耀等厂商通道，或接一个聚合推送服务。当前 Android 客户端的 `enablePush` 明确返回 `false`，`systemState.push=false`，避免在未配置推送时假装支持。

## 路线对比

| 方案 | 覆盖 | 成本 | 适用 |
| --- | --- | --- | --- |
| 极光 / 个推 / 友盟等聚合 | 一次接入覆盖主流厂商 | 第三方费用、审核、合规 | 推荐先做，最快可用 |
| 自接厂商 SDK | 华为 HMS、小米、OPPO、vivo、荣耀、魅族等 | 每个厂商单独申请账号、签名、审核、配额 | 量大或需要完全自控 |
| UnifiedPush / ntfy | 开源、可自建 | 用户需安装 distributor | 极客/自托管，不适合普通用户 |

## 客户端接口

建议在 `NativeFerry` 之外增加 provider 抽象，避免把厂商 SDK 写进 UI：

- `PushProvider.register(): token`
- `PushProvider.unregister()`
- 设备注册上报：`provider`、`token`、`brand`、`model`、`osVersion`、`appVersion`
- Android 13+ 先请求 `POST_NOTIFICATIONS`
- 通知 channel、点击深链、应用被 kill 后的通知处理
- 服务端按 provider 路由，失败时回退到仍可用的通道

## 服务端

`pokerex-cli` 需要：

1. 保存设备 token 与 provider；
2. 判断设备品牌/通道可用性；
3. 发送失败时切换通道；
4. 处理厂商回执与失效 token；
5. 与现有 APNs 推送共用事件模型。

## 实施步骤

1. owner 选定聚合服务或厂商 SDK；
2. 提供各平台 app key / secret / 签名信息；
3. 客户端接 provider + 通知权限 + 深链；
4. 服务端接 provider 路由；
5. 每个品牌至少一台真机验证，模拟器不代表厂商通道行为。

## 当前状态

本次 Android 移植不包含推送；其余核心功能见 PR 说明。推送应作为独立 PR，避免把未配置的厂商 SDK 和密钥带进主工程。
