# 业务模式

模式决定操作路径，设备决定布局。先按任务选模式，再按 [app.md](../app.md) 选页型。模式不规定具体客户的阈值、角色名称和审批级数。

| 模式 | 解决的事 | 状态 |
|---|---|---|
| [列表检索](list-search.md) | 从一批记录里找到并处理一条 | 可操作：[arrivals.html](../../assets/ui/examples/arrivals.html) |
| [批量操作](batch.md) | 多条记录做同一个动作 | 可操作：[arrivals.html](../../assets/ui/examples/arrivals.html) |
| [主子表录入](line-entry.md) | 单据头加多行明细 | 可操作：[requisition.html](../../assets/ui/examples/requisition.html) |
| [对象详情](object-detail.md) | 从列表看一条再返回 | 可操作：[arrivals.html](../../assets/ui/examples/arrivals.html) |
| [审批退回](approval-return.md) | 通过、退回、改完再提交 | 仅说明 |
| [连续扫码](scan.md) | PDA 逐件扫入，断网续传 | 可操作：[scan.html](../../assets/ui/examples/scan.html) |
| [点检处置](inspection.md) | Pad 逐项填写，处理异常 | 可操作：[inspection.html](../../assets/ui/examples/inspection.html) |
| [监控看板](board.md) | 大屏看进度，标出过期和缺数 | 可操作：[board.html](../../assets/ui/examples/board.html) |
| [失败恢复](failure-recovery.md) | 各模式共用的失败写法 | 仅说明 |
| [权限与空态](access-empty.md) | 五种没有内容的情况 | 可操作：[arrivals.html](../../assets/ui/examples/arrivals.html) |

「可操作」的有示例页和自动用例，场景登记在 [scenes.json](../../assets/ui/qa/scenes.json)。「仅说明」的还没有用例，照着做时要自己验证。

## 用法

1. 读选中的一篇，核对「不适用」。
2. 照示例页写。状态、失败和恢复三节逐条落实。
3. 产品的用例照「用例」一节写，换成自己的数据和角色。
4. 一页用到两种模式时，两篇都读。提示和焦点的写法以[失败恢复](failure-recovery.md)为准。

## 运行

```bash
cd <规范>/assets/ui
npm run test:scenes                          # 全部场景，Chromium 和 WebKit
node qa/scenes.mjs --only S3-PC --browser chromium
```

用例用模拟的触屏和窗口。真机、扫码枪和现场距离要另外验证。
