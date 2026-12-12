/** Drive the real packaged renderer in a private, invisible user profile. */
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {_electron as electron} from 'playwright-core'

const require=createRequire(import.meta.url)
const output=process.env.AIBO_PROOFS
if(output)await mkdir(output,{recursive:true})
const executablePath=process.env.AIBO_EXECUTABLE||require('electron')
const root=await mkdtemp(path.join(tmpdir(),'aibo-desktop-check-'))
const env={...process.env,ORCA_BACKGROUND_LAUNCH:'1',AIBO_TEST:'1',AIBO_PAINT:output?'1':'0',AIBO_PROFILE:path.join(root,'profile')}
const issues=[]
const args=process.env.AIBO_EXECUTABLE?[]:['.']
args.push('--disable-renderer-backgrounding','--disable-background-timer-throttling')
if(process.platform==='linux'||output)args.push('--disable-gpu')
if(process.platform==='linux'&&process.getuid()===0)args.push('--no-sandbox')
let instance,page
async function start(){
  instance=await electron.launch({executablePath,args,env,timeout:24000})
  page=await instance.firstWindow({timeout:20000})
  page.setDefaultTimeout(12000)
  page.on('pageerror',err=>issues.push(err.message))
  page.on('console',m=>{if(m.type()==='error')issues.push(m.text().slice(0,320))})
  page.on('request',r=>{if(/^https?:/.test(r.url()))issues.push('Unexpected network request')})
  await size(1376,876)
  await page.locator('.desktop').waitFor()
  assert.equal(await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),false)
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined')
  await page.evaluate(()=>document.fonts.ready)
}
async function size(w,h){
 await instance.evaluate(({BrowserWindow},[width,height])=>BrowserWindow.getAllWindows().find(win=>!win.isTransparent?.()&&win.getTitle()==='아이보')?.setSize(width,height),[w,h])
}
const shot=async(name,target=page)=>{
 if(!output)return
 const toast=target.getByRole('button',{name:'안내 닫기'})
 if(await toast.isVisible())await toast.click({timeout:1000}).catch(()=>{})
 await target.waitForTimeout(480)
 const win=await instance.browserWindow(target)
 const data=await win.evaluate(window=>new Promise((resolve,reject)=>{
   const web=window.webContents
   const timeout=setTimeout(()=>reject(Error('Paint did not arrive')),5500)
   const render=(_,rect,frame)=>{
     const result=frame.toPNG()
     if(result.length<750){setTimeout(()=>web.invalidate(),80);return}
     web.off('paint',render)
     clearTimeout(timeout);resolve(result.toString('base64'))
   }
   web.on('paint',render)
   web.invalidate()
 }))
 await win.dispose()
 assert.ok(data.length>500,'Expected a rendered window for '+name)
 await writeFile(path.join(output,name+'.png'),Buffer.from(data,'base64'))
 console.log('Captured '+name)
}
async function dropOnCharacter(target,files){
 const bound=await target.locator('.stage .touch-character').first().boundingBox()
 assert.ok(bound,'Character should be visible')
 const cdp=await target.context().newCDPSession(target)
 try{
   for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{
     type,x:bound.x+bound.width*.5,y:bound.y+bound.height*.5,
     data:{items:[],files,dragOperationsMask:1}
   })
 }finally{await cdp.detach().catch(()=>{})}
}
const button=s=>page.getByRole('button',{name:s,exact:true}).first()
const nav=async(s,sel)=>{await page.locator('.sidebar button[title="'+s+'"]').click();await page.locator(sel).first().waitFor()}
const invoke=(op,args)=>page.evaluate(([command,data])=>window.aibo.invoke(command,data),[op,args])
const state=()=>invoke('app:state')
const dialog=()=>page.getByRole('dialog').last()
const byDialog=async name=>dialog().getByRole('button',{name,exact:true}).click()
const send=async message=>{
 const composer=page.getByRole('textbox',{name:'메시지'})
 await composer.fill(message)
 await composer.press('Enter')
 await page.locator('.turn.mine').last().getByText(message,{exact:true}).waitFor()
 await page.waitForFunction(()=>!document.querySelector('.turn.stream')&&document.querySelector('.turn.theirs.ready'))
}
async function stop(){
 if(!instance)return
 const proc=instance.process()
 const exit=new Promise(resolve=>proc.once('exit',resolve))
 try{
   await page.evaluate(()=>window.aibo.invoke('window:quit')).catch(()=>{})
   await Promise.race([exit,new Promise((_,reject)=>setTimeout(()=>reject(Error('App did not exit')),5500).unref())])
 }finally{await instance.close().catch(()=>{});instance=undefined}
 assert.ok(proc.exitCode===0,'Clean exit')
}
try{
 await start()
 await page.locator('.greeting').waitFor()
 await shot('01-home')
 const original=await state()
 assert.equal(original.profiles.length,3)
 await page.locator('.nav-people button').nth(1).click()
 await page.waitForFunction(()=>document.querySelector('.character-select strong')?.textContent==='루루')
 await page.locator('.nav-people button').first().click()
 await page.waitForFunction(()=>document.querySelector('.character-select strong')?.textContent==='모리')
 await send('안녕 모리!')
 await send('/기억 회의 전에는 따뜻한 차를 준비해요')
 await page.locator('.proposal button.primary').last().click()
 await page.getByText('확인함',{exact:false}).first().waitFor()
 await send('/일정 내일 오후 3시 연구 노트 검토')
 await button('일정 검토').click()
 assert.equal(await dialog().locator('input[data-focus]').inputValue(),'연구 노트 검토')
 await shot('02-event')
 await byDialog('일정 추가')
 await page.waitForFunction(()=>!document.querySelector('dialog'))
 const saved=await state()
 assert.equal(saved.schedule.length,1)
 assert.equal(saved.schedule[0].time,'15:00')
 assert.match(saved.profiles[0].memory,/따뜻한 차/)
 await shot('03-chat')
 await nav('일정','.calendar-shell')
 await page.locator('.cal-cell').filter({hasText:'연구 노트 검토'}).first().locator('.date-number').click()
 await shot('04-calendar')
 await button('주').click()
 await page.locator('.weekly').waitFor()
 await button('목록').click()
 await page.locator('.calendar-list').waitFor()
 await button('대화').click()
 const file=path.join(root,'관찰 노트.md'),table=path.join(root,'자료.csv')
 await writeFile(file,'연못에 오리 5마리가 있어요.')
 await writeFile(table,'이름,수량\n연필,3\n책,1')
 await dropOnCharacter(page,[file,table])
 await page.locator('.composer .attachment').nth(1).waitFor()
 const composer=page.getByRole('textbox',{name:'메시지'})
 await composer.fill('첨부한 자료를 같이 볼까요?')
 await nav('보관함','.view[data-view=files] > *')
 await button('대화').click()
 await page.locator('.composer .attachment').nth(1).waitFor()
 assert.equal(await composer.inputValue(),'첨부한 자료를 같이 볼까요?')
 assert.equal(await readFile(file,'utf8'),'연못에 오리 5마리가 있어요.')
 await shot('04-drop')
 await send('자료를 요약해 줘')
 await page.locator('.turn.theirs').last().getByText(/오리 5마리/).first().waitFor()
 await nav('캐릭터 제작소','.studio')
 await shot('05-studio')
 await button('새 캐릭터').click()
 const name=page.locator('.studio input[maxlength="32"]')
 await name.fill('단추')
 await button('모습').click()
 await button('토끼').click()
 await page.getByRole('switch',{name:'안경'}).click()
 await button('목소리').click()
 await shot('06-voice')
 await page.locator('.studio-top').getByRole('button',{name:'캐릭터 만들기'}).click()
 await page.waitForFunction(()=>document.querySelector('.studio-roster [aria-pressed=true]')?.textContent?.trim()==='단추')
 let current=await state()
 assert.equal(current.profiles.length,4)
 assert.equal(current.profiles.at(-1).outfit.animal,'rabbit')
 assert.equal(current.profiles.at(-1).outfit.glasses,true)
 await button('대화하기').click()
 await page.locator('.greeting').waitFor()
 await nav('협업 작업실','.team-outer')
 await button('새 작업').click()
 await dialog().locator('textarea').first().fill('연구실 공간 정리, 실험 일지 분류, 책장 목록 만들기')
 await byDialog('단계별 검토')
 await shot('07-invite')
 await byDialog('작업 시작')
 await page.locator('.job-review').waitFor()
 await button('직접 수정하기').click()
 await page.locator('.job-review textarea').first().fill('분류할 책을 먼저 주제별로 나눕니다.')
 await button('승인하고 넘기기').click()
 await button('승인하고 저장').click()
 await page.locator('.job-banner').getByText('결과를 보관했어요.').waitFor()
 await shot('08-team')
 const job=(await state()).jobs[0]
 assert.equal(job.state,'done')
 assert.equal(job.steps[0].body,'분류할 책을 먼저 주제별로 나눕니다.')
 await nav('보관함','.view[data-view=files] > *')
 await page.getByText(job.artifact.name,{exact:false}).first().waitFor()
 await shot('09-files')
 await nav('브라우저와 PC','.view[data-view=browser] > *')
 await shot('10-browser')
 await nav('프로젝트','.view[data-view=project] > *')
 await shot('11-project')
 await nav('설정','.preferences')
 await button('모델 연결').click()
 await page.locator('.aibo-providers').waitFor()
 await shot('12-models')
 await button('음성 입력').click()
 await page.locator('.ah-settings').waitFor()
 await shot('13-input')
 await button('일반').click()
 await button('어둡게').click()
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark')
 await button('대화').click()
 await page.locator('.chat-view').waitFor()
 await shot('14-dark')
 await size(780,660)
 await shot('15-narrow')
 await size(1376,876)
 await button('캐릭터만 띄우기').click()
 const mini=instance.windows().find(w=>w!==page)||await instance.waitForEvent('window',{timeout:5000})
 assert.ok(mini)
 await mini.locator('.companion').waitFor()
 await shot('16-mini',mini)
 await dropOnCharacter(mini,[file])
 await page.waitForFunction(async()=>!(await window.aibo.invoke('app:state')).companion)
 await page.locator('.composer .attachment').first().waitFor()
 await composer.fill('이어서 할 일')
 await stop()
 await start()
 await page.locator('.composer .attachment').first().waitFor()
 assert.equal(await page.getByRole('textbox',{name:'메시지'}).inputValue(),'이어서 할 일')
 current=await state()
 assert.equal(current.profiles.length,4)
 assert.equal(current.schedule.length,1)
 assert.equal(current.jobs[0].state,'done')
 assert.equal(current.settings.theme,'dark')
 await stop()
 assert.deepEqual(issues,[])
 console.log('Desktop smoke passed · character, chat, memory, calendar, review, files, settings, mini, restart and clean exit')
}catch(e){
 console.error('Desktop smoke:',e,issues)
 if(page&&!page.isClosed()){
   console.error((await page.locator('body').innerText()).slice(-950))
   await shot('failure').catch(()=>{})
 }
 process.exitCode=1
}finally{
 if(instance)await instance.close().catch(()=>{})
 await rm(root,{recursive:true,force:true,maxRetries:4})
}
