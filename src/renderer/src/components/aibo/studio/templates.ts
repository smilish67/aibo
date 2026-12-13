import { MAX_SOURCE_BYTES, validSource } from './artifact'
import { translate } from '@/i18n/i18n'

export type AppTemplate = { title: string; html: string }
const style = `<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
body{margin:0;padding:clamp(16px,4vw,32px);font-size:14px;line-height:1.5}
h1{font-size:20px;line-height:1.3;margin:0 0 8px}
h2{margin:12px 0 4px;font-size:14px}p{margin:0 0 14px;color:var(--orca-muted-foreground)}
button,input,textarea,select{font:inherit;color:inherit;background:transparent;padding:6px 10px;border:1px solid var(--orca-border);border-radius:6px;max-width:100%}
button{cursor:pointer}button:hover,button[aria-pressed=true]{background:var(--orca-accent)}
section{margin-top:16px;padding:12px 0;border-top:1px solid var(--orca-border)}
textarea{resize:vertical;width:100%;display:block;margin-top:8px}
small{color:var(--orca-muted-foreground)}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
b{overflow-wrap:anywhere}
</style>`

const audio = `<!doctype html><html lang="ko">
${style}
<style>
audio,canvas{width:100%;display:block;margin:10px 0}
canvas{height:48px}canvas[hidden]{display:none}
label{display:flex;gap:6px;align-items:center}
</style>
<body>
<h1>음성 후보 비교</h1>
<p>같은 대사의 녹음을 골라 번갈아 재생하세요. 파일 정보와 평가, 메모를 기기에 저장합니다.</p>
<div class="row">
<input id="files" aria-label="녹음 파일" type="file" multiple accept="audio/*" hidden>
<button id="pick">녹음 추가</button>
<button id="clear">목록 비우기</button>
</div>
<main></main>
<script>
const main=document.querySelector('main')
const notes=new Map(aibo.load()||[])
const urls=new Set()
let current
document.querySelector('#pick').onclick=()=>document.querySelector('#files').click()
document.querySelector('#clear').onclick=()=>{
  main.replaceChildren()
  urls.forEach(url=>URL.revokeObjectURL(url))
  urls.clear()
}
async function waveform(file,canvas,status){
  if(file.size>16*1024*1024) return
  try{
    const ctx=new OfflineAudioContext(1,1,16000)
    const audio=await ctx.decodeAudioData(await file.arrayBuffer())
    const samples=audio.getChannelData(0)
    const step=Math.ceil(samples.length/200)
    const g=canvas.getContext('2d')
    g.fillStyle=getComputedStyle(document.documentElement).color
    for(let i=0;i<200;i++){
      let peak=0
      for(let j=i*step;j<Math.min((i+1)*step,samples.length);j++) peak=Math.max(peak,Math.abs(samples[j]))
      g.fillRect(i*4,48-peak*48,3,Math.max(2,peak*96))
    }
    canvas.hidden=false
    status.textContent=audio.duration.toFixed(1)+'초'
  }catch{
    status.textContent='파형을 표시할 수 없습니다.'
  }
}
function add(file){
  const key=JSON.stringify([file.name,file.size,file.lastModified])
  const {rating='',memo=''}=notes.get(key)||{}
  const row=document.createElement('section')
  row.innerHTML='<div class="row"><b></b><small></small></div><canvas width="800" height="96" hidden></canvas><audio controls preload="metadata"></audio><label>평가<select><option value="">보류</option><option>후보</option><option>선호</option><option>제외</option></select></label><textarea maxlength="500" rows="2" aria-label="청취 메모" placeholder="발음, 억양, 잡음 등 들리는 차이를 적으세요."></textarea>'
  row.querySelector('b').textContent=file.name
  const player=row.querySelector('audio')
  player.src=URL.createObjectURL(file)
  urls.add(player.src)
  player.onplay=()=>{
    if(current&&current!==player) current.pause()
    current=player
  }
  const score=row.querySelector('select')
  const text=row.querySelector('textarea')
  score.value=rating
  text.value=memo
  function save(){
    notes.set(key,{rating:score.value,memo:text.value})
    try { aibo.save([...notes]) }
    catch { row.querySelector('small').textContent='메모 저장 한도를 넘었습니다.' }
  }
  score.onchange=save
  text.oninput=save
  main.append(row)
  waveform(file,row.querySelector('canvas'),row.querySelector('small'))
}
document.querySelector('#files').onchange=e=>{
  for(const file of e.target.files) if(file.type.startsWith('audio/')) add(file)
  e.target.value=''
}
</script>
</body></html>`

