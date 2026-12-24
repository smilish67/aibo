// The ready parts that every view starts with. Aibo wrote the same lists, labels, bars and date
// functions anew for each view, which was a third of all it wrote and what people waited for. With
// these it writes what is special about a view, and the ordinary looks like the rest of the app.
// A view may leave all of it aside and draw freely. What there is stands in skills/views.

/** Colours carry a meaning, so a class sets one for writing (color) and for what is drawn (--c). */
const colours = ['soft', 'faint', 'blue', 'green', 'yellow', 'red', 'pink', 'teal', 'purple']

export const parts = `
${colours.map((c) => `.${c}{--c:var(--${c})}`).join('')}
:is(${colours.map((c) => '.' + c).join()}){color:var(--c)}
small{font-size:12px}
textarea{font:inherit;color:inherit;width:100%;border:1px solid var(--line);border-radius:9px;background:#ffffff0d;padding:8px 11px;resize:vertical}
input:is([type=checkbox],[type=radio],[type=range]){accent-color:var(--text);padding:0}
button.primary{background:var(--text);color:#16161b;border-color:transparent;font-weight:600}button.primary:hover{background:#fff}
button.quiet{border-color:transparent;background:none;color:var(--soft)}button.quiet:hover{color:var(--text)}
button[aria-pressed=true]{background:#ffffff2e;border-color:#ffffff4d;color:var(--text);font-weight:600}
button:disabled{opacity:.45;cursor:default}
.choice{display:inline-flex;gap:2px;max-width:100%;padding:2px;overflow-x:auto;border-radius:11px;background:#ffffff0d}
.choice>button{min-width:26px;min-height:30px;padding:3px 8px;border-color:transparent;border-radius:9px;background:none;color:var(--soft);white-space:nowrap}.choice>button:hover{color:var(--text)}
.choice>button[aria-pressed=true]{background:color-mix(in srgb,var(--c,#fff) 20%,transparent);color:var(--c,var(--text))}
section{margin:0 0 28px}:is(section:last-child,section[data-apart]){margin-bottom:0}main>*+section{margin-top:20px}
header{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 6px}header>*{margin:0}
th,td{vertical-align:baseline}
.rows{display:grid}
.rows>*{display:flex;align-items:center;gap:12px;min-width:0;min-height:44px;padding:8px 0}
.rows>*,.t-time>*{position:relative;isolation:isolate;border:0;border-radius:0;background:none;text-align:left}
.rows>*+*::before,.t-time>*+*::before{content:'';position:absolute;inset:0 0 auto;border-top:1px solid var(--line)}
:is(.rows,.t-time)>button:hover{background:none}:is(.rows,.t-time)>button:hover::after{content:'';position:absolute;z-index:-1;inset:0 -10px;border-radius:10px;background:#ffffff0d}
.main{flex:1;min-width:0}.main>*{display:block}
.main>b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.main>small{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.end{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 8px;margin-left:auto;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.tag{display:inline-flex;align-items:center;gap:5px;flex:none;height:22px;padding:0 8px;border-radius:7px;font-size:12px;font-weight:600;white-space:nowrap;color:var(--c,var(--soft));background:color-mix(in srgb,var(--c,#fff) 14%,transparent)}
.dot{display:inline-block;flex:none;width:8px;height:8px;border-radius:50%;background:var(--c,var(--faint))}
.bar{display:flex;gap:2px;height:8px;border-radius:8px;overflow:hidden;background:var(--line)}
.bar>*{flex:var(--n,1) 0 0;min-width:0;background:var(--c,transparent)}
.big{font-size:30px;font-weight:700;line-height:1.15;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--min,180px)),1fr));gap:20px 28px;align-items:start}
.line{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.box{padding:14px 16px;border-radius:12px;background:#ffffff0d}
.card{display:block;width:100%;min-width:0;padding:8px 11px;border:1px solid var(--line);border-radius:10px;background:#ffffff0d;text-align:left}
.card>:is(b,small){display:block}.card>b{font-weight:600}
.stack{display:grid;gap:8px;align-content:start;min-width:0}
.empty[class=empty]{padding:18px 0;color:var(--faint);text-align:center}
[data-drag]{cursor:grab;touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
[data-held]{opacity:.35}
[data-carried]{position:fixed!important;z-index:9;margin:0!important;pointer-events:none;background-color:#2b2b33!important;box-shadow:0 12px 32px #000a;transition:none!important}[data-carried]::before{display:none}
[data-there]{border-radius:12px;outline:2px solid color-mix(in srgb,var(--c,#fff) 50%,transparent);outline-offset:4px}
.cols>[data-drop]{align-self:stretch}
[data-unsaved]{margin:0 0 8px;padding:6px 14px;border:1px solid var(--line);border-radius:12px;background:#2b2b33;font-size:13px}[data-unsaved][hidden]{display:none}
[data-undo]{position:fixed;z-index:9;display:flex;align-items:center;gap:10px;padding:5px 6px 5px 14px;border:1px solid var(--line);border-radius:12px;background:#2b2b33;box-shadow:0 12px 32px #000a;font-size:13px;white-space:nowrap}[data-undo][hidden]{display:none}
[data-gap]{position:fixed;z-index:9;border-radius:2px;background:var(--text);pointer-events:none}
.t-time{display:grid}
.t-time>*{display:grid;grid-template-columns:minmax(110px,34%) 1fr;gap:16px;align-items:stretch;min-height:42px;padding:0}
.t-time .main{align-self:center;padding:6px 0}
.t-time .t-axis{min-height:26px;font-size:12px;color:var(--faint)}
.t-time .t-axis .t-track>*{top:auto;bottom:5px;white-space:nowrap}
.t-time .t-track{position:relative}
.t-time .t-track>*{position:absolute;top:0;bottom:0}
.t-time .t-none{display:flex;align-items:center;color:var(--faint)}
.t-time .t-now{width:1px;background:#ffffff57}
.t-time .t-mark{background:color-mix(in srgb,var(--c,var(--faint)) 16%,transparent)}
.t-time .t-span{top:50%;bottom:auto;height:8px;margin-top:-4px;min-width:8px;border-radius:8px;background:var(--c,var(--blue))}
.t-time .t-tick{width:1px;background:var(--line)}
.t-time>.t-many,.t-time:has(.t-many)>.t-axis{grid-template-columns:minmax(64px,16%) 1fr}
.t-time .t-many .main{align-self:start;padding:9px 0}
.t-time .t-many .t-now{background:#ffffff40}
.t-time .t-task{bottom:auto;display:flex;align-items:center;gap:6px;width:max-content;height:28px;padding:0 9px;border:0;border-radius:7px;background:none;font-size:13px;white-space:nowrap;overflow:hidden;isolation:isolate;text-align:left}
.t-time .t-task>*{overflow:hidden;text-overflow:ellipsis}.t-time .t-task>b{font-weight:600;color:var(--text)}.t-time .t-task>small{flex-shrink:4;color:var(--soft)}
.t-time .t-task>i{position:absolute;z-index:-1;top:0;bottom:0;border-left:3px solid var(--c,var(--blue));border-radius:6px;background:color-mix(in srgb,var(--c,var(--blue)) 24%,transparent)}
.t-time button.t-task:hover{background:#ffffff0d}.t-time button.t-task:hover>i{background:color-mix(in srgb,var(--c,var(--blue)) 38%,transparent)}
.t-time .t-way{top:50%;bottom:auto;height:2px;margin-top:-1px;background:var(--c,var(--blue));opacity:.4}
.t-time .t-point{top:50%;bottom:auto;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:var(--c,var(--blue))}
@media(max-width:430px){.t-time>*,.t-time>.t-many,.t-time:has(.t-many)>.t-axis{grid-template-columns:1fr;gap:0}.t-time .t-many .main{padding-bottom:0}.t-time .t-axis>.main{display:none}.t-time .t-track{height:22px}.t-time .t-many .t-track{height:auto}.t-time .main{padding-bottom:0}}`

