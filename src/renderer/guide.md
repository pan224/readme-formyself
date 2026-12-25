# Cinnabar 快速上手 Quick Start

[toc]

## 边写边看

输入 Markdown，它会立刻变成排版后的样子。把光标移进 **加粗**、*斜体*、~~删除线~~、`代码` 或 [链接](https://commonmark.org)，就能看到并修改它的源码。

Type Markdown and it renders in place. Move the caret into a styled span to edit its source. Press `Ctrl+/` for source mode.

## 块元素

输入 `# ` 开始标题，`- ` 开始列表，`> ` 开始引用。

- 无序列表
  - 按 Tab 缩进，Shift+Tab 减少缩进
- 另一项

1. 有序列表
2. 自动编号

- [x] 已完成的任务
- [ ] 点击方框切换状态

> 引用可以嵌套。
>
> > 第二层。

> [!TIP]
> 按 `F8` 进入专注模式，按 `F9` 进入打字机模式。

## 代码

输入 ` ```js ` 后按 Enter。

```js
function greet(name) {
  return `你好，${name}!` // comment
}
```

## 表格

输入 `| 名称 | 数量 |` 后按 Enter，或按 `Ctrl+T`。用 Tab 移动到下一格，`Ctrl+Enter` 在下方插入行，拖动边缘的手柄可移动行列。

| 功能     | 快捷键       | 说明       |
| :------- | :----------: | ---------: |
| 侧边栏   | Ctrl+Shift+L | 文件与大纲 |
| 工具箱   | Ctrl+Shift+B | 格式与图片 |
| 快速打开 | Ctrl+P       | 模糊搜索   |
| 切换标签 | Ctrl+Tab     | 关闭用 Ctrl+W |
| 查找     | Ctrl+F       | 支持正则   |

## 公式与图表

行内公式 $e^{i\pi} + 1 = 0$，公式块输入 `$$` 后按 Enter：

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi} \label{eq:gauss}
$$

公式里写 `\label{eq:gauss}` 就有了编号，正文里写 `\eqref{eq:gauss}` 引用它：\eqref{eq:gauss}。

```mermaid
graph LR
  A[写作] --> B{满意?}
  B -->|是| C[导出]
  B -->|否| A
```

## 其他

脚注[^1]、表情 :sparkles:、高亮 ==重点==、键盘 <kbd>Ctrl</kbd>，以及 HTML <u>下划线</u>和<span style="color:#d0402b">颜色</span>。

<div align="center">居中、颜色、字号和图片宽度都在右边的工具箱里，按 <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> 开关。</div>

***

输入 `[[` 可以链接到同一文件夹里的其他文档，按住 <kbd>Ctrl</kbd> 点击打开。写错了想找回以前的内容，点开侧边栏最下面的 **历史版本**。更多选项见 **文件 → 偏好设置**。

[^1]: 把鼠标移到脚注标记上可以预览。
