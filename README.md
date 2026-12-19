# 澄控 · LumaDeck

把 Alien Tools 的灯光、风扇和监测放进一个中文 Windows 窗口。启动时只读，先看负载、编辑方案，需要时再应用。

**[下载 Windows x64 预览版](https://github.com/ZJZwcn/LumaDeck/releases/tag/v0.1.5)** · [功能与验证范围](docs/coverage.md) · [上游 Alien Tools](https://github.com/T-Troll/alien-tools)

![深海主题：概览和负载趋势，使用模拟设备](docs/overview.png)

> 0.1.5 是独立预览版。硬件页面截图为实际界面配合模拟设备数据，不代表某台电脑的实测温度、转速或性能。硬件兼容性取决于具体的 HID 接口、固件和权限。

## 0.1.5 更新

[戴尔 G16 7630 键盘规格](https://www.dell.com/support/manuals/zh-cn/g-series-16-7630-laptop/dell-g16-7630-owners-manual/键盘?guid=guid-f4d96b7c-8a4a-4f24-8b88-1f81d17905bb&lang=zh-cn)列出单区 RGB 和 Cherry 逐键 RGB 两种配置。新版读取灯光控制器，按键盘实际能力显示选项。单区键盘只提供整键同步。无法确认灯区时暂停内置键盘控制，不根据显卡或处理器猜测。保留左下角和偏好设置中的管理员权限切换。

![单区 RGB 的整键背光，界面模拟预览](docs/whole-keyboard.png)

## 第一次打开

1. 下载并解压 `LumaDeck-0.1.5-windows-x64.zip`，双击 `LumaDeck.exe`。需要 Windows 10/11 x64 、Microsoft Edge WebView2 运行时及 Microsoft Visual C++ 2015–2022 或更新版 x64 运行库。无需安装原版工具。
2. 在「概览」看 CPU、显卡、内存、磁盘、电量。`—` 表示没有读数。在「实时监测」里可重命名、隐藏、设置托盘数字图标和阈值，或导出当前读数。
3. 从「场景方案」复制日常方案，起一个名字。所有页面编辑的是右上角选中的那一份。**保存**只保存方案和偏好，**应用**才向硬件发送指令。开机启动和 Windows 睿频策略是单独的设置。
4. 要接管灯光或散热，请先退出原版控制程序。需要固件权限时，点击左下角「以管理员身份运行」，按 Windows 提示授权。如果固件未报告功能，相应操作将不可用。

## 窗口与背景（0.1.3）

新版使用 [Glisse](https://github.com/0kzh/glisse) 绘制面板、侧栏选中块、工具栏玻璃层、主按钮、开关和模糊滑块。浅色「晴空」主题用蓝灰外沿配合内侧高光，即使背后是白色文档，也能看清窗口和卡片的边界。

![同一白底窗口下，左为 0.1.2，右为 0.1.3](docs/white-glass.png)

拖动页标题、顶部空白或左上角标志来移动窗口，双击可最大化和还原。右上角依次为最小化、最大化/还原和关闭。想收到托盘时，在「偏好设置」底部选择「隐藏到托盘」，或打开「关闭窗口时保留托盘」并保存。

「偏好设置 → 外观与启动 → 背景模糊程度」支持 0–100%，默认 40%。拖动实时预览，保存后记住。支持实时合成的 Windows 11 上，0% 能透过窗口看到后方应用，调高会逐渐模糊；不支持时使用系统材质或纯色。启用「减少透明效果」会保留滑块数值。左侧导航带弹性高亮，切页时模块向两侧散开，再依次飞入。系统要求减少动态效果时直接切换。

![实测：同一条纹窗口位于澄控后方，四档背景模糊对照](docs/glass.png)

## Dell G 模式

Dell G3、G5、G7、G15 和 G16 默认以「Dell G 模式」替代「游戏」方案。自定义方案不覆盖。右上角选择该方案，再到「散热与性能」查看可用条件。接通电源并以管理员权限运行，退出其他控制程序，固件支持且原档位可读时才允许开启。点击「应用散热设置」或 G 模式按钮只切换散热；应用完整方案可能同时更改键盘灯效。保存本身不应用。

G 模式使用固件的性能和散热控制，暂停手动曲线。开启后会回读档位；断开外接电源、停止控制或正常退出时尝试恢复原档位。开启快捷键后，F17 可以切换澄控接管的 G 模式。已由其他程序开启的 G 模式请用原方式退出。普通权限实机验证只涉及型号、提示和界面，固件写入流程以模拟测试覆盖。

## 键盘与灯光

**单区 RGB**：打开「随方案调整灯光」，选择整键颜色、效果和亮度，再点「应用灯光」。关闭该选项后，应用当前方案会保留现有键盘灯光。软件动态效果需要澄控运行。旧版借用的逐键选择会在编辑区合并成整键；优先使用最后一个全局灯区，没有全局灯区时使用第一个灯区。保存后写入配置，保留上一份备份。彩虹波浪改为光谱循环，按键响应改为常亮，斜向流光、涟漪和星光改为呼吸。打开或保存不会自动发送灯光。

**逐键 RGB**：仅在匹配逐键键盘时单独给 WASD 上色。设置底色，新增灯区并点选对应键，选择常亮和颜色，再应用灯光。以下为逐键键盘模拟图。

![逐键键盘模拟按键映射](docs/lighting.png)

## 风扇曲线怎么读

固件档位由电脑报告。手动曲线的横轴是温度，纵轴是额外增压，**不是目标 RPM**。每个风扇至少关联一个温度来源。多个来源取最高需求，丢失读数时中止控制并尝试恢复。首次使用建议先保留固件自动模式。

![风扇曲线编辑器，模拟温度和转速](docs/cooling.png)

在「实时监测」中设置托盘颜色与阈值。暂停显示不会暂停正在工作的风扇保护。用托盘菜单「停止控制并恢复风扇」退出控制；正常退出时尝试恢复接管前的电源模式。若进程崩溃、被强制结束或固件拒绝指令，恢复不能保证。睿频、XMP、TCC 及键盘灯光不随退出自动回滚。

![监测与阈值，模拟读数](docs/monitor.png)

## 本地数据与构建

配置放在 `%LOCALAPPDATA%\LumaDeck\config.json`，上次有效配置保留为 `config.bak`。可在偏好设置中导出、导入或恢复。屏幕灯效按区读取主屏幕像素；音乐灯效读取默认输出峰值；按键灯效查看映射键的当前状态。应用触发按本机进程和前台窗口匹配。以上功能在本机运行。导出的配置可能包含自填的应用路径，分享前请检查。

安装 Rust MSVC 工具链、Visual Studio C++ 桌面开发工具和 Windows SDK，在项目根目录执行：

```powershell
cargo build --locked --release
cargo test --locked --release
cargo clippy --locked --release --all-targets -- -D warnings
```

界面和图标已内嵌，常规构建不需要 Node.js。若要修改 `ui/material.jsx` 或运行界面测试，另需 Node.js 和 Chrome。下面先重新生成本地 `ui/material.js` 和许可清单，再构建内嵌这些资源的程序并测试：

```powershell
npm ci --ignore-scripts
npm run build:ui
cargo build --locked --release
npm test
```

测试用模拟硬件检查三种窗口宽度、七个页面、灯区编辑、曲线与阻断逻辑。`lumadeck.exe --check` 执行只读探测并在当前目录生成 `lumadeck-check.json`；`--smoke-test` 检查真实 WebView2 能否加载和接收状态。诊断输出不应直接公开。

## 来源和许可

澄控是独立项目，不代表 Dell 或 Alienware。原作者 **T-Troll（Rik Lain）** 和 [Alien Tools 贡献者](https://github.com/T-Troll/alien-tools) 提供了硬件 SDK 与设备映射。基线为 [10.2.1 / 972ae7f](https://github.com/T-Troll/alien-tools/tree/972ae7ffb9307673b97a6a19d07111ed8827fa19)。Rust 负责控制策略、状态、方案、监测与桌面宿主；C++ SDK 与 Win32 桥接静态编入程序；界面使用本地 HTML、CSS、JavaScript。窗口后方画面由 Windows 合成，WebView2 绘制控件与高光。

[MIT](LICENSE) · [上游许可](vendor/LICENSE) · [Phosphor 图标许可](vendor/Phosphor-LICENSE) · [Glisse 和 React 许可](vendor/Glass-LICENSE.txt) · [更多致谢](docs/coverage.md)
