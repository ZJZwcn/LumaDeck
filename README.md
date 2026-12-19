# 澄控 · LumaDeck

把 Alien Tools 的灯光、风扇和监测放进一个中文 Windows 窗口。启动时只读，先看负载、编辑方案，需要时再应用。

**[下载 Windows x64 预览版](https://github.com/ZJZwcn/LumaDeck/releases/tag/v0.1.0)** · [功能与验证范围](docs/coverage.md) · [上游 Alien Tools](https://github.com/T-Troll/alien-tools)

![深海主题：概览和负载趋势，使用模拟设备](docs/overview.png)

> 0.1.0 是独立预览版。截图为实际界面配合模拟设备数据，不代表某台电脑的实测温度、转速或性能。硬件兼容性取决于具体的 HID 接口、固件和权限。

## 第一次打开

1. 下载并解压 `LumaDeck-0.1.0-windows-x64.zip`，双击 `LumaDeck.exe`。需要 Windows 10/11 x64 、Microsoft Edge WebView2 运行时及 Microsoft Visual C++ 2015–2022 或更新版 x64 运行库。无需安装原版工具。
2. 在「概览」看 CPU、显卡、内存、磁盘、电量。`—` 表示没有读数。在「实时监测」里可重命名、隐藏、设置托盘数字图标和阈值，或导出当前读数。
3. 从「场景方案」复制日常方案，起一个名字。所有页面编辑的是右上角选中的那一份。**保存**只保存方案和偏好，**应用**才向硬件发送指令。开机启动和 Windows 睿频策略是单独的设置。
4. 要接管灯光或散热，请先退出原版控制程序。需要固件权限时，完全退出澄控，再右键选择「以管理员身份运行」。如果固件未报告功能，相应操作将不可用。

## 怎样给 WASD 上不同的颜色

选择和设备匹配的布局，为整个键盘设置底色。新增灯区，依次选中 W、A、S、D，选常亮和第二种颜色。较后的灯区优先。点击「应用灯光」并观察键盘。软件灯效依赖程序运行，停止发送后设备可能保留最后的颜色。

![键盘分区与双色效果，模拟按键映射](docs/lighting.png)

同机型可能有多款键盘。比如某台 G16 7630 的 `0D62:3740` 并不等于上游 G16 表中的 `0D62:CCBC`，程序不会自动混用。没有精确布局时，可在「手动匹配灯位与网格」里选择设备、新建布局、输入灯号。单灯试色会改变设备状态，亮度可能作用于整个设备；只有确认对应灯位后再建立映射。不要盲选其他机型的布局。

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

界面和图标已内嵌，常规构建不需要 Node.js。要运行界面测试，另需 Node.js、Chrome：

```powershell
npm ci --ignore-scripts
npm test
```

测试用模拟硬件检查三种窗口宽度、七个页面、灯区编辑、曲线与阻断逻辑。`lumadeck.exe --check` 执行只读探测并在当前目录生成 `lumadeck-check.json`；`--smoke-test` 检查真实 WebView2 能否加载和接收状态。诊断输出不应直接公开。

## 来源和许可

澄控是独立项目，不代表 Dell 或 Alienware。原作者 **T-Troll（Rik Lain）** 和 [Alien Tools 贡献者](https://github.com/T-Troll/alien-tools) 提供了硬件 SDK 与设备映射。基线为 [10.2.1 / 972ae7f](https://github.com/T-Troll/alien-tools/tree/972ae7ffb9307673b97a6a19d07111ed8827fa19)。Rust 负责控制策略、状态、方案、监测与桌面宿主；C++ SDK 与 Win32 桥接静态编入程序；界面使用本地 HTML、CSS、JavaScript。液态玻璃风格由 WebView2 自行绘制。

[MIT](LICENSE) · [上游许可](vendor/LICENSE) · [Phosphor 图标许可](vendor/Phosphor-LICENSE) · [更多致谢](docs/coverage.md)