/**
 * What a view can call on `aibo` besides asking the app. It gets the few functions the line to the app
 * offers and returns its own. It is written for the page, so nothing from outside can stand in it.
 */
export const helpers = String.raw`(aibo,words,keeping)=>{
const lang=document.documentElement.lang,space='http://www.w3.org/2000/svg'
const drawn=new Set('svg g path line rect circle ellipse polyline polygon text tspan title defs linearGradient radialGradient stop clipPath mask pattern marker use foreignObject'.split(' '))
const plain=x=>!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const flat=x=>x==null||typeof x==='boolean'?[]:typeof x==='object'&&!(x instanceof Node)&&x[Symbol.iterator]?[...x].flatMap(flat):[x]
const acts=new WeakMap()
const heed=(node,type,act)=>{
let all=acts.get(node);if(!all)acts.set(node,all={})
if(!(type in all)&&type[0]!==' ')node.addEventListener(type,e=>acts.get(node)[type]?.call(node,e))
all[type]=act}
const h=(what,...rest)=>{
const[tag,...names]=String(what).split('.'),name=tag||'div',shape=drawn.has(name)
const node=shape?document.createElementNS(space,name):document.createElement(name),own=plain(rest[0])?rest.shift():{}
if(names.length)node.setAttribute('class',names.join(' '))
if(name==='button')node.type='button'
for(const[k,v]of Object.entries(own)){
if(v==null||v===false||k==='value')continue
if(k==='class'||k==='className')node.classList.add(...flat(v).join(' ').split(/\s+/).filter(Boolean))
else if(k==='drag'||k==='drop'){heed(node,' '+k,v);node.dataset[k]='';if(k==='drag'){if(node.tabIndex<0)node.tabIndex=0;node.setAttribute('aria-description',words.move)}}
else if(typeof v==='function')heed(node,k.replace(/^on/i,'').toLowerCase(),v)
else if(k.startsWith('--'))node.style.setProperty(k,v)
else if(plain(v)&&k==='style')for(const[a,b]of Object.entries(v))a.startsWith('--')?node.style.setProperty(a,b):node.style[a]=b
else if(k==='dataset')Object.assign(node.dataset,v)
else if(!shape&&k in node){node[k]=v;if(node[k]==null)node.setAttribute(k,v)}
else node.setAttribute(k,v===true?'':v)
}
node.append(...flat(rest));if(own.value!=null)node.value=own.value
return node}
const idOf=e=>acts.get(e)?.[' drag']
const editable='[contenteditable]:not([contenteditable=false])',holding='details,select,textarea,input:not([type=file]),'+editable
const writing=e=>e.matches('textarea,'+editable+',input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=button],[type=submit],[type=reset],[type=file])')
const place=e=>e.matches('details')?'open':/^(checkbox|radio)$/.test(e.type)?'checked':e.matches(editable)?'innerHTML':'value'
const given=new WeakMap()
let composing=false,pressed=null,dragging=false,acted=null;const later=new Set()
const on=(names,f)=>{for(const n of names.split(' '))addEventListener(n,f,true)}
const free=()=>setTimeout(()=>{const all=[...later];later.clear();for(const f of all)f()})
let touched=0,where=[0,0]
on('pointerdown pointerup keydown input change click drop',()=>{touched=performance.now()})
on('pointerdown pointerup',e=>{where=[e.clientX,e.clientY]})
on('keydown',e=>{const r=e.target.getBoundingClientRect?.();if(r)where=[r.left+r.width/2,r.bottom]})
on('compositionstart',()=>{composing=true})
on('compositionend',()=>{composing=false;free()})
on('pointerdown',e=>{pressed=e.target;dragging=false})
on('pointerup pointercancel',()=>{pressed=null;free()})
on('dragstart',()=>{dragging=true})
on('dragend drop pointermove',()=>{if(dragging){dragging=false;free()}})
on('click submit',e=>{acted={at:e.target,when:performance.now()}})
on('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)acted={at:e.target,when:performance.now()}})
on('input',e=>{if(writing(e.target))acted=null})
const finished=(e,late)=>{
if(!acted||performance.now()-acted.when>1500)return false
const by=late?acted.at.closest('button,a,select,input,textarea,form'):acted.at,group=by&&(by.form||by.closest('form')||by.parentElement)
return!!group&&group.contains(e)}
const text=e=>e?e.textContent.slice(0,90):''
const mark=(e,root)=>{
const line=[];for(let at=e;at!==root;at=at.parentElement){const kin=[...at.parentElement.children],i=kin.indexOf(at);line.push([at.localName,i,kin.length-i,at.getAttribute('class')])}
return{kind:[e.localName,e.type,e.name,e.placeholder,e.getAttribute('aria-label'),e.id].join(),line,was:given.get(e),own:text(e),near:text(e.parentElement),of:idOf(e.closest('[data-drag]'))}}
const twin=(m,root)=>{
let best=null,most=-1
for(const e of root.querySelectorAll(m.line[0][0])){
const n=mark(e,root)
if(n.kind!==m.kind||n.line.length!==m.line.length||n.line.some((x,i)=>x[0]!==m.line[i][0]))continue
const points=n.line.reduce((sum,x,i)=>sum+(x[1]===m.line[i][1])+(x[2]===m.line[i][2])+(x[3]===m.line[i][3]),(n.was===m.was)+2*(n.own===m.own)+2*(n.near===m.near)+20*(n.of===m.of))
if(points>most){most=points;best=e}}
return best}
const take=(old,next)=>{
for(const{name}of[...old.attributes])if(!next.hasAttribute(name))old.removeAttribute(name)
for(const{name,value}of next.attributes)if(old.getAttribute(name)!==value)old.setAttribute(name,value)
const now=acts.get(next)||{};for(const type in acts.get(old)||{})if(!now[type])heed(old,type)
for(const type in now)heed(old,type,now[type])}
const stay=(old,next,main,late)=>{
const key=place(old),want=next[key],now=old[key],before=given.get(old)
const same=want===now||old.type==='number'&&now!==''&&+now===+want||old.validity?.badInput
if(!same&&!composing&&(want!==before||writing(old)&&finished(old,late))){const from=old.selectionStart,to=old.selectionEnd;old[key]=want;if(from!=null&&want)old.setSelectionRange(from,to)}
given.set(old,want);take(old,next)
for(const k of[key,'valueAsNumber','textContent','innerText','selectionStart','selectionEnd'])if(k in old)Object.defineProperty(next,k,{get:()=>old[k],set:v=>{old[k]=v},configurable:true})
for(const k of['focus','blur','select','setSelectionRange'])if(old[k])next[k]=(...a)=>old[k](...a)
for(let a=old,b=next;a!==main;){
const up=a.parentElement,by=b.parentElement,all=[...by.childNodes],i=all.indexOf(b)
for(const n of[...up.childNodes])if(n!==a)n.remove()
a.before(...all.slice(0,i));a.after(...all.slice(i+1))
if(up!==main)take(up,by)
a=up;b=by}}
const keeps=[],shows=[]
const show=draw=>{
const main=document.body.appendChild(document.createElement('main'));let turn=0,owed=false,moves=false,drawing=0,began=0
const own=()=>again(),outside=()=>again(true)
const again=async late=>{
if(!late)owed=true
if(composing&&moves||!owed&&(pressed||dragging))return void later.add(late?outside:own)
const mine=++turn,held=main.contains(document.activeElement)&&document.activeElement!==main?document.activeElement:null,caret=held&&writing(held)?[held.selectionStart,held.selectionEnd]:[]
if(keeps.length)await Promise.all(keeps)
drawing++;began=performance.now();let made
try{made=flat(await draw())}finally{drawing--}
if(mine!==turn)return
if(!owed&&(pressed||dragging))return void later.add(outside)
owed=false
const fresh=document.createElement('main');fresh.append(...made)
const moved=held&&fresh.contains(held);if(moved)moves=true
for(const e of fresh.querySelectorAll(holding))given.set(e,e[place(e)])
const at=document.activeElement,inside=at!==main&&main.contains(at)
const used=pressed&&main.contains(pressed)&&pressed.matches('[type=range]')?pressed:inside&&writing(at)?at:null
const next=used&&twin(mark(used,main),fresh)
for(const e of main.querySelectorAll(holding)){
if(e===used&&next||e[place(e)]===given.get(e)||(writing(e)?finished(e,late):!e.matches('details')&&acts.has(e)))continue
const n=twin(mark(e,main),fresh);if(n&&given.get(n)===given.get(e))n[place(e)]=e[place(e)]}
const places=[...main.querySelectorAll('*')].filter(e=>e.scrollTop||e.scrollLeft).map(e=>[mark(e,main),e.scrollLeft,e.scrollTop]).map(([m,x,y])=>[twin(m,fresh),x,y])
const focus=moved?held:inside&&!next?twin(mark(at,main),fresh):null
const from=!moved&&inside&&writing(at)?[at.selectionStart,at.selectionEnd]:caret
if(next)stay(used,next,main,late);else main.replaceChildren(...fresh.childNodes)
acted=null
for(const s of main.querySelectorAll('section')){const{display,rowGap}=getComputedStyle(s.parentElement);s.toggleAttribute('data-apart',/flex|grid/.test(display)&&rowGap!=='normal')}
for(const[e,x,y]of places)e?.scrollTo(x,y)
if(focus&&!main.contains(document.activeElement)){focus.focus({preventScroll:true});if(from[0]!=null&&writing(focus))focus.setSelectionRange(...from)}
}
aibo.onchange(outside);again()
shows.push(late=>{if(!drawing||touched>began)again(late)})
return own}
const raw=Symbol(),proxies=new WeakMap(),holds=x=>plain(x)||Array.isArray(x),bare=x=>x!=null&&x[raw]||x
const strip=x=>{
const own=bare(x);if(own!==x||!holds(x))return own
if(Object.isFrozen(x))x=Array.isArray(x)?[...x]:{...x}
for(const k of Object.keys(x)){const v=strip(x[k]);if(v!==x[k])x[k]=v}
return x}
const watch=(x,tell)=>{
if(!holds(x))return x
let p=proxies.get(x)
if(!p)proxies.set(x,p=new Proxy(x,{
get:(o,k)=>k===raw?o:typeof o[k]!=='function'?watch(o[k],tell):/^(includes|indexOf|lastIndexOf)$/.test(String(k))?(...a)=>o[k](...a.map(bare)):o[k],
set:(o,k,v)=>{v=strip(v);if(o[k]!==v||!Object.hasOwn(o,k)){o[k]=v;tell()}return true},
deleteProperty:(o,k)=>{if(k in o){delete o[k];tell()}return true}}))
return p}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const merge=(was,mine,there)=>{
if(same(mine,was)||same(mine,there))return there
if(same(there,was))return mine
const list=Array.isArray(mine)&&Array.isArray(there)
if(list?![...mine,...there].every(x=>x?.id!=null):!(plain(mine)&&plain(there)))return mine
const[a,b,c]=[was,mine,there].map(x=>new Map(list?(Array.isArray(x)?x:[]).map(x=>[x?.id,x]):Object.entries(plain(x)?x:{}))),out=new Map()
for(const k of new Set([...b.keys(),...c.keys()])){
const one=b.has(k)?b.get(k):c.get(k)
if(b.has(k)&&c.has(k))out.set(k,merge(a.get(k),one,c.get(k)))
else if(!a.has(k)||!same(a.get(k),one))out.set(k,one)}
return list?[...out.values()]:Object.fromEntries(out)}
const tally=(x,ids=new Set(),n=[0])=>{
for(const y of Array.isArray(x)?x:plain(x)?Object.values(x):[]){if(Array.isArray(x)&&y?.id!=null)ids.add(y.id);else if(y||y===0)n[0]++;tally(y,ids,n)}
return{ids,n:n[0]}}
const lost=(a,b)=>{const x=tally(a),y=tally(b);return[...x.ids].some(id=>!y.ids.has(id))||y.n<x.n-1}
const keep=first=>{
if(keeps.length)throw Error('keep() can be called once in a view. Put everything into one object.')
const own=JSON.parse(JSON.stringify(first)),json=()=>JSON.stringify(own)
const begins=JSON.parse(json())
let saved=json(),shown=saved,due=false,busy=false,asked=1,open=false,misses=0,stuck=false
const clash=(a,b)=>Array.isArray(a)?plain(b):plain(a)&&(Array.isArray(b)||plain(b)&&Object.keys(a).some(k=>Object.hasOwn(b,k)&&clash(a[k],b[k])))
const put=x=>{const used=new Set()
const into=(old,next)=>{
const list=Array.isArray(old)&&Array.isArray(next)
if(old===next||used.has(old)||!(list||plain(old)&&plain(next)&&(old===own||old.id===next.id)))return next
used.add(old)
if(list){const byId=new Map(old.filter(y=>y?.id!=null).map(y=>[y.id,y]));old.splice(0,old.length,...next.map((y,i)=>into(y?.id!=null?byId.get(y.id):old[i],y)))}
else{for(const k of Object.keys(old))if(!Object.hasOwn(next,k))delete old[k];for(const k of Object.keys(next))old[k]=into(old[k],next[k])}
return old}
into(own,x)}
const draw=late=>{shown=json();for(const f of shows)f(late)}
const sync=async()=>{
if(busy||stuck)return false;busy=true
try{while(asked||json()!==saved){
if(asked){
const n=asked,there=await aibo.load();if(n===asked)asked=0
if(there!=null){
if(Array.isArray(there)!==Array.isArray(own)||!holds(there)||clash(begins,there)){stuck=true;throw Object.assign(Error('What was saved in this view before has another shape than keep() begins with: '+JSON.stringify(there).slice(0,200)),{final:true})}
if(!open)put(Array.isArray(own)?there:{...own,...there})
else if(JSON.stringify(there)!==saved)put(merge(JSON.parse(saved),JSON.parse(json()),there))
saved=open?JSON.stringify(there):json()}
if(!open)shown=json();else if(json()!==shown)draw(true)
open=true
}else{const now=json()
try{await aibo.save(JSON.parse(now));saved=now}catch(x){if(x.message!=='view_changed')throw x;asked++}
await new Promise(f=>setTimeout(f,150))}
}}finally{busy=false}
return true}
const unsaved=h('div',{role:'status',hidden:true});unsaved.dataset.unsaved='';document.body.prepend(unsaved)
const say=text=>{unsaved.textContent=text||'';unsaved.hidden=!text}
const settle=()=>sync().then(ran=>{if(ran){misses=0;say()}},x=>{
const full=x.message==='view_too_large';misses++
if(x.final)say(words.unkept);else if(full)say(words.full);else if(misses>1&&json()!==saved)say(words.unsaved)
if(x.final||full&&misses===1)setTimeout(()=>{throw x})
if(!x.final)setTimeout(settle,Math.min(30,misses*1.5)*1000)})
const past=[],ahead=[],chip=h('div',{role:'status',hidden:true});chip.dataset.undo='';document.body.append(chip);let going
const turn=(from,to)=>{
const one=from.pop();if(!one)return
const[was,mine]=[one.after,one.before].map(x=>JSON.parse(x))
put(merge(was,mine,JSON.parse(json())));to.push({before:one.after,after:one.before});chip.hidden=true;draw();settle()}
const fade=()=>{clearTimeout(going);going=setTimeout(()=>chip.matches(':hover,:focus-within')?fade():chip.hidden=true,7000)}
const noted=(before,after)=>{
const at=document.activeElement,by=pressed?.matches('[type=range]')?pressed:!acted&&writing(at)?at:null,last=past.at(-1)
ahead.length=0
if(by&&last?.by===by){last.before=JSON.stringify(merge(JSON.parse(last.after),JSON.parse(last.before),JSON.parse(before)));last.after=after}else past.push({before,after,by});if(past.length>50)past.shift()
chip.hidden=true
if(!lost(JSON.parse(before),JSON.parse(after)))return
chip.replaceChildren(words.removed,h('button',{onclick:()=>turn(past,ahead)},words.undo));chip.hidden=false
const{width,height}=chip.getBoundingClientRect()
chip.style.left=Math.max(6,Math.min(where[0]-width/2,innerWidth-width-6))+'px';chip.style.top='clamp(4px,'+(where[1]+12)+'px,calc(100vh - '+(height+6)+'px))'
fade()}
on('keydown',e=>{
if(!(e.ctrlKey||e.metaKey)||e.altKey||carried||writing(e.target))return
const redo=e.code==='KeyY'||e.code==='KeyZ'&&e.shiftKey,from=redo?ahead:e.code==='KeyZ'?past:[]
if(from.length){e.preventDefault();turn(from,redo?past:ahead)}})
keeping();keeps.push(settle())
aibo.onchange(()=>{asked++;settle()})
on('pagehide',()=>{if(open&&!stuck&&json()!==saved)aibo.save(JSON.parse(json()))})
return watch(own,()=>{
if(due)return;due=true
queueMicrotask(()=>{due=false;const now=json();if(now===shown)return;if(open)noted(shown,now);draw();settle()})})}
const land=e=>e&&e.closest('[data-drop]'),line=document.createElement('i');line.dataset.gap=''
let begun=null,carried=null
const kin=area=>[...area.querySelectorAll('[data-drag]')].filter(e=>e!==carried.item&&!('carried'in e.dataset)&&land(e.parentElement)===area)
const beside=(e,all)=>{const r=e.getBoundingClientRect();return all.some(o=>{const q=o.getBoundingClientRect();return o!==e&&Math.min(r.bottom,q.bottom)-Math.max(r.top,q.top)>r.height/2})}
const ordered=area=>acts.get(area)[' drop'].length>1
const aim=(area,before)=>{
if(carried.area!==area){carried.area?.removeAttribute('data-there');area?.setAttribute('data-there','')}
carried.area=area;carried.before=before
const all=area&&ordered(area)?kin(area):[],at=before||all.at(-1)
if(!at)return line.remove()
const r=at.getBoundingClientRect(),x=before?r.left-5:r.right+3,y=before?r.top-5:r.bottom+3
Object.assign(line.style,beside(at,all)?{left:x+'px',top:r.top+'px',width:'2px',height:r.height+'px'}:{left:r.left+'px',top:y+'px',width:r.width+'px',height:'2px'})
document.body.append(line)}
const nearest=(x,y)=>{
let best,least=48
for(const a of document.querySelectorAll('[data-drop]')){const r=a.getBoundingClientRect(),far=Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));if(far<least){least=far;best=a}}
return best}
const over=(x,y)=>{
const area=land(document.elementFromPoint(x,y))||nearest(x,y);if(!area||carried.item.contains(area))return aim()
const all=kin(area)
aim(area,ordered(area)?all.find(e=>{const r=e.getBoundingClientRect();return y<r.top||y<r.bottom&&(beside(e,all)?x<r.left+r.width/2:y<r.top+r.height/2)}):undefined)}
const lift=(item,copied)=>{
carried={item,id:idOf(item)}
if(copied){
const r=item.getBoundingClientRect(),copy=carried.copy=item.cloneNode(true)
copy.dataset.carried='';copy.removeAttribute('id')
Object.assign(copy.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'})
item.parentElement.append(copy)}
item.dataset.held=''}
const lay=done=>{
const{item,id,area,before,copy}=carried,f=area&&acts.get(area)[' drop']
const all=area?[...area.querySelectorAll('[data-drag]')].filter(e=>e!==copy&&land(e.parentElement)===area):[],i=all.indexOf(item)
carried=null;copy?.remove();line.remove();item.removeAttribute('data-held');area?.removeAttribute('data-there')
if(done&&f&&(i<0||f.length>1&&before!==all[i+1]))f.call(area,id,before?idOf(before):null)}
const end=done=>{
const moved=begun?.moved;clearTimeout(begun?.timer);begun=null
if(!carried)return
letGo=!!moved
lay(done)}
let letGo=false
on('pointerdown keydown',()=>{letGo=false})
on('click',e=>{if(letGo){letGo=false;e.preventDefault();e.stopImmediatePropagation()}})
on('pointerdown',e=>{
if(carried)lay(false)
const item=!e.button&&!e.target.closest('input,select,textarea,label,summary,'+editable)&&e.target.closest('[data-drag]')
if(!item)return
begun={item,x:e.clientX,y:e.clientY,who:e.pointerId,touch:e.pointerType==='touch'}
if(begun.touch)begun.timer=setTimeout(()=>lift(item,true),260)})
on('pointermove',e=>{
if(begun?.who!==e.pointerId)return
const x=e.clientX,y=e.clientY,far=Math.hypot(x-begun.x,y-begun.y)
if(!begun.moved&&far<(begun.touch?10:5))return
if(!carried){if(begun.touch)return end();lift(begun.item,true)}
if(!begun.moved)requestAnimationFrame(function roll(){
if(!carried||!begun)return
const{at:[x,y]}=begun;if(y<40||y>innerHeight-40){scrollBy(0,y<40?-8:8);over(x,y)}
requestAnimationFrame(roll)})
begun.moved=true;begun.at=[x,y]
carried.copy.style.translate=x-begun.x+'px '+(y-begun.y)+'px';over(x,y)})
on('pointerup',e=>{if(begun?.who===e.pointerId)end(true)})
on('pointercancel',()=>end(false))
on('contextmenu',e=>{if(begun?.touch&&carried)e.preventDefault()})
on('dragstart',e=>{if(begun&&!e.target.closest?.('[draggable=true]'))e.preventDefault()})
addEventListener('touchmove',e=>{if(carried)e.preventDefault()},{passive:false,capture:true})
const spots=()=>[...document.querySelectorAll('[data-drop]')].filter(a=>!carried.item.contains(a)).flatMap(area=>{
const r=area.getBoundingClientRect(),all=kin(area),last=all.at(-1)
if(!last||!ordered(area))return[{area,at:[r.left+r.width/2,r.top+r.height/2]}]
const spot=(e,before)=>{const q=e.getBoundingClientRect(),row=beside(e,all);return{area,before,at:row?[before?q.left:q.right,q.top+q.height/2]:[q.left+q.width/2,before?q.top:q.bottom]}}
return[...all.map(e=>spot(e,e)),spot(last)]})
const step=(dx,dy)=>{
const all=spots(),here=all.find(s=>s.area===carried.area&&s.before===carried.before),e=carried.item,r=e.getBoundingClientRect(),home=land(e.parentElement)
const own=home&&beside(e,kin(home))?[r.left,r.top+r.height/2]:[r.left+r.width/2,r.top],at=[...(here?here.at:own)],beyond=(p,a,b)=>Math.max(a-p,0,p-b)
if(carried.still)at[dx?1:0]=own[dx?1:0]
let best,least=Infinity
for(const s of all){
const q=s.area.getBoundingClientRect(),x=s.at[0]-at[0],y=s.at[1]-at[1],along=x*dx+y*dy,across=Math.abs(dx?y:x)
const far=along+across/10+3*(s.area===carried.area?across:dx?beyond(at[1],q.top,q.bottom):beyond(at[0],q.left,q.right))
if(along>3&&far<least){least=far;best=s}}
if(best){carried.still=false;aim(best.area,best.before);(best.before||best.area).scrollIntoView({block:'nearest'})}}
on('keydown',e=>{
const way={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
if(!carried){
if(e.key!==' '||e.isComposing||!e.target.matches('[data-drag]'))return
e.preventDefault();lift(e.target);carried.still=true
const area=land(e.target.parentElement),all=area?[...area.querySelectorAll('[data-drag]')].filter(e=>land(e.parentElement)===area):[]
return aim(area,area&&ordered(area)?all[all.indexOf(e.target)+1]:undefined)}
if(begun){if(e.key==='Escape')end(false);return}
if(way)step(...way);else if(e.key===' '||e.key==='Enter')lay(true);else if(/^(Escape|Tab)$/.test(e.key))lay(false);else return
if(e.key!=='Tab')e.preventDefault()})
const date=x=>x instanceof Date?x:new Date(/^\d{4}-\d\d-\d\d$/.test(x)?x+'T00:00':x)
const count=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5
const days=x=>x==null||x===''?NaN:count(date(x))-count(new Date())
const day=(x,how={month:'short',day:'numeric',weekday:'short'})=>x==null||x===''?'':date(x).toLocaleDateString(lang,how)
const near=new Intl.RelativeTimeFormat(lang,{numeric:'auto'})
const when=x=>{const n=days(x);return n!==n?'':Math.abs(n)<15?near.format(n,'day'):day(x)}
const placed=new Set(),{undated}=words
document.fonts.addEventListener('loadingdone',()=>{for(const one of placed)one.axis.isConnected?one.place():placed.delete(one)})
const timeline=(rows,{marks=[],from,to}={})=>{
const known=[...rows.flatMap(r=>[r,...r.items||[]]).flatMap(r=>[r.from,r.to]),...marks.flatMap(m=>[m.day,m.to]),from,to].map(days).filter(n=>n===n).concat(0)
let a=from?days(from):Math.min(...known),b=(to?days(to):Math.max(...known))+1
const room=Math.max(.5,(b-a)*.04);a-=from?0:room;b+=to?0:room
const at=n=>Math.min(100,Math.max(0,(n-a)/(b-a)*100)),now=new Date(),here=(now.getHours()+now.getMinutes()/60)/24
const left=n=>({left:at(n)+'%'}),reach=(n,m)=>({left:at(n)+'%',width:Math.max(0,at(m)-at(n))+'%'})
const step=b-a<9?1:[2,7,14,30,91,182,365].find(s=>(b-a)/s<=6)||730,words=[],plans=[]
const word=(n,text,c)=>{if(n>=a&&n<=b&&text)words.push({p:at(n),text,c})}
word(here,near.format(0,'day').replace(/^./,c=>c.toUpperCase()),'blue')
for(const m of marks)word((days(m.day)+days(m.to||m.day)+1)/2,m.title,m.class||'soft')
for(let n=Math.ceil(a);n<b;n++){
const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+n),i=count(d)
if(step<7?i%step:step<30?(i+3)%step:d.getDate()!==1||d.getMonth()%Math.round(step/30))continue
word(n+.5,day(d,step<2&&to?{day:'numeric',weekday:'short'}:step<30?{month:'numeric',day:'numeric'}:{month:'short',...(step>90?{year:'2-digit'}:{})}))
}
const axis=h('.t-track',words.map(w=>h('span',{class:w.c},w.text)))
const ticks=()=>b-a>10?[]:Array.from({length:Math.ceil(b)-Math.floor(a)-1},(_,i)=>h('i.t-tick',{style:left(Math.floor(a)+1+i)}))
const plan=(track,items)=>{
const parts=items.map(i=>{
const from=days(i.from??i.to),till=days(i.to??i.from)+1,none=from!==from||till!==till,early=till<=a,late=from>=b,out=early||late
return{none,early,l:at(from)/100||0,r:at(till)/100||0,cut:[from<a,till>b],e:h(i.onclick?'button.t-task':'.t-task',{onclick:i.onclick,class:out||none?'soft':i.class,title:[i.title,i.note,i.from&&day(i.from),day(i.to)].filter(Boolean).join(' · ')},
!out&&!none&&h('i'),early&&'‹',h('b',i.title),h('small',out?day(early?i.to??i.from:i.from??i.to):i.note),late&&'›')}})
.sort((x,y)=>x.none-y.none||y.early-x.early||x.l-y.l||y.r-x.r)
track.append(...parts.map(p=>p.e));plans.push({track,parts})
return track}
const arrange=()=>{
for(const{parts}of plans)for(const{e}of parts)e.style.width=''
const sizes=plans.map(({track,parts})=>[track.clientWidth,parts.map(p=>p.e.offsetWidth)])
plans.forEach(({track,parts},n)=>{
const[wide,own]=sizes[n],ends=[];let loose=-1
parts.forEach(({e,l,r,none,cut},i)=>{
const long=(r-l)*wide,w=Math.min(wide,Math.max(long,own[i]+1))
let x=none?0:Math.min(l*wide,wide-w),lane=none?loose:ends.findIndex(end=>end+4<=x)
if(none&&lane>=0&&ends[lane]+4+w<=wide)x=ends[lane]+4;else if(none||lane<0)lane=ends.length
if(none)loose=lane
ends[lane]=x+w
Object.assign(e.style,{left:x+'px',width:w+'px',top:lane*32+7+'px'})
const band=e.querySelector(':scope>i');if(band)Object.assign(band.style,{left:l*wide-x+'px',width:Math.max(4,long)+'px',...(l*wide-x>4?{borderLeft:0}:{}),...(cut[0]?{borderLeft:0,borderTopLeftRadius:0,borderBottomLeftRadius:0}:{}),...(cut[1]?{borderTopRightRadius:0,borderBottomRightRadius:0}:{})})
})
track.style.minHeight=Math.max(1,ends.length)*32+10+'px'})}
const place=()=>{
arrange()
const wide=axis.clientWidth,taken=[],free=(l,w)=>l>=0&&l+w<=wide&&!taken.some(t=>l<t.r+8&&l+w>t.l-8)
words.forEach((word,i)=>{
const label=axis.children[i];label.hidden=false
const w=label.offsetWidth,l=Math.min(wide-w,Math.max(0,word.p/100*wide-w/2))
const beside=word.c?taken.flatMap(t=>[t.r+8,t.l-8-w]).filter(x=>Math.abs(x-l)<w+16).sort((x,y)=>Math.abs(x-l)-Math.abs(y-l)):[]
const place=[l,...beside].find(x=>free(x,w))
if(place===undefined)return void(label.hidden=true)
label.style.left=place+'px';taken.push({l:place,r:place+w})
})}
new ResizeObserver(place).observe(axis);placed.add({axis,place})
return h('.t-time',h('.t-axis',h('.main'),axis),
rows.map(r=>{const end=days(r.to),begin=days(r.from),point=end+.5
let back=()=>[ticks(),marks.map(m=>h('.t-mark',{class:m.class,title:m.title,style:reach(days(m.day),days(m.to||m.day)+1)})),here>=a&&here<=b&&h('.t-now',{style:left(here)})]
if(!r.items&&end!==end)back=()=>h('small.t-none',undated)
if(r.items)return h('.t-many',h('.main',h('b',r.title),r.note&&h('small',r.note)),plan(h('.t-track',back()),r.items))
return h(r.onclick?'button':'div',{onclick:r.onclick},
h('.main',h('b',r.title),r.note&&h('small',r.note)),
h('.t-track',{class:r.class},back(),
end!==end?null:begin===begin?h('.t-span',{title:day(r.from)+' – '+day(r.to),style:reach(begin,end+1)}):[h('.t-way',{style:reach(Math.min(here,point),Math.max(here,point))}),h('.t-point',{title:day(r.to),style:left(point)})]))}))}
return{h,show,keep,day,days,when,timeline}}`
