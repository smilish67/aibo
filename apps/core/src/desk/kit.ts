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
.primary{background:var(--text);color:#16161b;border-color:transparent;font-weight:600}.primary:hover{background:#fff}
section{margin:0 0 28px}section:last-child{margin-bottom:0}
header{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:0 0 6px}header>*{margin:0}
.rows{display:grid}
.rows>*{display:flex;align-items:center;gap:12px;position:relative;min-width:0;min-height:44px;margin:0 -10px;padding:8px 10px;border:0;border-radius:10px;background:none;text-align:left}
.rows>*+*::before,.time>*+*::before{content:'';position:absolute;inset:0 10px auto;border-top:1px solid var(--line)}
.rows>button:hover,.time>button:hover{background:#ffffff0d}
.main{flex:1;min-width:0}.main>*{display:block}
.main>b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.main>small{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.end{margin-left:auto;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.tag{display:inline-flex;align-items:center;gap:5px;flex:none;height:22px;padding:0 8px;border-radius:7px;font-size:12px;font-weight:600;white-space:nowrap;color:var(--c,var(--soft));background:color-mix(in srgb,var(--c,#fff) 14%,transparent)}
.dot{display:inline-block;flex:none;width:8px;height:8px;border-radius:50%;background:var(--c,var(--faint))}
.bar{display:flex;gap:2px;height:8px;border-radius:8px;overflow:hidden;background:var(--line)}
.bar>*{flex:var(--n,1) 0 0;min-width:0;background:var(--c,transparent)}
.big{font-size:30px;font-weight:700;line-height:1.15;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--min,180px)),1fr));gap:20px 28px;align-items:start}
.line{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.box{padding:14px 16px;border-radius:12px;background:#ffffff0d}
.empty{padding:18px 0;color:var(--faint);text-align:center}
.time{display:grid}
.time>*{display:grid;grid-template-columns:minmax(110px,34%) 1fr;gap:16px;align-items:stretch;position:relative;min-height:42px;margin:0 -10px;padding:0 10px;border:0;border-radius:10px;background:none;text-align:left}
.time .main{align-self:center;padding:6px 0}
.time .axis{min-height:26px;font-size:12px;color:var(--faint);font-variant-numeric:tabular-nums}
.time .axis .track>*{top:auto;bottom:5px;white-space:nowrap}
.time .track{position:relative}
.time .track>*{position:absolute;top:0;bottom:0}
.time .now{width:1px;background:#ffffff57}
.time .mark{background:color-mix(in srgb,var(--c,var(--faint)) 16%,transparent)}
.time .span{top:50%;bottom:auto;height:8px;margin-top:-4px;min-width:8px;border-radius:8px;background:var(--c,var(--blue))}
.time .way{top:50%;bottom:auto;height:2px;margin-top:-1px;background:var(--c,var(--blue));opacity:.4}
.time .point{top:50%;bottom:auto;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:var(--c,var(--blue))}
@media(max-width:430px){.time>*{grid-template-columns:1fr;gap:0}.time .axis>.main{display:none}.time .track{height:22px}.time .main{padding-bottom:0}}`

/**
 * What a view can call on `aibo` besides asking the app. It gets the few functions the line to the app
 * offers and returns its own. It is written for the page, so nothing from outside can stand in it.
 */
export const helpers = String.raw`aibo=>{
const lang=document.documentElement.lang,space='http://www.w3.org/2000/svg'
const drawn=new Set('svg g path line rect circle ellipse polyline polygon text tspan title defs linearGradient radialGradient stop clipPath mask pattern marker use foreignObject'.split(' '))
const plain=x=>!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const flat=x=>x==null||typeof x==='boolean'?[]:typeof x==='object'&&!(x instanceof Node)&&x[Symbol.iterator]?[...x].flatMap(flat):[x]
const acts=new WeakMap()
const heed=(node,type,act)=>{
let all=acts.get(node);if(!all)acts.set(node,all={})
if(!(type in all))node.addEventListener(type,e=>acts.get(node)[type]?.call(node,e))
all[type]=act}
const h=(what,...rest)=>{
const[tag,...names]=String(what).split('.'),name=tag||'div',shape=drawn.has(name)
const node=shape?document.createElementNS(space,name):document.createElement(name),own=plain(rest[0])?rest.shift():{}
if(names.length)node.setAttribute('class',names.join(' '))
if(name==='button')node.type='button'
for(const[k,v]of Object.entries(own)){
if(v==null||v===false||k==='value')continue
if(k==='class'||k==='className')node.classList.add(...flat(v).join(' ').split(/\s+/).filter(Boolean))
else if(typeof v==='function')heed(node,k.replace(/^on/i,'').toLowerCase(),v)
else if(k.startsWith('--'))node.style.setProperty(k,v)
else if(plain(v)&&k==='style')for(const[a,b]of Object.entries(v))a.startsWith('--')?node.style.setProperty(a,b):node.style[a]=b
else if(k==='dataset')Object.assign(node.dataset,v)
else if(!shape&&k in node){node[k]=v;if(node[k]==null)node.setAttribute(k,v)}
else node.setAttribute(k,v===true?'':v)
}
node.append(...flat(rest));if(own.value!=null)node.value=own.value
return node}
const editable='[contenteditable]:not([contenteditable=false])',holding='details,select,textarea,input:not([type=file]),'+editable
const writing=e=>e.matches('textarea,'+editable+',input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=button],[type=submit],[type=reset],[type=file])')
const place=e=>e.matches('details')?'open':/^(checkbox|radio)$/.test(e.type)?'checked':e.matches(editable)?'innerHTML':'value'
const given=new WeakMap()
let composing=false,pressed=null,dragging=false,acted=null;const later=new Set()
const on=(names,f)=>{for(const n of names.split(' '))addEventListener(n,f,true)}
const free=()=>setTimeout(()=>{const all=[...later];later.clear();for(const f of all)f()})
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
return{kind:[e.localName,e.type,e.name,e.placeholder,e.getAttribute('aria-label'),e.id].join(),line,was:given.get(e),own:text(e),near:text(e.parentElement)}}
const twin=(m,root)=>{
let best=null,most=-1
for(const e of root.querySelectorAll(m.line[0][0])){
const n=mark(e,root)
if(n.kind!==m.kind||n.line.length!==m.line.length||n.line.some((x,i)=>x[0]!==m.line[i][0]))continue
const points=n.line.reduce((sum,x,i)=>sum+(x[1]===m.line[i][1])+(x[2]===m.line[i][2])+(x[3]===m.line[i][3]),(n.was===m.was)+2*(n.own===m.own)+2*(n.near===m.near))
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
const show=draw=>{
const main=document.body.appendChild(document.createElement('main'));let turn=0,owed=false,moves=false
const own=()=>again(),outside=()=>again(true)
const again=async late=>{
if(!late)owed=true
if(composing&&moves||!owed&&(pressed||dragging))return void later.add(late?outside:own)
const mine=++turn,held=main.contains(document.activeElement)&&document.activeElement!==main?document.activeElement:null,caret=held&&writing(held)?[held.selectionStart,held.selectionEnd]:[]
const made=flat(await draw())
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
for(const[e,x,y]of places)e?.scrollTo(x,y)
if(focus&&!main.contains(document.activeElement)){focus.focus({preventScroll:true});if(from[0]!=null&&writing(focus))focus.setSelectionRange(...from)}
}
aibo.onchange(outside);again();return own}
const date=x=>x instanceof Date?x:new Date(/^\d{4}-\d\d-\d\d$/.test(x)?x+'T00:00':x)
const count=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5
const days=x=>x==null||x===''?NaN:count(date(x))-count(new Date())
const day=(x,how={month:'short',day:'numeric',weekday:'short'})=>x==null||x===''?'':date(x).toLocaleDateString(lang,how)
const near=new Intl.RelativeTimeFormat(lang,{numeric:'auto'})
const when=x=>{const n=days(x);return n!==n?'':Math.abs(n)<15?near.format(n,'day'):day(x)}
const timeline=(rows,{marks=[],from,to}={})=>{
const known=[...rows.flatMap(r=>[r.from,r.to]),...marks.flatMap(m=>[m.day,m.to]),from,to].map(days).filter(n=>n===n).concat(0)
let a=from?days(from):Math.min(...known),b=(to?days(to):Math.max(...known))+1
const room=Math.max(.5,(b-a)*.04);a-=from?0:room;b+=to?0:room
const at=n=>Math.min(100,Math.max(0,(n-a)/(b-a)*100)),now=new Date(),here=(now.getHours()+now.getMinutes()/60)/24
const left=n=>({left:at(n)+'%'}),reach=(n,m)=>({left:at(n)+'%',width:Math.max(0,at(m)-at(n))+'%'})
const step=[1,2,7,14,30,91,182,365].find(s=>(b-a)/s<=6)||730,words=[]
const word=(n,text,c)=>{if(n>=a&&n<=b&&text)words.push({p:at(n),text,c})}
word(here,near.format(0,'day').replace(/^./,c=>c.toUpperCase()),'blue')
for(const m of marks)word((days(m.day)+days(m.to||m.day)+1)/2,m.title,m.class||'soft')
for(let n=Math.ceil(a);n<b;n++){
const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+n),i=count(d)
if(step<7?i%step:step<30?(i+3)%step:d.getDate()!==1||d.getMonth()%Math.round(step/30))continue
word(n+.5,day(d,step<30?{month:'numeric',day:'numeric'}:{month:'short',...(step>90?{year:'2-digit'}:{})}))
}
const axis=h('.track',words.map(w=>h('span',{class:w.c},w.text)))
new ResizeObserver(()=>{
const wide=axis.clientWidth,taken=[],free=(l,w)=>l>=0&&l+w<=wide&&!taken.some(t=>l<t.r+8&&l+w>t.l-8)
words.forEach((word,i)=>{
const label=axis.children[i];label.hidden=false
const w=label.offsetWidth,l=Math.min(wide-w,Math.max(0,word.p/100*wide-w/2))
const beside=word.c?taken.flatMap(t=>[t.r+8,t.l-8-w]).filter(x=>Math.abs(x-l)<w+16).sort((x,y)=>Math.abs(x-l)-Math.abs(y-l)):[]
const place=[l,...beside].find(x=>free(x,w))
if(place===undefined)return void(label.hidden=true)
label.style.left=place+'px';taken.push({l:place,r:place+w})
})}).observe(axis)
return h('.time',h('.axis',h('.main'),axis),
rows.map(r=>{const end=days(r.to),begin=days(r.from),point=end+.5
return h(r.onclick?'button':'div',{onclick:r.onclick,class:r.class&&'row'},
h('.main',h('b',r.title),r.note&&h('small',r.note)),
h('.track',{class:r.class},
marks.map(m=>h('.mark',{class:m.class,title:m.title,style:reach(days(m.day),days(m.to||m.day)+1)})),
h('.now',{style:left(here)}),
end!==end?null:begin===begin?h('.span',{title:day(r.from)+' – '+day(r.to),style:reach(begin,end+1)}):[h('.way',{style:reach(Math.min(here,point),Math.max(here,point))}),h('.point',{title:day(r.to),style:left(point)})]))}))}
return{h,show,day,days,when,timeline}}`
