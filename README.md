# TyporaLite

轻量高效的 Typora 风格 Markdown 编辑器：即时渲染（所见即所得）、离线可用、原生窗口、占用低。

> 基于系统 WebView2（Microsoft Edge 内核）+ 本地化的 Vditor/Lute 内核，无需安装运行时，单文件 exe 即可运行。

## 功能

- **即时渲染**：像 Typora 一样边写边看排版，光标所在处显示 Markdown 标记，移开后自动隐藏
- **完整语法**：标题、段落、列表、任务列表、引用、表格、代码块（语法高亮）、行内代码、链接、图片（相对路径 / Windows 绝对路径如 Typora 的 `typora-user-images` / 网络图片）、分割线、脚注、高亮标记、数学公式（KaTeX）、Mermaid 图表
- **文件管理**：多标签页、打开/保存/另存为、打开文件夹（文件树）、最近文件。拖拽或粘贴的图片默认保存到文档同目录下的 `文档名.assets`，例如 `S4 CAN-YCS-41DP.md` 对应 `S4 CAN-YCS-41DP.assets`。在设置中可指定固定子目录，清空后恢复默认。
- **会话恢复**：退出后重新启动会恢复上次打开的标签页和激活位置；未保存的新文档内容也会随会话暂存（选择「不保存并退出」时丢弃）。
- **全局搜索 / 快速打开**：`Ctrl+Shift+F` 在当前文件夹的所有 Markdown 文件中搜索（支持区分大小写、正则），点击结果直接定位到对应行；`Ctrl+P` 按文件名或路径快速跳转文件。
- **表格编辑**：插入表格时可填写行数和列数；光标进入表格后显示浮动工具栏，可插入/删除行列、设置左/中/右对齐、删除表格；也可在表格内右键使用「表格」子菜单。
- **文件置顶**：文件树中右键文件选择「置顶到顶部」，置顶文件固定显示在文件树最上方（带图钉标记），支持取消置顶、跨文件夹、重启后保留
- **右键菜单**：编辑区（剪切/复制/粘贴、段落子菜单：标题 1–6 / 正文 / 引用 / 无序列表 / 有序列表 / 任务列表 / 代码块 / 公式块 / 表格 / 分割线、加粗/斜体/行内代码、插入链接/图片/表格/代码块、查找替换）、标签页（关闭其他/右侧标签页、复制路径、在资源管理器中显示）、文件树（新建/重命名/删除/刷新）
- **大纲导航**：自动提取标题，点击跳转，滚动同步高亮
- **专注写作**：专注模式（F8，淡化非当前段落）、打字机模式、源码模式（Ctrl+/）
- **查找替换**：Ctrl+F / Ctrl+H，支持计数、上一个/下一个、替换、全部替换；可选区分大小写（Aa）、全字匹配（W）、正则表达式（.*）
- **自动保存**：输入停止后自动写盘（可关闭）
- **主题**：浅色 / 深色 / 跟随系统，多套代码高亮主题
- **导出**：HTML（自包含样式）、PDF（通过 Edge 无头打印）、Markdown、纯文本
- **关闭保护**：有未保存内容时退出会提示

## 使用

### 直接使用

点击最后一个标签旁的「＋」或按 Ctrl+N 新建文档。首次保存和另存为时，文件名默认取首个非空行的文字，可在保存窗口中修改。已保存的文档按 Ctrl+S 仍写入原文件。

双击 `dist\TyporaLite.exe` 即可运行（单文件，约 30–40 MB，首次启动稍慢，之后秒开）。

### 开发模式运行

双击 `run_dev.bat`（使用本机 Python 虚拟环境直接运行源码，改代码后重启即可生效）。

也可以手动运行：

```bash
python app/main.py
```

### 命令行打开文件

```bash
TyporaLite.exe "D:\notes\README.md"
```

### 更新版本

若 TyporaLite 正在运行，直接覆盖 `dist\TyporaLite.exe` 会失败。此时双击项目根目录的 `update.bat`：它会等待程序关闭后自动将 `dist\TyporaLite_new.exe` 替换为 `TyporaLite.exe` 并启动。

