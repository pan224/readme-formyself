<img src="build/icon.png" width="96" alt="Cinnabar 的图标：一方朱红的印章，刻着字母 C">

# Cinnabar

Cinnabar 是朱砂，印泥和朱批用的红。

Windows 上的 Markdown 编辑器，边写边排版：标记只在光标所在处出现，其余时候看到的就是成稿。

![素笺主题](docs/sujian.png)

用 TypeScript 和 Electron 写成。这是一个独立项目，编辑方式受 Typora 启发，与 Typora 及其开发者无关，也不含它的代码或素材。

## 安装

从 [Releases](https://github.com/pan224/readme-formyself/releases/latest) 下载 `Cinnabar-Setup-….exe` 运行，需要 64 位 Windows 10 或 11。每个版本的变化见[更新记录](CHANGELOG.md)。

安装后，Markdown 文件的“打开方式”里会有 Cinnabar，文件夹的右键菜单里有“通过 Cinnabar 打开”（Windows 11 在“显示更多选项”里）。它不会抢走 `.md` 原来的默认程序，要换可以在 Windows 的“设置 → 应用 → 默认应用”里选。

安装包没有代码签名，Windows 首次运行时可能会提示“未知发布者”。

## 能做什么

- **所见即所得**：标题、列表、任务、表格、代码块、公式（KaTeX）、图表（Mermaid、flowchart.js）、脚注、提示块、目录、YAML 头。`Ctrl+/` 切换源码模式。
- **工具箱**：右侧边栏里有标题、加粗、颜色、字号、对齐、列表和插入，点一下图片就能拖动滑块调宽度。`Ctrl+Shift+B` 展开或收起，收起后留下一列常用按钮。
- **标签页**：一个窗口里打开多个文档，各自记住位置、撤销记录和源码模式。在侧边栏单击是临时打开，双击或动笔后保留。
- **历史版本**：每次保存前留下原来的文字，在侧边栏最下面随时可以回看，后来删掉的标红、加上的标绿，也可以恢复。
- **文档互相链接**：输入 `[[` 选文档，写成普通的 Markdown 链接；侧边栏大纲下方列出链接到本文的文档。
- **不改动没碰过的内容**：保存时，没有编辑过的段落按原文逐字写回，不会重排整个文件。
- **文件**：文件夹树、大纲、文件夹内搜索、自动保存、异常退出后恢复草稿。能识别 GBK 等编码，并保留原来的编码和换行符。再次打开文档时回到上次的位置；单独启动时打开上次的文件夹。
- **图片**：粘贴或拖入的图片放进文档旁边的 `image_md` 文件夹，按“章节-序号-原名”命名，例如 `案头清单-1-照片.png`。标题或图片顺序变了，保存文档时文件名跟着改。文件夹和命名方式可以换，也可以交给上传命令。“格式 → 图像 → 清理没有用到的图片”会先列出，确认后移到回收站。
- **版面**：正文宽度可调，从窗口的 40% 到占满；白天、黑夜各选一个主题，也可以跟随系统切换。
- **粘贴**：Excel 表格、网页和 Word 内容转成 Markdown；选中文字再粘贴网址，就成了链接。
- **表格**：列宽按内容分配，短列保持一行，长列换行；列很多时横向滚动。
- **导出**：PDF、HTML、PNG。安装 [Pandoc](https://pandoc.org) 后还有 Word、EPUB、LaTeX 等格式。
- **专注**：专注模式、打字机模式、字数统计、中英文界面。

## 主题

自带 13 个主题。点右下角的墨滴，或打开“主题”菜单切换；宽度和字号也在那里调。默认是上图的素笺，下面是另外 12 个。

![另外 12 个主题](docs/themes.jpg)

| 浅色 | 深色 |
| --- | --- |
| 素笺、文档、书页、极简、信笺、薛涛笺、竹青、报纸、图纸 | 夜间、灯下、磁青、碑拓 |

想自己做主题，在“偏好设置 → 外观”打开主题文件夹，放入 `.css` 文件即可。

## 从源代码运行

需要 Windows 和 [Node.js](https://nodejs.org) 22.12 以上。

```sh
npm install
npm run dev     # 开发运行
npm run dist    # 生成安装包，在 release 文件夹里
```

下载 Electron 失败时，先设置镜像：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
```

## 更新

右下角显示当前版本，点它或“帮助 → 检查更新”就从本仓库的 Releases 查询新版。安装版每次启动也会查询，有新版时在右下角提示，可以在“偏好设置 → 通用”里关掉。下载和安装前都会先问；下载是多线程的，有进度，可以暂停，断线或重启后接着下；线路可以选官方 (GitHub)、第三方镜像源，或自动选最快的。安装包按 GitHub 上的校验值核对无误才会运行。

## 测试

```sh
npm run typecheck
npm test            # 单元测试，含随机文档的往返测试
npm run test:e2e    # 启动真实窗口的端到端测试
```

代码结构见 [CLAUDE.md](CLAUDE.md)。
