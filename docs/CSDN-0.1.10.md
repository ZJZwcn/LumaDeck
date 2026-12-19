# Rust + WebView2 实战：Windows 灵动岛外面那圈透明边，为什么删了阴影还在？

把电脑的 CPU 和 GPU 占用做成一颗黑色胶囊，放到屏幕上方。换上深色壁纸时看着没什么问题。把白色文档拖到它下面，就像给胶囊垫了一张带阴影的透明塑料片。

这是我给「澄控 · LumaDeck」做第二种桌面挂件时遇到的一个小问题。修到最后，最有用的调试工具是一张纯白的图。

![左侧 0.1.9，右侧 0.1.10。上排白底，下排彩色背景。](https://raw.githubusercontent.com/ZJZwcn/LumaDeck/v0.1.10/docs/island-edge.png)

[项目源码](https://github.com/ZJZwcn/LumaDeck) · [Windows x64 预览版下载](https://github.com/ZJZwcn/LumaDeck/releases/tag/v0.1.10)

## 先把鼠标放上去

澄控把 Alien Tools 的键盘灯光、散热和监测集中到了一个中文窗口。平时写代码，我只想知道机器忙不忙。编译时间突然变长，才有必要看曲线、温度和风扇读数。于是就有了两种尺寸：

![灵动岛收起和悬停展开，使用模拟读数](https://raw.githubusercontent.com/ZJZwcn/LumaDeck/v0.1.10/docs/widget-island.png)

收起时只显示 CPU 和 GPU 占用。悬停时胶囊向两边和下方展开，移开鼠标自动收起。按回车和 Esc 也能展开、收起，双击空白处回到主窗口。

这里有个取舍：我复用了主窗口和 WebView。这样用户正在编辑的方案、滚动位置和监测数据都可以留在原来的页面里。代价是主窗口用的边框、阴影和背景材质也可能一起跟过来。

## 第一刀切在 CSS，四角还是灰的

旧版为了让黑色胶囊有一点立体感，左右各空出 3 个 CSS 像素，还画了两道内描边和一道投影。我把这些装饰去掉，让黑色填满整个可用区域。下面是简化后的样式：

```css
:root.mini-window.island-window #widget {
  background: #000;
  box-shadow: none;
  top: 0;
  left: 0;
  width: 100%;
  height: 100dvh;
  border-radius: 30px;
  overflow: hidden;
}
```

胶囊变干净了，四角的灰块却还在。仔细看图，黑色轮廓是半圆，灰色轮廓却是小圆角矩形。两条边的弧度完全不同。这让我开始查承载网页的 Windows 窗口。

## 同一个挂件，为什么有两组尺寸？

在这台 Windows 11 电脑上，系统缩放为 125%。收起时设计尺寸为 228 × 48，换算成物理像素应该是 285 × 60。我把窗口外框和网页能用的客户区分别量了一次：

| 收起状态 | 窗口外框 | 客户区 |
| --- | --- | --- |
| 0.1.9 | 303 × 70 | 285 × 60 |
| 0.1.10 | 285 × 60 | 285 × 60 |

在这个项目中，Tao 的无标题栏窗口仍然保留了阴影和调整大小的空间。进入灵动岛前，先记住主窗口的状态，再关掉这两项，最后才计算挂件尺寸：

```rust
self.island_frame = Some((win.has_undecorated_shadow(), win.is_resizable()));
win.set_undecorated_shadow(false);
win.set_resizable(false);
self.chrome(win, true);
```

尺寸终于对齐了。再拍一张白底图，阴影居然还有。最后一步在 Windows 桌面窗口管理器（DWM）：灵动岛使用 `DWMNCRP_DISABLED` 停用非客户区绘制，设置 `DWMWCP_DONOTROUND`，让 WebView 独自画胶囊圆角。更新背景材质后也要确保这项约束仍然生效。返回主窗口时，恢复之前的阴影、缩放能力和系统圆角。

[完整 Rust 实现：src/widget.rs](https://github.com/ZJZwcn/LumaDeck/blob/v0.1.10/src/widget.rs)

## 怎么确认它真的消失了？

先画一张已知背景，让真实的 WebView2 窗口在上面展开、收起。每次截取同一块 508 × 300 的画面，用窗口坐标排除挂件本身，再把剩余像素和原图比较。任何一个 RGB 通道发生变化，就记一个点。

白底下，旧版的窗口外有 **48,615** 个点发生变化，新版是 **0**。彩色背景、条纹背景和展开状态也检查了。这个数字只回答一件事：本次截图中，窗口外有没有被额外画东西。圆角本身的抗锯齿仍然保留。

## 想看玻璃折射，换另一种挂件

打开「偏好设置 → 外观与启动」，开启「最小化为桌面挂件」，选择喜欢的形式并保存，点右上角的减号就能试。

![偏好设置中的两种挂件形式](https://raw.githubusercontent.com/ZJZwcn/LumaDeck/v0.1.10/docs/widget-choices.png)

我还用蓝白竖条和橙色横线试了液态玻璃。看下面两张图的边缘，直线靠近圆角时会弯，调高模糊程度后，玻璃里面的条纹变柔，外面的线和上面的数字依然清楚。

![同一条纹背景，左侧磨砂较轻，右侧较强](https://raw.githubusercontent.com/ZJZwcn/LumaDeck/v0.1.10/docs/widget-refraction.png)

真实桌面折射默认关闭。开启后，玻璃挂件只在本机内存中处理自己覆盖的区域。为避免把自身重复画入背景，部分截图和录屏可能看不到它。需要录屏时可以关闭折射。灵动岛本身不需要读取桌面画面。

本文图片用实际界面配合模拟指标和专门绘制的背景拍摄。温度和转速仅用于演示布局。想复查这个问题，可以先把挂件拖到空白文档上，再慢慢移到彩色图片上：这两种背景往往能暴露完全不同的边缘问题。
