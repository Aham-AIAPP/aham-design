# 多方案对比

重要页面出 3 个方案，对应 [9-验收.md](../../assets/ui/rules/9-验收.md) 9.6 第 3 条。示例页见 [variants.html](../../assets/ui/examples/variants.html)。

## 方案的差别

只改颜色、字号和间距时，用[视觉实验](visual.md)。小修不出三个方案，只交改前改后两张截图。

三个方案要在页面结构上不同：第一眼看到的内容、操作的次序、一屏处理的条数，至少两项不同。只换颜色、间距、圆角或卡片样式，算同一个方案。

先各写一句话，说明使用者怎样完成任务。两句话能互换时，重想其中一个。

## 步骤

1. 三个方案读同一份数据，操作写同一份状态。切换方案后已处理的结果保留。
2. 用 [variant-bar.mjs](../../assets/ui/qa/variant-bar.mjs) 切换，一次只显示一个方案。← → 换方案，D 换数据，N 打开取舍说明。
3. 每个方案写首要信息、操作步骤、适合的情况和代价。代价写具体，例如「手机上要横向滚动」。
4. 三个方案都通过[极端数据检查](stress.md)后再给用户看。
5. 给出推荐的方案和理由，由用户选定。用户可以组合几个方案的做法。
6. 选定后删除其余方案和切换条，再写正式代码。切换条不进产品。

## 接入

```html
<script type="module">
  import { initVariantBar } from './qa/variant-bar.mjs';
  initVariantBar({
    root: document.querySelector('.aham-workbench'),
    variants: [{ id: 'a', label: '分组列表', fits: '适合的情况', cost: '代价' }],
    datasets: [{ id: 'normal', label: '正常' }, { id: 'stress', label: '极端' }, { id: 'empty', label: '空' }],
    onChange: ({ variant, data }) => render(variant, data),
  });
</script>
```

`variant-bar.mjs` 从上一级目录读 `aham.js`，两个文件的相对位置要保持不变。

## 完成条件

- 三句话的完成方式互不相同。
- 三个方案都能把任务做完，没有只能看的假按钮。
- 键盘能切换方案和数据，浅色和深色都看过。
