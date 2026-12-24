<p align="right"><a href="README.md">English</a> · <a href="README.ko.md">한국어</a> · <b>日本語</b> · <a href="README.zh.md">简体中文</a></p>

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/hero.ja.phone.svg">
  <img src="docs/brand/hero.ja.svg" width="100%" alt="Aibo。この世界線では、呼べば応える。">
</picture>

<h3 align="center">画面の中のキャラクターと話しながら、一緒に仕事をするPCアプリです。</h3>

<p align="center">
  <a href="https://github.com/smilish67/aibo/releases/latest"><img src="docs/brand/get.ja.svg" height="50" alt="Windows版をダウンロード"></a>
</p>
<p align="center">オープンソース · 無料 · <a href="#サンプルキャラクターについて">サンプルキャラクターは非公式のファン作品です（収益なし）</a></p>

<!-- DEMO: 動画ができたら下の<picture>と入れ替えます。やり方はREADME.mdにあります。 -->
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/look.phone.webp">
  <img src="docs/brand/look.webp" width="100%" alt="PC画面の右に立つキャラクターが吹き出しで答えている。手前のiPhoneでは同じキャラクターが画面いっぱいに立ち、字幕つきで話している。">
</picture>

<p align="center"><sub>作者のPCとiPhoneです。キャラクターは別に入れたもので、プロジェクトと会話はテスト用です。画面は今のところ韓国語です。</sub></p>

## 話しかけると、こうなります

チャット欄はありません。呼べば声と字幕で答えます。話の途中で割り込んでも大丈夫です。

### 「サブスクの決済サービスを比べて」

調査がキャンバスに地図のように広がります。何を見つけ、何をなぜ外したのかがそのまま見えます。終わると、結論が先頭にあるひとつの文書にまとまります。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/research.webp">
  <img src="docs/brand/research.wide.webp" width="100%" alt="キャンバスに置かれた調査文書と、結論から始まる決済サービスの比較文書。">
</picture>

### 「締め切りをタイムラインで見せて」

ない画面は、その場で作ります。本物の課題が入っているので、ここで状態を変えれば課題も変わります。見た目は言葉で直せます。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/view.webp">
  <img src="docs/brand/view.wide.webp" width="100%" alt="Aiboが作った締め切りのタイムラインと、同じ課題が並ぶ課題一覧。">
</picture>

### 「できたらプッシュしておいて」

時間のかかる作業はAGYやCodexのようなコーディングエージェントに任せて、そのあいだも話を続けられます。取り消せないことは、する前に必ず聞きます。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/permit.webp">
  <img src="docs/brand/permit.wide.webp" width="100%" alt="作業を任せられるAGY、Codex、ターミナルの一覧。隣でAiboがリモートリポジトリに上げてよいか尋ね、実行するコマンドを見せている。">
</picture>

### 「比較は先に表で見せて」

言ったことや直したことから好みを覚え、自信がないときは翌朝にひとつだけ聞きます。記憶は自分のPCにあるMarkdownファイルなので、読むのも、直すのも、消すのも自由です。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/memory.webp">
  <img src="docs/brand/memory.wide.webp" width="100%" alt="決定、好み、学んだこと、事実に分かれた記憶の一覧。隣でAiboが、これからもこうするか尋ねている。">
</picture>

### 「このお店でこれを注文して」

ウェブページを代わりに操作します。ほかのWindowsアプリも、ウィンドウを前に出さずに後ろで使います。手がどこへ向かうのか見えて、いつでも止められます。注文や送信の前には必ず聞きます。ログインは自分でします。

<!-- PICTURE web.wide.webp, web.webp: README.mdを参照
<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/web.webp">
  <img src="docs/brand/web.wide.webp" width="100%" alt="お店のページの注文ボタンの前で止まったAiboの手。隣で注文してよいか尋ねている。">
</picture> -->

### 「ちょっと出かけてくる」

iPhoneのホーム画面から、同じ会話を続けられます。課題を見て、PCで動いている作業を引き継ぎ、Aiboの質問に答えます。

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/phone.webp">
  <img src="docs/brand/phone.wide.webp" width="100%" alt="iPhoneの画面が四つ。今日確認すること、字幕つきで話すキャラクター、課題一覧、プロジェクトの地図。">
</picture>

## はじめかた