## 快捷键

| 功能 | 快捷键 |
| --- | --- |
| 新建标签页 | Ctrl + N |
| 打开文件 / 文件夹 | Ctrl + O / Ctrl + Shift + O |
| 快速打开文件 | Ctrl + P |
| 在文件夹中搜索 | Ctrl + Shift + F |
| 保存 / 另存为 | Ctrl + S / Ctrl + Shift + S |
| 关闭标签页 | Ctrl + W |
| 查找 / 替换 | Ctrl + F / Ctrl + H |
| 源码模式（即时渲染切换） | Ctrl + / |
| 标题 1–6 / 正文段落 | Ctrl + 1…6 / Ctrl + 0 |
| 加粗 / 斜体 / 链接 | Ctrl + B / Ctrl + I / Ctrl + K |
| 行内代码 / 代码块 | Ctrl + Shift + ` / Ctrl + Shift + K |
| 引用 | Ctrl + Shift + Q |
| 有序 / 无序列表 | Ctrl + Shift + [ / Ctrl + Shift + ] |
| 专注模式 | F8 |
| 全屏 | F11 |
| 显示/隐藏侧边栏 | Ctrl + Shift + L |
| 放大 / 缩小字号 | Ctrl + = / Ctrl + - |
| 设置 | Ctrl + , |
| 切换标签页 | Ctrl + Tab / Ctrl + Shift + Tab |

## 项目结构

```
TyporaLite/
├── app/
│   ├── main.py                 # 入口：本地 HTTP 服务 + pywebview 原生窗口
│   ├── backend/
│   │   ├── core.py             # 设置、文件读写、导出（HTML/PDF）
│   │   ├── server.py           # 本地 HTTP 服务（静态资源 + JSON API）
│   │   └── bridge.py           # 原生对话框 / 窗口控制 / 系统集成
│   ├── web/
│   │   ├── index.html          # 界面骨架
│   │   ├── css/app.css         # 界面样式（菜单栏/标签页/侧栏/状态栏）
│   │   ├── themes/             # 内容主题（typora-light / typora-dark）
│   │   ├── js/                 # 应用逻辑（app/editor/sidebar/findbar/table/settings/ui/api）
│   │   └── vendor/vditor/      # 本地化的 Vditor 4.0.1（离线资源，已裁剪）
│   └── assets/icon.ico         # 应用图标
├── dist/TyporaLite.exe         # 打包产物（单文件）
├── tools/make_icon.py          # 图标生成脚本
├── run_dev.bat                 # 开发模式启动
└── README.md
```

## 数据位置

- 设置：`%APPDATA%\TyporaLite\settings.json`
- WebView2 缓存：`%APPDATA%\TyporaLite\WebView2\`
- 最近文件、主题、字号、窗口尺寸等均保存在设置文件中

## 技术说明

- **界面**：原生 HTML/CSS/JS，无前端构建步骤
- **编辑器内核**：Vditor 4.0.1（IR 即时渲染模式）+ Lute 解析引擎，全部资源本地化，离线可用
- **窗口**：pywebview 6（系统 WebView2），无需捆绑 Chromium
- **后端**：Python 标准库 `http.server`，仅监听 `127.0.0.1` 随机端口，API 通过启动时生成的随机 token 校验
- **PDF 导出**：调用本机 Microsoft Edge 无头模式打印，样式与导出 HTML 一致

## 重新打包

```bash
pip install pyinstaller pywebview
cd app
python -m PyInstaller --noconfirm --clean --onefile --windowed --name TyporaLite ^
  --icon assets/icon.ico --add-data "web;web" --add-data "assets;assets" ^
  --collect-all webview --collect-all pythonnet --collect-all clr_loader ^
  --distpath ../dist --workpath ../build --specpath ../build main.py
```

## 许可

- 本项目代码：MIT
- Vditor / Lute：MIT（见 `app/web/vendor/vditor/` 内许可信息）
- KaTeX：MIT
- highlight.js：BSD-3-Clause
- Mermaid：MIT
