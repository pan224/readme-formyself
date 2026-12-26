---
title: Markdown 语法参考
author: Cinnabar
---

# Markdown 语法参考

这一页用到了编辑器认得的所有写法，先写源码，再看效果。光标移进哪里，哪里就露出源码；按 <kbd>Ctrl</kbd>+<kbd>/</kbd> 看整页的源码。它是一份没有保存的文档，可以随便改着试。

[toc]

## 文字

| 写法 | 效果 | 快捷键 |
| :--- | :--- | :--- |
| `**加粗**` | **加粗** | <kbd>Ctrl</kbd>+<kbd>B</kbd> |
| `*斜体*` | *斜体* | <kbd>Ctrl</kbd>+<kbd>I</kbd> |
| `<u>下划线</u>` | <u>下划线</u> | <kbd>Ctrl</kbd>+<kbd>U</kbd> |
| `~~删除线~~` | ~~删除线~~ | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>5</kbd> |
| `==高亮==` | ==高亮== | 在工具箱里 |
| `` `代码` `` | `代码` | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>`</kbd> |
| `H<sub>2</sub>O` | H<sub>2</sub>O | 在工具箱里 |
| `x<sup>2</sup>` | x<sup>2</sup> | 在工具箱里 |
| `<kbd>Esc</kbd>` | <kbd>Esc</kbd> | |
| `:sparkles:` | :sparkles: | 输入 `:` 和几个字母会列出来 |
| `&copy; &rarr;` | &copy; &rarr; | |
| `\*不是斜体\*` | \*不是斜体\* | |

几种写法可以套着用：***又粗又斜***、**`粗的代码`**、~~*划掉的斜体*~~。加粗的内容带着标点、紧挨着汉字也认得，比如这是**“重点”**吗。

`~下标~` 和 `^上标^` 默认不认，免得误伤“3~5 天”这样的写法，可以在 **文件 → 偏好设置** 里打开。

## 段落、标题与分隔线

空一行是新的一段。段内换行就是换行，不必在行尾加空格；要让别的软件也这样显示，就在行尾加一个反斜杠：

```md
床前明月光，\
疑是地上霜。
```

床前明月光，\
疑是地上霜。

标题用一到六个 `#`，后面空一格，快捷键是 <kbd>Ctrl</kbd>+<kbd>1</kbd> 到 <kbd>Ctrl</kbd>+<kbd>6</kbd>。单独一行 `[toc]` 是目录，单独一行 `***` 是分隔线。

```md
### 三级标题
#### 四级标题
***
```

### 三级标题

#### 四级标题

##### 五级标题

###### 六级标题

***

## 列表

```md
- 无序列表
  - 按 Tab 缩进，按 Shift+Tab 退回来
- 另一项

1. 有序列表
2. 序号自动接着编

- [x] 做完的事
- [ ] 没做的事
```

- 无序列表
  - 按 <kbd>Tab</kbd> 缩进，按 <kbd>Shift</kbd>+<kbd>Tab</kbd> 退回来
- 另一项

1. 有序列表
2. 序号自动接着编

- [x] 做完的事
- [ ] 没做的事，点方框就能勾上

列表里可以放别的东西，和文字对齐就行：

```md
1. 先算出面积：

   $$
   S = \pi r^2
   $$

2. 再乘上高度。
```

1. 先算出面积：

   $$
   S = \pi r^2
   $$

2. 再乘上高度。

## 引用与提示框

```md
> 引用可以嵌套。
>
> > 这是第二层。
```

> 引用可以嵌套。
>
> > 这是第二层。

引用的第一行只写 `[!NOTE]` 这样的记号，就成了提示框，一共有五种：

```md
> [!NOTE]
> 补充说明。
```

> [!NOTE]
> 补充说明。

> [!TIP]
> 更好的做法。

> [!IMPORTANT]
> 不能漏掉的事。

> [!WARNING]
> 可能出问题的地方。

> [!CAUTION]
> 做了会有后果的事。