1. **ダウンロード。** [Windows用ZIP](https://github.com/smilish67/aibo/releases/latest)を展開して`Aibo.exe`を開きます。署名のないアプリなので、Windowsが一度止めます。**詳細情報 → 実行**を押すと開きます。初回は1分ほどかかることがあります。
2. **エージェントにログイン。** [AGY](https://antigravity.google/docs/getting-started/?tab=cli)(Google)か[Codex](https://github.com/openai/codex)(OpenAI)のどちらかをPCに入れてログインします。Aiboが自分で見つけて接続します。Aiboは無料です。会話と作業には、そのアカウントの利用枠を使います。
3. **話しかける。** 最初は英語で開きます。最初の画面の下で**日本語**を選ぶと、すぐに切り替わります。それから右下の欄に「こんにちは」と書いてみてください。

<details>
<summary><b>キャラクターと声を入れる</b></summary>
<br>

ダウンロードしたファイルには、キャラクターも声も入っていません。自分が使ってよいものを入れます。

1. **キャラクター工房**で**Live2Dフォルダーを読み込む**を押し、`.model3.json`のあるフォルダーを選びます。モデルがなければ[Live2D公式サンプル](https://www.live2d.com/learn/sample/)があります。最初のキャラクターは、そのまま使用中になります。
2. 工房の**キャラクターを動かすファイル**で、3つのファイル（[`pixi.min.js`](https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js)、[`live2dcubismcore.min.js`](https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js)、[`pixi-live2d-display-cubism4.min.js`](https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js)）の**入手**を押してCtrl+Sで保存し、**保存したファイルを追加**を押します。

声は、Windowsに入っている音声か[Piper](https://github.com/OHF-Voice/piper1-gpl)の音声から選びます。詳しい手順は[PCガイド](docs/ux/desktop-pc.md)(英語)にあります。

</details>

<details>
<summary><b>iPhoneで開く</b></summary>
<br>

1. PCとiPhoneに[Tailscale](https://tailscale.com/download)を入れ、同じアカウントでログインします。
2. Aiboの左下にある電話のボタンを押し、QRコードをiPhoneのカメラで読み取ります。
3. Safariの共有メニューで**ホーム画面に追加**を選びます。

インターネットには公開されず、自分の端末どうしだけがつながります。PCの電源は入れておきます。

</details>

<details>
<summary><b>ソースから動かす</b></summary>
<br>

Node 22.17以上が必要です。

```sh
npm ci
npm run build -w @aibo/canvas-bridge -w @aibo/desktop
npm run dev
```

コードの確認は`npm run verify`、画面の確認は`npm run test:ux`と`npm run test:mobile`です。何人かで使うサーバーは`docker compose up -d --build --wait`で起動し、[運用ガイド](docs/operations.md)に従います。Windowsアプリの作り方は[こちら](apps/desktop/native/README.md#self-contained-windows-local-review-edition)です。

</details>

## できること、まだのこと

| できます                                                     | まだです                                                |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| 日本語、英語、韓国語、中国語で使い、話し、字幕を出す         | **マイク**で話すには、音声認識を別に入れます            |
| 自分のLive2Dキャラクターと声に替える                         | ほかの**Windowsアプリ**は、試験用のアプリでだけ確認済み |
| 調査、文書、課題、ターミナル、ウェブをひとつの画面で         | **本物のiPhone**ではまだ試していません                  |
| 話しているあいだに文書や画面を作成。途中で言葉で変えられます | 最初のひと言まで、ふつう**2〜4秒**かかります            |
| ウェブやほかのアプリの操作。取り消せないことは先に確認       | 文書や画面ができあがるまでは、**30秒〜1分**かかります   |
| 資料と記憶は自分のPCに保存                                   | **Mac**と**Linux**のアプリはありません                  |

会話と、そこで見せた資料は、自分が選んだモデル(AGY、Codex)に送られます。いまの進み具合は[ボード](https://github.com/users/smilish67/projects/7/views/2)で見られます。

## しくみ

<picture>
  <source media="(max-width: 600px)" srcset="docs/brand/how.ja.phone.svg">
  <img src="docs/brand/how.ja.svg" width="100%" alt="自分とiPhoneがAiboと話し、Aiboがキャンバス、ターミナル、ウェブ、記憶を使う。">
</picture>

ElectronアプリがPCの中でサーバー(Node、SQLite)を一緒に動かし、モデルにはすでに入っているCLIでつなぎます。Aiboはひとつのセッションを続けながら、人と同じ画面と道具を使います。[方向](docs/direction.md) · [構造](docs/interfaces.md) · [確認したこと](docs/ux/verification.md)(英語)

## サンプルキャラクターについて

Aiboは誰でも自分のキャラクターを使えるオープンソースのアプリです。ソニーのロボットaiboとは関係ありません。

> [!IMPORTANT]
> **非公式のファン作品です。** サンプルのアマデウス（牧瀬紅莉栖）は、STEINS;GATEのファンが再現したものです。MAGES.、ニトロプラスをはじめとする権利者とは関係がなく、許可や承認も受けていません。
>
> **このキャラクターで収益を得ていません。** 販売や広告掲載は行わず、寄付も受け付けていません。
>
> **キャラクターは権利者のものです。** STEINS;GATE ©MAGES./NITRO PLUS。作品の名前とキャラクターに、このコードのライセンスは適用されません。キャラクターや声のファイルは配布しません。
>
> **権利者から要請があれば** このキャラクターの使用と配布を直ちに停止します。Aiboの開発と配布は継続します。[Issue](https://github.com/smilish67/aibo/issues)でお知らせください。

## ライセンスと感謝

全体は[AGPL-3.0](LICENSE)です。`apps/mobile`と、`packages`の`adapters`、`canvas-bridge`、`client`、`protocol`はMITです。取り入れたコードと表記は[NOTICE](NOTICE.md)にあります。

[Orca](https://github.com/stablyai/orca) · [Plane](https://github.com/makeplane/plane) · [Buzz](https://github.com/block/buzz-app) · [AFFiNE · BlockSuite](https://github.com/toeverything/AFFiNE) · [Pretendard](https://github.com/orioncactus/pretendard)

<p align="center"><sub>1.261213は、最初のコミットの日です。</sub></p>
