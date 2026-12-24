<p align="right"><a href="README.md">English</a> · <a href="README.ko.md">한국어</a> · <a href="README.ja.md">日本語</a> · <b>简体中文</b></p>

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/hero.zh.phone.svg">
  <img src="docs/brand/hero.zh.svg" width="100%" alt="Aibo。这条世界线上，呼唤必有回应。">
</picture>

<h3 align="center">和屏幕里的角色聊天，一起把事情做完的 PC 应用。</h3>

<p align="center">
  <a href="https://github.com/smilish67/aibo/releases/latest"><img src="docs/brand/get.zh.svg" height="50" alt="下载 Windows 版"></a>
</p>
<p align="center">开源 · 免费 · <a href="#关于示例角色">示例角色为非官方粉丝作品，不盈利</a></p>

<!-- DEMO: 视频准备好后替换下面的 <picture>，方法见 README.md。 -->
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/look.phone.webp">
  <img src="docs/brand/look.webp" width="100%" alt="站在 PC 屏幕右侧的角色用气泡回答。前面的 iPhone 上，同一个角色占满屏幕，带字幕说话。">
</picture>

<p align="center"><sub>这是作者自己的 PC 和 iPhone。角色是另外放入的，项目和对话仅供测试。界面目前是韩语。</sub></p>

## 说一句，就会这样

没有聊天窗口。叫一声，就用声音和字幕回答你。说到一半也可以随时插话。

### “帮我比较一下订阅支付服务”

调研过程会像地图一样在画布上展开。找到了什么、为什么排除了什么，都看得见。结束后会收成一份文档，结论写在最前面。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/research.webp">
  <img src="docs/brand/research.wide.webp" width="100%" alt="画布上的调研文档，以及一份从结论写起的支付服务比较。">
</picture>

### “把截止日期做成时间线给我看”

没有的画面，当场就做出来。里面是真正的事项，在这里改状态，事项也会跟着改。样子可以用说的来调整。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/view.webp">
  <img src="docs/brand/view.wide.webp" width="100%" alt="Aibo 做的截止日期时间线，旁边是包含同样事项的列表。">
</picture>

### “做完就推送上去”

耗时的工作交给 AGY、Codex 这样的编程智能体，这期间你们可以继续聊。凡是无法撤销的事，动手之前一定会先问你。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/permit.webp">
  <img src="docs/brand/permit.wide.webp" width="100%" alt="可以交办工作的 AGY、Codex 和终端。旁边 Aibo 正在询问是否推送到远程仓库，并显示要执行的命令。">
</picture>

### “做比较时先给我看表格”

它会从你说的话和你改过的地方学习你的喜好。拿不准时，第二天早上只问一个问题。记忆是你 PC 上的 Markdown 文件，随时可以看、可以改、可以删。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/memory.webp">
  <img src="docs/brand/memory.wide.webp" width="100%" alt="按决定、喜好、经验、事实分类的记忆列表。旁边 Aibo 在问以后是否都这样做。">
</picture>

### “在这家店帮我下单”

它会替你操作网页。其他 Windows 程序也一样，在后台使用，不会把窗口弹到前面。它的手移到哪里都看得见，随时可以叫停。下单或发送之前一定会先问。登录由你自己来。

<!-- PICTURE web.wide.webp, web.webp: 见 README.md
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/web.webp">
  <img src="docs/brand/web.wide.webp" width="100%" alt="Aibo 的手停在商店页面的下单按钮前，旁边在问是否下单。">
</picture> -->

### “我出门了”

在 iPhone 主屏幕上可以接着聊同一段对话。查看事项，接手 PC 上正在进行的工作，回答 Aibo 的提问。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/phone.webp">
  <img src="docs/brand/phone.wide.webp" width="100%" alt="四个 iPhone 画面：今天要确认的事、带字幕说话的角色、事项列表和项目地图。">
</picture>

## 开始使用