const finder = `<!doctype html><html lang="ko">
${style}
<style>
input{width:100%}
button{text-align:left;width:100%;display:block;overflow-wrap:anywhere;margin:6px 0}
</style>
<body>
<h1>이 영역에서 찾기</h1>
<p>자료 연결에서 고른 항목의 제목을 검색하고 원문을 여세요.</p>
<input id="keyword" aria-label="검색" type="search" placeholder="티켓, 자료, 세션 제목 검색">
<main></main>
<script>
const field=document.querySelector('#keyword')
const list=document.querySelector('main')
const names={sessions:'세션',tickets:'티켓',arcadia:'아르카디아',files:'파일',calendar:'일정'}
function render(){
  list.replaceChildren()
  for(const [kind,name] of Object.entries(names)){
    const matches=aibo.list(kind).filter(item=>item.title.toLowerCase().includes(field.value.trim().toLowerCase()))
    if(!matches.length) continue
    const heading=document.createElement('h2')
    heading.textContent=name+' · '+matches.length
    list.append(heading)
    for(const item of matches){
      const button=document.createElement('button')
      button.textContent=item.title
      button.onclick=()=>aibo.open(kind,item.id)
      list.append(button)
    }
  }
  if(!list.children.length) list.textContent=field.value?'검색 결과가 없습니다.':'표시할 자료가 없습니다.'
}
field.oninput=render
window.addEventListener('aibochange',render)
render()
</script>
</body></html>`

const checklist = `<!doctype html><html lang="ko">
${style}
<style>
.row input[type=text]{flex:1;min-width:80px}
section label{flex:1;overflow-wrap:anywhere}
input:checked+span{text-decoration:line-through;color:var(--orca-muted-foreground)}
</style>
<body>
<h1>검토 체크리스트</h1>
<p id="count"></p>
<div class="row"><input type="text" id="item" maxlength="180" aria-label="검토 항목" placeholder="확인할 항목을 적으세요"><button id="add">추가</button></div>
<main></main>
<script>
let rows=aibo.load()||[]
const field=document.querySelector('#item')
function draw(){
  const list=document.querySelector('main')
  list.replaceChildren()
  document.querySelector('#count').textContent=rows.filter(item=>item.done).length+' / '+rows.length+'개 확인'
  rows.forEach((item,index)=>{
    const row=document.createElement('section')
    row.className='row'
    row.innerHTML='<label><input type="checkbox"> <span></span></label><button>삭제</button>'
    row.querySelector('span').textContent=item.title
    row.querySelector('input').checked=item.done
    row.querySelector('input').onchange=e=>{item.done=e.target.checked;save()}
    row.querySelector('button').onclick=()=>{rows.splice(index,1);save()}
    list.append(row)
  })
}
function save(){
  try{aibo.save(rows);draw()}
  catch{document.querySelector('#count').textContent='저장 한도를 넘었습니다.'}
}
function add(){
 if(!field.value.trim())return
 rows.push({title:field.value.trim(),done:false})
 field.value=''
 field.focus()
 save()
}
document.querySelector('#add').onclick=add
field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)add()}
draw()
</script>
</body></html>`

export function builtIns() {
  return [
    {
      title: translate('aibo.compare_voices_4088ba', 'Compare voices'),
      html: audio,
      detail: '여러 녹음을 듣고 파형과 평가를 비교합니다.'
    },
    {
      title: translate('aibo.search_this_area_32c1cb', 'Search this area'),
      html: finder,
      detail: '제목을 검색하고 세션과 티켓, 원문을 엽니다.'
    },
    {
      title: translate('aibo.review_checklist_7dc27c', 'Review checklist'),
      html: checklist,
      detail: '확인할 항목과 검토 진행률을 저장합니다.'
    }
  ]
}

export function encodeTemplate(template: AppTemplate): string {
  return JSON.stringify(
    { format: 'aibo-app-v1', title: template.title.trim(), html: template.html },
    null,
    2
  )
}

export function decodeTemplate(text: string, filename: string): AppTemplate {
  if (/\.json$/i.test(filename)) {
    const data: unknown = JSON.parse(text)
    if (
      data &&
      typeof data === 'object' &&
      'format' in data &&
      data.format === 'aibo-app-v1' &&
      'title' in data &&
      typeof data.title === 'string' &&
      'html' in data &&
      validSource(data.html)
    ) {
      return { title: data.title.trim().slice(0, 100), html: data.html }
    }
  } else if (validSource(text)) {
    return { title: filename.replace(/\.html?$/i, '').slice(0, 100), html: text }
  }
  throw new Error('invalid-template')
}

export const maxTemplateBytes = 6 * MAX_SOURCE_BYTES + 2048

export function downloadTemplate(draft: AppTemplate): void {
  const url = URL.createObjectURL(new Blob([encodeTemplate(draft)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${draft.title.replace(/[^\p{L}\p{N} _-]/gu, '_').trim() || 'app'}.aibo.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 20000)
}
