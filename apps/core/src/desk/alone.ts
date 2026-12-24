// What a view holds goes nowhere but to the app. The policy it is served with closes the ordinary ways
// out, and none covers these two:
// - A frame inside the page brings a window of its own, and with it the peer connections that were
//   taken away from this one.
// - A link has a name looked up or a connection opened before anything is loaded, and an address may say
//   anything.
// Chromium closes both when a page may only connect to where it came from. Safari doesn't know that
// header (27). So a page can't make such elements at all: not as it is served, not out of a text and not
// by their names. They become an element that shows nothing. The browser hands every text that is to
// turn into markup or a script to the bridge first, so a way we haven't thought of is closed as well.
const kinds = 'iframe|frame|frameset|object|embed|link|meta|base'
const tags = `<(?:[^\\s<>/:]+:)?(?:${kinds})(?=[\\s/>])`

/** The page as it is served. */
export const plain = (html: string) => html.replace(new RegExp(tags, 'gi'), '<wbr')

/** The first thing that runs in a page, as text. What it goes by is its own, so nothing the page puts in
 * place of it changes anything. */
export const alone = String.raw`
for(const k of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport','XSLTProcessor'])delete window[k]
{const{apply}=Reflect,{exec,[Symbol.replace]:swap}=RegExp.prototype
const own=(text,flags)=>Object.defineProperties(RegExp(text,flags),{exec:{value:exec},flags:{value:flags}})
const put=(text,re,by)=>apply(swap,re,[text,by])
const tags=own(${JSON.stringify(tags)},'gi'),kind=own('^(?:[^:]*:)?(?:${kinds})$','i'),entity=own('<!(?=ENTITY)','g'),half=own('<[^>]*$','')
const clean=text=>put(put(text,tags,'<wbr'),entity,'<')
window.trustedTypes?.createPolicy('default',{
createHTML:(text,_,to)=>to==='HTMLIFrameElement srcdoc'?'':clean(to==='Document write'||to==='Document writeln'?put(text,half,''):text),
createScript:(text,_,to)=>to==='Location href'?null:text,createScriptURL:url=>url})
for(const[on,name,at]of[[Document.prototype,'createElement',0],[Document.prototype,'createElementNS',1],[DOMImplementation.prototype,'createDocument',1]]){
const make=on[name]
on[name]=function(...a){if(a[at]!=null)a[at]=put(''+a[at],kind,'wbr');return apply(make,this,a)}}
const{define}=CustomElementRegistry.prototype
CustomElementRegistry.prototype.define=function(name,made){return apply(define,this,[name,made])}
for(const what of[Document,ShadowRoot,Element,CharacterData])for(const on of[what,what.prototype])for(const name of Object.getOwnPropertyNames(on))
if(/HTML/.test(name)&&!/^(?:inner|outer|insertAdjacent|get)HTML$/.test(name))delete on[name]}
`