## 链接

| 写法 | 效果 |
| :--- | :--- |
| `[文字](https://commonmark.org)` | [文字](https://commonmark.org) |
| `[文字](https://commonmark.org "提示")` | [文字](https://commonmark.org "鼠标停在上面会显示") |
| `[看公式](#公式)` | [看公式](#公式)，跳到这一页的标题 |
| `[大纲](笔记/大纲.md#第二节)` | 打开另一份文档，跳到那个标题 |
| `[文字][规范]` | [文字][规范]，地址写在别处，见下 |
| `https://commonmark.org` | https://commonmark.org |
| `<me@example.com>` | <me@example.com> |

```md
[规范]: https://spec.commonmark.org "CommonMark"
```

[规范]: https://spec.commonmark.org "CommonMark"

按住 <kbd>Ctrl</kbd> 点击打开链接。输入 `[[` 会列出本文的图、表、公式和同一文件夹里的文档，选一个就写成上面这种普通链接；`[[…]]` 本身不是语法，留着会原样显示。

## 图片

```md
![远山与落日](asset/游记/image/远山.png)
```

![远山与落日][画]

单独成段的图片，方括号里的说明就是图注，图号自动编。正文里提到它，就用图注当地址写成链接，标题和有名字的表格也一样：

```md
[图 1](#远山与落日)里，太阳正要下山。
```

[图 1](#远山与落日)里，太阳正要下山。

不用自己敲：输入 `[[` 再选图就行。前面插了新图，链接里的号自己改；图注换了说法，地址也跟着换。地址的写法和标题的一样：去掉标点，空格换成 `-`，重名的后面加 `-1`、`-2`。在 GitHub 上，这样的链接只是显示出来，点了不跳。

直接手写“图 1”也行，鼠标放上去照样能看到那张图，只是图号变了会先问你要不要改。想以后都不用管，用 **格式 → 把手写的图号换成链接**。

插入的图片会复制到 `asset/文档名/image`，按“章节-序号-原名”起名；导入的波形文件在旁边的 `other` 里。在侧边栏里给文档改名或移动，这个文件夹跟着走，文中的地址也一起改好。0.9.1 和更早的版本把图片放在 `image_md`，那里的图照常显示；想搬过来，用 **格式 → 图像 → 把图片移到本文档的文件夹**。

要改宽度就写成 HTML，百分数是占正文宽度的多少。右键图片或者在工具箱里拉滑块，写出来的也是它：

```md
<img src="asset/游记/image/波形.png" alt="占四成宽的图" width="40%" />
```

<img src="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%20320%20100'%3E%3Cpath%20fill='%23fdfdfb'%20d='M0%200h320v100H0z'/%3E%3Cpath%20fill='none'%20stroke='%233f444b'%20stroke-width='3'%20d='M8%2050q19-76%2038%200t38%200%2038%200%2038%200%2038%200%2038%200%2038%200%2038%200'/%3E%3C/svg%3E" alt="占四成宽的图" width="40%" />

浅底的图会融进纸面，夜里跟着变暗。哪一张不想这样，右键取消，会在它的 `style` 里写上 `mix-blend-mode`。

## 表格

输入 `| 名称 | 数量 |` 再按回车，或者按 <kbd>Ctrl</kbd>+<kbd>T</kbd>。第二行的冒号决定对齐：

```md
| 材料   | 产地 | 厚度（mm） |
| :----- | :--: | ---------: |
| 宣纸   | 泾县 |       0.08 |
| 竹纸   | 夹江 |      0.125 |
```

| 材料   | 产地 | 厚度（mm） |
| :----- | :--: | ---------: |
| 宣纸   | 泾县 |       0.08 |
| 竹纸   | 夹江 |      0.125 |
| 皮纸   | 迁安 |       12.5 |

靠右的数字按小数点对齐。格子里的竖线写成 `\|`，换行写成 `<br>`：

| 写法 | 效果 |
| :--- | :--- |
| `a \| b` | a \| b |
| `上<br>下` | 上<br>下 |

## 代码

三个反引号加上语言名，就有高亮：

````md
```js
const greet = (name) => `你好，${name}！`
```
````

```js
const greet = (name) => `你好，${name}！` // 注释
```

不想要高亮就写 `text`。内容里本来有三个反引号，外面就用四个。

## 公式

用的是 LaTeX 的写法。行内公式两边各一个 `$`，紧贴着内容：`$e^{i\pi} + 1 = 0$` 是 $e^{i\pi} + 1 = 0$。独立的公式放在两行 `$$` 之间：

```md
$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi} \label{eq:gauss}
$$

由式 \eqref{eq:gauss} 可知……
```

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi} \label{eq:gauss}
$$

写了 `\label{…}` 的公式自动编号，用 `\eqref{…}` 引用：由式 \eqref{eq:gauss} 可知，它和 $x$ 的符号无关。`\ref{…}` 只写数字，不带括号，例如第 \ref{eq:gauss} 式。

`align` 里每一行都有编号，不要编号的那行写 `\notag`，自己定编号就写 `\tag{…}`：

$$
\begin{align}
(a+b)^2 &= (a+b)(a+b) \notag \\
        &= a^2 + 2ab + b^2 \label{eq:square} \\
(a-b)^2 &= a^2 - 2ab + b^2 \tag{甲}
\end{align}
$$

矩阵、分段函数和化学式也可以写：

$$
A = \begin{pmatrix} 1 & 0 \\ 0 & 1 \end{pmatrix}, \qquad
|x| = \begin{cases} x, & x \ge 0 \\ -x, & x < 0 \end{cases}, \qquad
\ce{2H2 + O2 -> 2H2O}
$$

## 图表

### 流程图等

代码块的语言写 `mermaid`，就画成图：

````md
```mermaid
graph LR
  A[写作] --> B{满意吗}
  B -->|是| C[导出]
  B -->|否| A
```
````

```mermaid
graph LR
  A[写作] --> B{满意吗}
  B -->|是| C[导出]
  B -->|否| A
```

顺序图、甘特图、饼图、状态图、类图、思维导图等等也一样，第一行写明是哪种图：

```mermaid
sequenceDiagram
  读者->>编辑: 这里没看懂
  编辑->>作者: 请补一张图
  作者-->>读者: 补好了
```

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 写作
  初稿 :a, 2026-03-02, 6d
  修改 :b, after a, 4d
  section 出版
  排版 :c, after b, 3d
```

```mermaid
pie
  "正文" : 62
  "图表" : 27
  "附录" : 11
```

以前的文档里用 `flow` 和 `sequence` 写的流程图、顺序图也认得：

```flow
s=>start: 开始
c=>condition: 下雨了吗
u=>operation: 带伞
e=>end: 出门
s->c
c(yes)->u->e
c(no)->e
```

```sequence
甲->乙: 在吗
乙-->甲: 在
```

### 时序图

代码块的语言写 `wavedrom`，就画成数字电路的时序图。写法和 [WaveDrom](https://wavedrom.com/tutorial.html) 一样，它的例子可以直接贴进来。从 **段落 → 图表 → 时序图** 插入一张现成的，改起来最快。

````md
```wavedrom
{ signal: [
  { name: "clk",   wave: "p......." },
  { name: "valid", wave: "0.1..0.." },
  { name: "data",  wave: "x.345x..", data: ["D0", "D1", "D2"] },
  { name: "ready", wave: "01......" }
], head: { text: "读取三个数据", tick: 0 } }
```
````

```wavedrom
{ signal: [
  { name: "clk",   wave: "p......." },
  { name: "valid", wave: "0.1..0.." },
  { name: "data",  wave: "x.345x..", data: ["D0", "D1", "D2"] },
  { name: "ready", wave: "01......" }
], head: { text: "读取三个数据", tick: 0 } }
```

一个信号是一行 `{ name: "名称", wave: "波形" }`，行与行之间用逗号隔开，空的 `{}` 空出一行。`wave` 里每个字符画一个周期：

| 字符 | 画成 | 字符 | 画成 |
| :--- | :--- | :--- | :--- |
| `p` `n` | 时钟，从上升沿或下降沿开始；大写的带箭头 | `=` 或 `2` | 数据格，文字按顺序取自 `data` |
| `0` `1` | 低电平、高电平 | `3` 到 `9` | 七种底色的数据格 |
| `l` `h` | 低、高电平，边沿是竖直的；大写的带箭头 | `x` | 未知 |
| `.` | 接着前一格画 | `z` | 高阻 |
| `\|` | 接着画，并断开表示省略 | `u` `d` | 弱上拉、弱下拉 |

信号可以分组，时刻之间可以画箭头。`node` 给时刻起名字，和 `wave` 一格对一格，小写字母会显示，大写的不显示；`edge` 里写从哪里到哪里，后面空一格写说明：

```wavedrom
{ signal: [
  { name: "ACLK", wave: "P........" },
  ["地址",
    { name: "AWVALID", wave: "01.0.....", node: ".a" },
    { name: "AWREADY", wave: "0.10.....", node: "..b" },
    { name: "AWADDR",  wave: "x3.x.....", data: ["0x4000"] }],
  ["数据",
    { name: "WVALID", wave: "0...1..0.", node: "....c" },
    { name: "WDATA",  wave: "x...444x.", data: ["D0", "D1", "D2"] },
    { name: "WLAST",  wave: "0.....10." }]
], edge: ["a~>b 握手", "b-~>c"],
   head: { text: "一次写突发", tick: 0 }, config: { hscale: 1 } }
```

- 数据格里的字写不下时先缩小，再不够就用省略号，鼠标停上去看全文。在 `config` 里把 `hscale` 改成 2、3，整张图会拉宽。
- 箭头有直线 `->`、曲线 `~>`、折线 `-|>`，两头都有的 `<->`，去掉 `>` 就只是线。
- `period: 2` 让一行的周期加倍，`phase: 0.5` 往左移半个周期。
- 图太长时，`config: { skin: "narrow" }` 把周期画窄一半。

#### 真实时间与手册标注

上面的图只认“第几格”。要画多个时钟、相位偏移、建立和保持时间，就在 `config` 里写一格有多长：`cycle: "5ns"`，再用下面这些字段。它们是这个编辑器加的，WaveDrom 会略过不认识的字段，图照样打得开。

| 写在信号里 | 作用 |
| :--- | :--- |
| `freq: "125MHz"` | 这个时钟有自己的频率，也可以写周期 `"8ns"`；`wave` 只写一个 `p` 或 `n` 就一直走，写成 `"0.p...0."` 就走走停停，每个字母是它自己的一个周期 |
| `duty: 30` | 高电平占百分之几 |
| `shift: "90°"` | 往右移：角度按它自己的周期算，也可以写时间 `"0.6ns"`，负数往左 |
| `shift: ["0.8ns", "2.6ns"]` | 每次变化都落在最小和最大之间，画成不确定区；中间可以再写一个典型值 |
| `ddr: true` | 双沿：`wave` 的一个字符只占半格 |
| `times: [3, 6.2]` | 变化发生在这些时刻，`wave` 里每个字符是一个状态，个数比 `times` 多一个 |

时刻有三种写法：`node` 里的字母，`"12ns"`，或者 `"CLK rise 2"`，也就是信号名、`rise`（上升沿）`fall`（下降沿）`edge`（任何变化）和第几个；不确定区可以再加 `min` 或 `max`。`timing` 量出两个时刻之间的距离，写了最小、典型、最大值就在图下列成表；`highlight` 标出一段，不写 `to` 就标一个时刻。

```wavedrom
{ signal: [
  { name: "CLK",  wave: "p...." },
  { name: "DIN",  wave: "x=x=x", times: [3, 6.2, 13, 16.2], data: ["D0", "D1"] },
  { name: "DOUT", wave: "==.=.", shift: ["0.8ns", "2.6ns"], data: ["Q0", "Q1", "Q2"] }
],
timing: [
  { name: "tSU", text: "建立时间", from: "DIN edge 1", to: "CLK rise 2", min: 1.5 },
  { name: "tH", text: "保持时间", from: "CLK rise 2", to: "DIN edge 2", min: 0.8 },
  { name: "tCO", text: "时钟到输出", from: "CLK rise 2", to: "DOUT edge 1 max", min: 0.8, max: 2.6 }
],
highlight: [{ from: "DIN edge 1", to: "DIN edge 2", text: "有效窗口" }],
config: { cycle: "5ns" }, head: { text: "同步接口的时间参数", time: true } }
```

图是按真实时间画的，所以图上的距离超出你写的范围时，那一条会变红，并写出实际是多少。双沿的数据和几个时钟画在一起：

```wavedrom
{ signal: [
  { name: "CK",  wave: "p......" },
  { name: "DQS", wave: "z0pp.0z", shift: "90°" },
  { name: "DQ",  wave: "zzx3456789xzz", ddr: true, data: ["D0", "D1", "D2", "D3", "D4", "D5", "D6"] },
  { name: "clk_125", wave: "p", freq: "125MHz" },
  { name: "clk_100", wave: "p", freq: "100MHz", duty: 30 }
], config: { cycle: "2.5ns" }, head: { time: true } }
```

- 不带单位的数，按 `cycle` 的单位算。`"0.35tCK"` 是几分之几格。
- `head: { time: true }` 画出时间刻度，`config: { table: false }` 不要下面的表，数值直接写在图上。

仿真跑完了，不用照着波形窗口手写：**段落 → 图表 → 导入波形（VCD、ILA）** 选信号、起点和格数，就写成上面这样的一段。VCD 是各家仿真器都能写的波形文件：

- 在 testbench 里加 `initial begin $dumpfile("tb.vcd"); $dumpvars(0, tb); end`，`tb` 是顶层模块的名字。
- Vivado 里仿真已经跑完、只想要其中一段，不用改代码：在 Tcl 控制台里 `restart` 从头再来，跑到那里才开始记。已经跑过去的波形不能事后导出。

```tcl
restart
run 2 ms                              ;# 跑到想要的那一段之前
open_vcd D:/tb.vcd
log_vcd [get_objects /tb/u_spi/*]     ;# 要哪些信号；全部信号写 [get_objects -r /*]
run 100 us                            ;# 只记这一段
close_vcd
```

板子上用 ILA 抓的波形也一样导入：在 Vivado 的 ILA 波形窗口里点 **Export ILA Data**，存成 `.ila` 或 VCD；工程的 `.hw/backup` 文件夹里也留有以前抓的 `.ila`。ILA 只记第几个采样点，不记时间，所以要在 **采样时钟** 里填上它的 `clk` 接的频率，比如 `100MHz`；不填就按采样点画。触发的时刻自动标出来。如果开了 Capture Control，只存满足条件的采样点，时间就不能这样换算。

导入时可以选择 **波形留底**：波形文件存进 `asset/文档名/other`，图的第一行写着它的位置，文档移动或另存到别处时跟着走。很大的文件默认只留画出来的这一段前后，但包括全部信号，以后还能从里面重新选。

看图的时候，把鼠标放到波形上，会写出这一刻的时间和每个信号的值。单击定住，再移动就是两点相差多少，`Esc` 去掉。双击波形改源码。

#### 寄存器与逻辑电路

`reg` 画寄存器，从最低位写起。`type` 是底色，`attr` 写在下面，`config: { lanes: 2 }` 分成两行：

```wavedrom
{ reg: [
  { bits: 1, name: "EN", attr: "RW", type: 6 },
  { bits: 3, name: "MODE", attr: "RW", type: 7 },
  { bits: 4 },
  { bits: 8, name: "DIV", attr: "RW" },
  { bits: 16, name: "COUNT", attr: "RO", type: 5 }
] }
```

`assign` 画逻辑电路，`&` 是与，`|` 是或，`^` 是异或，`~` 是非：

```wavedrom
{ assign: [["out", ["|", ["&", ["~", "a"], "b"], ["&", ["~", "b"], "a"]]]] }
```

用不到的图表可以在 **文件 → 偏好设置 → Markdown** 里分别关掉，那里的图就显示为代码。不关也不费时间：文档里有哪一种，才载入哪一种。

## 脚注与批注

```md
正文里放一个记号[^纸]。

[^纸]: 内容写在哪里都行，编号按出现的先后来。
```

正文里放一个记号[^纸]。窗口够宽时，脚注显示在旁边的页边；不够宽，就把鼠标移到记号上看。导出以后，脚注都在文末。

[^纸]: 内容写在哪里都行，编号按出现的先后来。

    空一行、缩进四格，可以接着写第二段。

写给自己看的话用注释，正文里只留一个小红圈，导出时不会带上<!-- 这就是一条批注，快捷键是 Ctrl+Alt+M。 -->：

```md
这个数字还要核对<!-- 问一下实验室 -->。
```

## 颜色、字号与对齐

这些 Markdown 没有记号，写成 HTML。工具箱（<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>）里点一下就行，不用自己敲：

| 写法 | 效果 |
| :--- | :--- |
| `<span style="color:#d0402b">朱砂</span>` | <span style="color:#d0402b">朱砂</span> |
| `<span style="font-size:1.25em">大一点</span>` | <span style="font-size:1.25em">大一点</span> |

```md
<div align="center">

居中的一段，里面照样能用 **Markdown**。

</div>
```

<div align="center">

居中的一段，里面照样能用 **Markdown**。

</div>

标签和内容之间要留空行，不然里面的 Markdown 会原样显示。靠右写 `align="right"`。

别的 HTML 也能用，比如一段可以折叠的内容，导出成网页以后点一下就展开：

```md
<details>
<summary>点开看答案</summary>
答案是四十二。
</details>
```

<details>
<summary>点开看答案</summary>
答案是四十二。
</details>

## 文档信息

文件最开头、两行 `---` 之间可以写文档的信息。导出 Word 和电子书时，标题、副标题、作者和日期排在最前面；快速打开（<kbd>Ctrl</kbd>+<kbd>P</kbd>）也按这个标题找。这一页的开头就有一段：

```yaml
---
title: 论纸
subtitle: 从竹帘到案头
author: 某人
date: 2026-03-02
---
```

## 不认得的写法

从别的软件搬过来的文档里可能有这些，它们会原样显示：

| 写法 | 改成 |
| :--- | :--- |
| `[[别的文档]]` | `[别的文档](别的文档.md)` |
| `\(x\)`、`\[x\]` | `$x$`，或者两行 `$$` |
| `$ x $`，两边有空格 | `$x$` |
| `> [!NOTE] 自己的标题` | 标题写到下一行，加粗 |
| `术语` 下一行 `: 解释` | 表格，或者加粗的列表 |

写完按 <kbd>F7</kbd> 可以校对标点、空格和重复的字，也能看到还没收尾的：批注、待办、断链和找不到的图。

[画]: data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%20640%20200'%3E%3Cpath%20fill='%23fdfdfb'%20d='M0%200h640v200H0z'/%3E%3Ccircle%20cx='500'%20cy='52'%20r='22'%20fill='%23d0402b'/%3E%3Cpath%20fill='%23c9ccd0'%20d='M0%20150Q90%2060%20190%20118T400%2084%20640%20130V200H0z'/%3E%3Cpath%20fill='%238b9097'%20d='M0%20178Q130%20104%20260%20156T640%20142V200H0z'/%3E%3Cpath%20fill='%233f444b'%20d='M0%20196Q210%20150%20380%20184T640%20172V200H0z'/%3E%3C/svg%3E
