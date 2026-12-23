// What the app says outside its pages: while it opens, in the tray, before it closes. Core and its
// words (packages/words) are not there yet when some of this is said, so these few live here. The
// English sentence is the key, as everywhere.
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const books = {
  ko: {
    Aibo: '아이보',
    'Opening Aibo': '아이보를 여는 중이에요',
    'The first time can take a minute': '처음 열 때는 1분쯤 걸릴 수 있어요',
    'Aibo · No connection': '아이보 · 연결 오류',
    "Can't reach Aibo": '아이보에 연결할 수 없어요',
    'Check that Aibo Core is running and that you are online.':
      'Aibo Core가 실행 중인지, 네트워크에 연결되어 있는지 확인하세요.',
    'Try again': '다시 시도',
    "Aibo couldn't open.": '아이보를 열 수 없어요.',
    "The server behind this window has stopped or didn't start. Check that port 4317 is free and that your Windows account can write to its folder, then open Aibo again.":
      '이 창에 필요한 서버가 중지되었거나 시작되지 않았어요. 포트 4317이 비어 있는지, Windows 계정에서 저장 폴더에 쓸 수 있는지 확인한 뒤 다시 열어 주세요.',
    'Open Aibo': '아이보 열기',
    Quit: '끝내기',
    'Aibo is still running': '아이보는 계속 켜져 있어요',
    'You can go on from your phone. To quit, click Aibo at the right end of the taskbar.':
      '휴대폰에서 이어서 쓸 수 있어요. 끄려면 작업 표시줄 오른쪽의 아이보를 누르세요.',
    '{count} sessions are at work': '세션 {count}개가 일하고 있어요',
    '“{name}” is at work': '‘{name}’ 일을 하고 있어요',
    'A session': '세션',
    'If you close Aibo it stops there. The conversation is kept, so you can open it again and go on.':
      '끄면 거기서 멈춰요. 대화는 남아 있어서 다음에 이어서 열 수 있어요.',
    'Minimise and keep working': '창만 내리고 계속하기',
    'Stop and close': '멈추고 끄기',
    Cancel: '취소',
    'Keep it running': '계속 켜 두기',
    'Choose a Live2D model folder': 'Live2D 모델 폴더 선택',
    'Choose a Piper voice folder': 'Piper 음성 폴더 선택',
    'Choose a work folder': '작업 폴더 선택'
  },
  ja: {
    'Opening Aibo': 'Aiboを開いています',
    'The first time can take a minute': '最初は1分ほどかかることがあります',
    'Aibo · No connection': 'Aibo · 接続エラー',
    "Can't reach Aibo": 'Aiboに接続できません',
    'Check that Aibo Core is running and that you are online.':
      'Aibo Coreが動いているか、ネットワークにつながっているかを確認してください。',
    'Try again': 'もう一度試す',
    "Aibo couldn't open.": 'Aiboを開けませんでした。',
    "The server behind this window has stopped or didn't start. Check that port 4317 is free and that your Windows account can write to its folder, then open Aibo again.":
      'このウィンドウに必要なサーバーが止まったか、起動しませんでした。ポート4317が空いているか、Windowsアカウントで保存先のフォルダーに書き込めるかを確認して、もう一度開いてください。',
    'Open Aibo': 'Aiboを開く',
    Quit: '終了',
    'Aibo is still running': 'Aiboは動き続けています',
    'You can go on from your phone. To quit, click Aibo at the right end of the taskbar.':
      'スマホから続けて使えます。終了するには、タスクバーの右側にあるAiboをクリックしてください。',
    '{count} sessions are at work': '{count}件のセッションが作業中です',
    '“{name}” is at work': '「{name}」が作業中です',
    'A session': 'セッション',
    'If you close Aibo it stops there. The conversation is kept, so you can open it again and go on.':
      '閉じるとそこで止まります。会話は残るので、あとで開いて続けられます。',
    'Minimise and keep working': '最小化して続ける',
    'Stop and close': '止めて閉じる',
    Cancel: 'キャンセル',
    'Keep it running': 'このまま続ける',
    'Choose a Live2D model folder': 'Live2Dモデルのフォルダーを選択',
    'Choose a Piper voice folder': 'Piper音声のフォルダーを選択',
    'Choose a work folder': '作業フォルダーを選択'
  },
  zh: {
    'Opening Aibo': '正在打开 Aibo',
    'The first time can take a minute': '第一次打开可能需要一分钟左右',
    'Aibo · No connection': 'Aibo · 无法连接',
    "Can't reach Aibo": '无法连接到 Aibo',
    'Check that Aibo Core is running and that you are online.':
      '请确认 Aibo Core 正在运行，并且网络已连接。',
    'Try again': '重试',
    "Aibo couldn't open.": '无法打开 Aibo。',
    "The server behind this window has stopped or didn't start. Check that port 4317 is free and that your Windows account can write to its folder, then open Aibo again.":
      '这个窗口需要的服务器已停止或没有启动。请确认端口 4317 未被占用，并且当前 Windows 帐户可以写入保存文件夹，然后重新打开。',
    'Open Aibo': '打开 Aibo',
    Quit: '退出',
    'Aibo is still running': 'Aibo 仍在运行',
    'You can go on from your phone. To quit, click Aibo at the right end of the taskbar.':
      '可以在手机上继续使用。要退出，请点击任务栏右侧的 Aibo。',
    '{count} sessions are at work': '有 {count} 个会话正在工作',
    '“{name}” is at work': '“{name}”正在工作',
    'A session': '会话',
    'If you close Aibo it stops there. The conversation is kept, so you can open it again and go on.':
      '关闭后会在这里停下。对话会保留，之后可以重新打开继续。',
    'Minimise and keep working': '最小化并继续',
    'Stop and close': '停止并关闭',
    Cancel: '取消',
    'Keep it running': '继续运行',
    'Choose a Live2D model folder': '选择 Live2D 模型文件夹',
    'Choose a Piper voice folder': '选择 Piper 语音文件夹',
    'Choose a work folder': '选择工作文件夹'
  }
}
let current = 'en'
const speak = (language) => {
  if (language === 'en' || Object.hasOwn(books, language)) current = language
}
/** What the person chose last time, as Core keeps it (apps/core/src/language.ts). */
function remember(dataRoot) {
  try {
    speak(readFileSync(join(dataRoot, 'language'), 'utf8').trim())
  } catch {
    // Nobody has chosen yet.
  }
}
const tr = (text, values = {}) =>
  (books[current]?.[text] ?? text).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''))

module.exports = { books, remember, speak, tr, spoken: () => current }
