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
const drawn=new Set('svg g path line rect circle ellipse polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask pattern marker use'.split(' '))
const plain=x=>!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const flat=x=>x==null||typeof x==='boolean'?[]:typeof x==='object'&&!(x instanceof Node)&&x[Symbol.iterator]?[...x].flatMap(flat):[x]
const h=(what,...rest)=>{
const[tag,...names]=String(what).split('.'),name=tag||'div',shape=drawn.has(name)
const node=shape?document.createElementNS(space,name):document.createElement(name),own=plain(rest[0])?rest.shift():{}
if(names.length)node.setAttribute('class',names.join(' '))
if(name==='button')node.type='button'
for(const[k,v]of Object.entries(own)){
if(v==null||v===false||k==='value')continue
if(k==='class'||k==='className')node.classList.add(...flat(v).join(' ').split(/\s+/).filter(Boolean))
else if(typeof v==='function')node.addEventListener(k.replace(/^on/i,'').toLowerCase(),v)
else if(k.startsWith('--'))node.style.setProperty(k,v)
else if(plain(v)&&k==='style')for(const[a,b]of Object.entries(v))a.startsWith('--')?node.style.setProperty(a,b):node.style[a]=b
else if(k==='dataset')Object.assign(node.dataset,v)
else if(!shape&&k in node)node[k]=v
else node.setAttribute(k,v===true?'':v)
}
node.append(...flat(rest));if(own.value!=null)node.value=own.value
return node}
let composing=false;const later=[]
addEventListener('compositionstart',()=>{composing=true})
addEventListener('compositionend',()=>{composing=false;setTimeout(()=>{for(const f of later.splice(0))f()})})
const show=draw=>{
const main=document.body.appendChild(document.createElement('main'));let turn=0
const again=async outside=>{
const mine=++turn,made=flat(await draw())
if(mine!==turn)return
if(composing)return void later.push(()=>again(outside))
const at=document.activeElement,inside=at!==main&&main.contains(at)
const field=inside&&at.matches('textarea,input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=button])')
if(field&&outside)return void at.addEventListener('blur',()=>again(true),{once:true})
const way=[],from=field?[at.selectionStart,at.selectionEnd]:[]
if(inside)for(let e=at;e!==main;e=e.parentElement)way.unshift([...e.parentElement.children].indexOf(e))
main.replaceChildren(...made)
if(!inside)return
const next=way.reduce((e,i)=>e&&e.children[i],main)
if(!next||next.tagName!==at.tagName)return
next.focus({preventScroll:true});if(from[0]!=null)next.setSelectionRange(...from)
}
aibo.onchange(()=>again(true));again();return()=>again()}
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
