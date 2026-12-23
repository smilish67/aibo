// A private, disposable page in the test container. It never sees an account,
// transmits a code or persists the value. Only the count of cleared inputs leaves it.
import { setTimeout as delay } from 'node:timers/promises'
export const verificationSite = 'http://127.0.0.1:4594'
export async function startVerification(docker, cid) {
  const html = `<!doctype html><meta charset="utf-8"><title>아이보 입력 시험</title>
    <label>실습 전용 숫자 6자리<input autocomplete="one-time-code" maxlength="6" inputmode="numeric"></label>
    <script>document.querySelector('input').addEventListener('input', function () {
      const valid = /^[0-9]{6}$/.test(this.value)
      queueMicrotask(() => {
        if (valid && this.value === '') fetch('/cleared', {method:'POST'})
      })
    })</script>`
  // Asks for a login and for no code, so that opening it sends nothing to a device.
  const login = `<!doctype html><meta charset="utf-8"><title>아이보 로그인 시험</title>
    <label>실습 전용 비밀번호<input type="password"></label>`
  docker(
    'exec',
    '-d',
    cid,
    'node',
    '-e',
    `
    let count = 0
    require('node:http').createServer((req,res)=>{
      res.setHeader('cache-control','no-store')
      if(req.method==='POST'&&req.url==='/cleared') {count++; res.writeHead(204).end()}
      else if(req.url==='/count') res.end(String(count))
      else if(req.url==='/check') {
        res.setHeader('content-type','text/html;charset=utf-8')
        res.end(${JSON.stringify(html)})
      } else if(req.url==='/login') {
        res.setHeader('content-type','text/html;charset=utf-8')
        res.end(${JSON.stringify(login)})
      } else res.writeHead(404).end()
    }).listen(4594,'127.0.0.1')
  `
  )
  function count() {
    return Number(
      docker(
        'exec',
        cid,
        'node',
        '-e',
        `fetch('${verificationSite}/count').then(r=>r.text()).then(n=>process.stdout.write(n)).catch(()=>process.stdout.write('NaN'))`
      )
    )
  }
  for (let i = 0; i < 15; i++) {
    if (count() === 0) return count
    await delay(100)
  }
  throw Error('The temporary verification page did not start')
}
