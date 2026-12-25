import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { unread } from '../../../apps/core/src/desk/unread.ts'

// What Aibo hears about a view it has drawn. A mistake that is missed is a pity, a mistake that isn't
// one sends it off repairing something that was meant.
const wrong = {
  'words on words':
    '<div style="position:relative;height:40px"><span style="position:absolute;left:0">첫 번째 글자</span><span style="position:absolute;left:40px">두 번째 글자</span></div>',
  'a label on a thin bar':
    '<div style="position:relative;height:24px"><i style="position:absolute;left:0;top:9px;width:300px;height:5px;background:#8fb2f2"></i><span style="position:absolute;left:60px;top:2px">12. 21.</span></div>',
  'a line down through a word':
    '<div style="position:relative;height:24px"><span>결제 화면 만들기</span><i style="position:absolute;left:40px;top:0;width:1px;height:24px;background:#8fb2f2"></i></div>',
  'cut off by its box':
    '<div style="width:80px;overflow:hidden;white-space:nowrap">지도에서 경로가 끊겨 보이는 문제</div>',
  'beyond the right edge':
    '<div style="white-space:nowrap;margin-left:500px">아주 긴 제목이 오른쪽 밖으로 나가 버린다</div>',
  'beyond the left edge': '<div style="margin-left:-60px">왼쪽으로 나간 글</div>',
  'too long for its chip':
    '<div style="display:inline-block;width:60px;white-space:nowrap;background:#8fb2f2;color:#000">담당자 확인 대기 중</div>',
  'cut off in a drawing':
    '<svg width="300" height="40" viewBox="0 0 300 40"><text x="270" y="20" fill="#fff" font-size="13">12월 31일</text></svg>',
  'a curve through a label':
    '<svg width="300" height="80"><path d="M0 70 C100 0 200 0 300 70" stroke="#8fb2f2" stroke-width="2" fill="none"/><text x="120" y="24" fill="#fff" font-size="13">가장 높은 날</text></svg>',
  'two labels of an axis':
    '<svg width="300" height="40"><text x="20" y="20" fill="#fff" font-size="13">12월 24일</text><text x="50" y="20" fill="#fff" font-size="13">12월 25일</text></svg>',
  'a border through a word':
    '<div style="position:relative;height:30px"><div style="position:absolute;left:30px;top:-6px;width:120px;height:18px;border:1px solid #fff"></div><span>경계선이 지나가는 글</span></div>',
  // Both happened: a colour that is not there, and one that a veil lets through.
  'white on a white button':
    '<button style="background:#f2f2f5;color:var(--missing, #fff)">이 안으로 고르기</button>',
  'pale on a pale veil':
    '<div style="background:#fff;padding:6px"><span style="display:block;background:#f2f2f580;color:color-mix(in srgb, #fff 96%, #000)">거의 안 보이는 글</span></div>'
}
const fine = {
  'plain text':
    '<h2>제목</h2><p>문단이 하나 있고 <b>굵은 글</b>과 <a href="#">링크</a>가 있다. 두 줄이 될 만큼 길게 써서 줄이 바뀌어도 괜찮은지 본다. 조금 더 길게 써 본다.</p>',
  'a table':
    '<table><tr><th>이름</th><th>날짜</th></tr><tr><td>결제</td><td>12. 26.</td></tr><tr><td>배포</td><td>12. 27.</td></tr></table>',
  'a label within a bar':
    '<div style="background:#8fb2f2;color:#000;width:200px;padding:3px 8px;border-radius:6px">진행 중 3</div>',
  'a label laid over a tall bar':
    '<div style="position:relative;height:28px"><i style="position:absolute;inset:0 auto 0 0;width:300px;background:#212128"></i><span style="position:absolute;left:10px;top:4px">안에 있는 글</span></div>',
  'a pale band behind':
    '<div style="position:relative;height:24px"><i style="position:absolute;left:30px;top:0;width:20px;height:24px;background:#f1c96126"></i><span>주말이 지나가는 글</span></div>',
  'ends in dots':
    '<div style="width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">지도에서 경로가 끊겨 보이는 문제</div>',
  'two lines and dots':
    '<div style="width:120px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2">지도에서 경로가 끊겨 보이는 문제를 고치고 다시 확인해서 알려 주기로 했다</div>',
  'scrolls sideways':
    '<div style="width:200px;overflow-x:auto;white-space:nowrap">옆으로 밀어 볼 수 있는 아주 긴 줄이 여기에 있고 끝까지 이어진다</div>',
  'folded away':
    '<div style="height:0;overflow:hidden">접혀 있는 글</div><details><summary>더 보기</summary><p>안쪽 글</p></details>',
  'for screen readers':
    '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">읽어 주는 말</span><p>보이는 말</p>',
  'turned on an axis':
    '<svg width="200" height="80"><g transform="translate(40,60) rotate(-45)"><text fill="#fff" font-size="12">12월 24일</text></g><g transform="translate(60,60) rotate(-45)"><text fill="#fff" font-size="12">12월 25일</text></g></svg>',
  'pale lines behind a chart':
    '<svg width="300" height="60"><line x1="0" y1="20" x2="300" y2="20" stroke="#ffffff17"/><text x="10" y="24" fill="#fff" font-size="12">20</text></svg>',
  'dot, bar, words':
    '<div style="display:flex;gap:8px;align-items:center"><i style="width:8px;height:8px;border-radius:50%;background:#68d7a1"></i>완료<b>2</b><i style="flex:1;height:6px;background:#68d7a1"></i>20%</div>',
  'buttons and fields':
    '<button>저장</button> <button>취소</button> <input value="적은 글"> <select><option>하나</option><option>둘</option></select>',
  'tight big number':
    '<div style="font-size:34px;line-height:1">20%</div><div style="font-size:12px;line-height:1.1">완료<br>진행</div>',
  'underlined and struck':
    '<p><u>밑줄</u> <s>지운 글</s></p><div style="border-bottom:1px solid #fff">줄 위에 선 글</div>',
  'hidden tooltip':
    '<div style="position:relative;height:20px">제목 글자<div style="position:absolute;left:0;top:0;opacity:0;background:#fff;color:#000">풍선 도움말</div></div>',
  'a wheel':
    '<svg width="120" height="120"><circle cx="60" cy="60" r="50" stroke="#68d7a1" stroke-width="10" fill="none"/><text x="60" y="66" text-anchor="middle" fill="#fff" font-size="20">20%</text></svg>',
  'a line that ends behind a label':
    '<div style="position:relative;height:40px"><i style="position:absolute;left:60px;top:0;width:2px;height:40px;background:#fff"></i><span style="position:absolute;left:20px;top:8px;padding:2px 6px;background:#17171c">경로가 끊긴 문제</span></div>',
  'dark on a white button': '<button style="background:#f2f2f5;color:#16161b">이 안으로 고르기</button>',
  'dark on a bright veil':
    '<div style="background:#212128;padding:6px"><span style="display:block;background:#ffffffe0;color:#212128">밝은 판 위의 글</span></div>',
  'quiet on a panel':
    '<div style="background:#212128;color:#6d6d76;padding:6px">흐리게 둔 글</div><button disabled style="opacity:.45">아직 못 누름</button>',
  'on a gradient':
    '<div style="background:#fff linear-gradient(#212128,#17171d);color:#fff;padding:6px">그림 위의 글</div>',
  'sticks under a heading':
    '<div style="height:60px;overflow-y:auto"><div style="position:sticky;top:0;background:#212128">머리글</div><p>하나</p><p>둘</p><p>셋</p><p>넷</p></div>'
}

test('View · writing that cannot be read is found, and what is meant is left alone', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 300 } })
  const look = async (html) => {
    await page.setContent(
      `<!doctype html><html lang="ko"><style>*{box-sizing:border-box}html{padding:4px 16px 16px;background:#17171c}body{margin:0;color:#f2f2f5;font:14px/1.55 sans-serif;word-break:keep-all}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid #ffffff17}</style><body>${html}`
    )
    return page.evaluate('(' + unread + ')()')
  }
  for (const [name, html] of Object.entries(wrong))
    assert.equal((await look(html)).length, 1, name + ': ' + JSON.stringify(await look(html)))
  for (const [name, html] of Object.entries(fine)) assert.deepEqual(await look(html), [], name)
  assert.deepEqual(await look(wrong['a label on a thin bar']), ['Something is drawn across “12. 21.”'])
})
