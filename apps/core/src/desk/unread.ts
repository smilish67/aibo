// What of the writing in a view nobody can read, as it stands there: words on words, a bar or a line
// through a label, letters cut off, beyond the edge or in the colour of what they stand on. Aibo cannot
// see the page it wrote, and these are the mistakes that everybody else sees at once. It runs inside the
// view, so it is text here and may use nothing from outside. It returns sentences, at most eight.
//
// It would rather miss something than call something wrong that is meant: a label within a bar, a pale
// band behind the days off, a line that ends behind a label with a ground of its own, writing that
// scrolls or ends in “…”, turned writing on an axis.
export const unread = String.raw`()=>{
const root=document.documentElement,found=new Set(),looks=new Map()
const look=e=>{let s=looks.get(e);if(!s)looks.set(e,s=getComputedStyle(e));return s}
const strong=(c,least=.3)=>{const n=(c||'').match(/[\d.]+/g);return !!n&&(n.length<4||+n[3]>=least)}
const seen=e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true})
const ink=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),lights=new Map()
const light=layers=>{const key=layers.join('|');let l=lights.get(key)
if(l===undefined){for(const c of layers){ink.fillStyle=c;ink.fillRect(0,0,1,1)}
const[r,g,b]=[...ink.getImageData(0,0,1,1).data].map(v=>(v/=255)<=.04?v/12.92:((v+.055)/1.055)**2.4)
lights.set(key,l=.2126*r+.7152*g+.0722*b+.05)}
return l}
const name=w=>'“'+(w.length>40?w.slice(0,39)+'…':w)+'”'
const texts=[],walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
for(let node;(node=walk.nextNode())&&texts.length<1500;){
const words=node.data.replace(/\s+/g,' ').trim(),own=node.parentElement
if(!words||own.closest('script,style,select,textarea,title,desc,noscript')||!seen(own))continue
const m=own.getScreenCTM&&own.getScreenCTM()
if(m&&(Math.abs(m.b)>.01||Math.abs(m.c)>.01))continue
const clips=[],boxes=[],grounds=[],layers=[];let out=false,turned=false,drawn=false
for(let e=own;e&&e!==document.body;e=e.parentElement){
const s=look(e),held=s.position!=='static'||s.transform!=='none'
if(/matrix\((?!1, 0, 0, 1,)/.test(s.transform)&&!/matrix\([\d.]+, 0, 0, [\d.]+,/.test(s.transform))turned=true
if(!out||held){
out=false
if(s.overflowX!=='visible'||s.overflowY!=='visible')
clips.push({box:e.getBoundingClientRect(),x:/hidden|clip/.test(s.overflowX),y:/hidden|clip/.test(s.overflowY),dots:s.textOverflow==='ellipsis'||(s.webkitLineClamp&&s.webkitLineClamp!=='none')})
}
if(s.position==='absolute'||s.position==='fixed')out=true
if(!grounds.length){drawn||=s.backgroundImage!=='none';layers.unshift(s.backgroundColor)}
if(e.namespaceURI!=='http://www.w3.org/2000/svg'&&s.display!=='inline'&&strong(s.backgroundColor)){boxes.push(e.getBoundingClientRect());if(strong(s.backgroundColor,.95))grounds.push(e)}
}
if(turned)continue
if(grounds.length&&!drawn&&!m){const under=light(layers),over=light([...layers,look(own).color]);if(Math.max(under,over)/Math.min(under,over)<1.5)found.add(name(words)+' has the colour of what it stands on')}
const range=document.createRange();range.selectNodeContents(node)
for(const r of range.getClientRects()){
if(r.width<2||r.height<4)continue
const at={l:r.left+1,r:r.right-1,t:r.top+r.height*.22,b:r.bottom-r.height*.22,words,own,grounds}
let cut='',dots=false
for(const c of clips){
dots||=c.dots
if(c.x&&!dots&&r.right>c.box.left&&r.left<c.box.right){if(at.r>c.box.right+3)cut='right';else if(at.l<c.box.left-3)cut='left'}
if(c.y&&!dots&&at.b>c.box.top&&at.t<c.box.bottom){if(at.b>c.box.bottom+2)cut='bottom';else if(at.t<c.box.top-2)cut='top'}
at.l=Math.max(at.l,c.box.left);at.r=Math.min(at.r,c.box.right);at.t=Math.max(at.t,c.box.top);at.b=Math.min(at.b,c.box.bottom)
}
if(at.r-at.l<2||at.b-at.t<2)continue
if(cut)found.add(name(words)+' is cut off at the '+cut)
else if(at.r>root.clientWidth+2)found.add(name(words)+' goes beyond the right edge of the page')
else if(at.l<-2)found.add(name(words)+' goes beyond the left edge of the page')
else if(!dots&&boxes.some(b=>b.width>4&&(at.r>b.right+2||at.l<b.left-2||at.b>b.bottom+2||at.t<b.top-2)))found.add(name(words)+' does not fit into its box')
texts.push(at)
}
}
const hit=(a,b,x=2,y=2)=>Math.min(a.r,b.r)-Math.max(a.l,b.l)>x&&Math.min(a.b,b.b)-Math.max(a.t,b.t)>y
texts.forEach((a,i)=>{for(let j=i+1;j<texts.length;j++){const b=texts[j]
if(a.own!==b.own&&hit(a,b))found.add(name(a.words)+' and '+name(b.words)+' lie on each other')}})
const behind=(at,e)=>!(look(e).zIndex>0)&&at.grounds.some(o=>{const r=o.getBoundingClientRect();return !o.contains(e)&&o.compareDocumentPosition(e)&2&&r.left<=at.l&&r.right>=at.r&&r.top<=at.t&&r.bottom>=at.b})
const across=(at,e)=>{if(!e.contains(at.own)&&!at.own.contains(e)&&!behind(at,e))found.add('Something is drawn across '+name(at.words))}
let steps=40000,left=4000
for(const e of document.body.querySelectorAll('*')){
if(!left--)break
const s=look(e),shape=e instanceof SVGGeometryElement
if(e.closest('defs,clipPath,mask,pattern,symbol')||!seen(e))continue
if(shape){
if(!(strong(s.stroke)&&s.stroke!=='none'&&+s.strokeOpacity>=.3)&&!(e.tagName!=='line'&&strong(s.fill)&&s.fill!=='none'&&+s.fillOpacity>=.3))continue
const box=e.getBoundingClientRect(),near=texts.filter(a=>box.right>=a.l&&box.left<=a.r&&box.bottom>=a.t&&box.top<=a.b)
if(!near.length)continue
const m=e.getScreenCTM(),long=e.getTotalLength(),step=Math.max(2/(Math.hypot(m.a,m.b)||1),long/2000)
for(let d=0;d<=long&&near.length&&steps-->0;d+=step){
const p=e.getPointAtLength(d).matrixTransform(m),i=near.findIndex(a=>p.x>a.l+1&&p.x<a.r-1&&p.y>a.t&&p.y<a.b)
if(i>=0)across(near.splice(i,1)[0],e)
}
continue
}
if(e.namespaceURI==='http://www.w3.org/2000/svg')continue
const r=e.getBoundingClientRect(),parts=[]
if(strong(s.backgroundColor)||/gradient/.test(s.backgroundImage))parts.push({l:r.left,r:r.right,t:r.top,b:r.bottom})
else for(const[side,l,t,w,h]of[['Top',r.left,r.top,r.width,0],['Bottom',r.left,r.bottom,r.width,0],['Left',r.left,r.top,0,r.height],['Right',r.right,r.top,0,r.height]]){
const thick=parseFloat(s['border'+side+'Width'])
if(!thick||!strong(s['border'+side+'Color']))continue
const back=side==='Bottom'||side==='Right'?thick:0
parts.push({l:l-(h?back:0),r:l+(w||thick-(h?back:0)),t:t-(w?back:0),b:t+(h||thick-(w?back:0))})
}
for(const p of parts)for(const a of texts){
if(p.l<=a.l&&p.r>=a.r&&p.t<=a.t&&p.b>=a.b)continue
if(hit(a,p,Math.min(2,(p.r-p.l)*.6),Math.min(2,(p.b-p.t)*.6)))across(a,e)
}
}
return[...found].slice(0,8)}`