1. **下载。** 解压 [Windows 版 ZIP](https://github.com/smilish67/aibo/releases/latest)，打开 `Aibo.exe`。这个应用没有签名，Windows 会拦一次，点 **更多信息 → 仍要运行** 即可。第一次打开可能需要一分钟左右。
2. **登录智能体。** 在 PC 上安装 [AGY](https://antigravity.google/docs/getting-started/?tab=cli)（Google）或 [Codex](https://github.com/openai/codex)（OpenAI）并登录。Aibo 会自己找到并连接它。Aibo 本身免费，聊天和工作会消耗该账号的额度。
3. **打个招呼。** 首次打开是英文。在第一个画面下方选 **简体中文**，马上就会切换。然后在右下角的输入框里写一句“你好”。

<details>
<summary><b>放入角色和声音</b></summary>
<br>

下载的文件里没有角色，也没有声音。请放入你有权使用的素材。

1. 在 **角色工坊** 里点 **导入 Live2D 文件夹**，选择含有 `.model3.json` 的文件夹。没有模型的话，可以用 [Live2D 官方示例](https://www.live2d.com/zh-CHS/learn/sample/)。第一个角色会直接成为当前角色。
2. 在工坊的 **让角色动起来的文件** 里，对三个文件（[`pixi.min.js`](https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js)、[`live2dcubismcore.min.js`](https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js)、[`pixi-live2d-display-cubism4.min.js`](https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js)）分别点 **获取**，按 Ctrl+S 保存，再点 **添加已保存的文件**。

声音可以选 Windows 自带的语音，或 [Piper](https://github.com/OHF-Voice/piper1-gpl) 的语音。详细步骤见 [PC 指南](docs/ux/desktop-pc.md)（英文）。

</details>

<details>
<summary><b>在 iPhone 上打开</b></summary>
<br>

1. 在 PC 和 iPhone 上安装 [Tailscale](https://tailscale.com/download)，用同一个账号登录。
2. 点 Aibo 左下角的手机按钮，用 iPhone 相机扫描二维码。
3. 在 Safari 的共享菜单里选择 **添加到主屏幕**。

不会对互联网公开，只有你自己的设备之间能连接。PC 需要保持开机。

</details>

<details>
<summary><b>从源码运行</b></summary>
<br>

需要 Node 22.17 或更高版本。

```sh
npm ci
npm run build -w @aibo/canvas-bridge -w @aibo/desktop
npm run dev
```

代码检查用 `npm run verify`，界面检查用 `npm run test:ux` 和 `npm run test:mobile`。多人使用的服务器用 `docker compose up -d --build --wait` 启动，并参照[运维指南](docs/operations.md)。自己构建 Windows 应用的方法在[这里](apps/desktop/native/README.md#self-contained-windows-local-review-edition)。

</details>

## 能做的，还不行的

| 能做                                         | 还不行                                      |
| -------------------------------------------- | ------------------------------------------- |
| 用中文、英语、日语、韩语使用、说话和看字幕   | 用**麦克风**说话需要另外安装语音识别        |
| 换成你自己的 Live2D 角色和声音               | 其他 **Windows 程序**目前只用测试程序验证过 |
| 调研、文档、事项、终端、网页都在一个画面里   | 还没有在**真正的 iPhone** 上试过            |
| 一边聊天一边制作文档和页面，中途可以随时改口 | 第一句回答通常要等 **2 到 4 秒**            |
| 代你操作网页和其他程序，无法撤销的事先问     | 文档或页面做完需要 **30 秒到 1 分钟**       |
| 资料和记忆保存在你的 PC 上                   | 没有 **Mac** 和 **Linux** 版                |

你说的话和给它看的资料会发送给你选择的模型（AGY、Codex）。目前的进展可以在[看板](https://github.com/users/smilish67/projects/7/views/2)上查看。

## 工作原理

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/how.zh.phone.svg">
  <img src="docs/brand/how.zh.svg" width="100%" alt="你和 iPhone 与 Aibo 对话，Aibo 使用画布、终端、网页和记忆。">
</picture>

Electron 应用在 PC 内同时运行一个服务器（Node、SQLite），并通过你已安装的 CLI 连接模型。Aibo 一直延续同一个会话，和你使用同样的画面与工具。[方向](docs/direction.md) · [结构](docs/interfaces.md) · [验证过的内容](docs/ux/verification.md)（英文）

## 关于示例角色

Aibo 是一款开源应用，任何人都可以使用自己的角色。Aibo 与索尼的机器人 aibo 无关。

> [!IMPORTANT]
> **非官方粉丝作品。** 示例角色 Amadeus（牧濑红莉栖）由 STEINS;GATE 的粉丝制作，与 MAGES.、Nitroplus 等权利方无关，也未获得其许可或认可。
>
> **不靠这个角色盈利。** 不出售该角色，不投放广告，也不接受赞助。
>
> **角色属于权利方。** STEINS;GATE ©MAGES./NITRO PLUS。本代码的许可证不适用于作品的名称和角色。这里不提供角色和声音文件。
>
> **如果权利方提出要求，** 我们会立即停止使用和分发这个角色。Aibo 应用会继续开发和发布。请通过 [issue](https://github.com/smilish67/aibo/issues) 联系我们。

## 许可证与致谢

整体采用 [AGPL-3.0](LICENSE)。`apps/mobile` 以及 `packages` 中的 `adapters`、`canvas-bridge`、`client`、`protocol` 采用 MIT。引用的代码和声明见 [NOTICE](NOTICE.md)。

[Orca](https://github.com/stablyai/orca) · [Plane](https://github.com/makeplane/plane) · [Buzz](https://github.com/block/buzz-app) · [AFFiNE · BlockSuite](https://github.com/toeverything/AFFiNE) · [Pretendard](https://github.com/orioncactus/pretendard)

<p align="center"><sub>1.261213 是第一次提交的日期。</sub></p>
