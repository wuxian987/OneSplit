import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import path from 'node:path'

export function debugEmulator(serial){
  if (!/^emulator-\d+$/.test(serial||'')) throw Error('Pass the dedicated Android emulator serial, e.g. emulator-5554')
  const pkg='app.onesplit.offline'
  const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT
  const adb=process.env.ADB || (sdk ? path.join(sdk,'platform-tools',process.platform==='win32'?'adb.exe':'adb') : 'adb')
  const run=(...args)=>execFileSync(adb,['-s',serial,...args],{encoding:'utf8',timeout:20000}).trim()
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const flags=run('shell','dumpsys','package',pkg)
  assert.match(flags,/flags=\[[^\]]*DEBUGGABLE/i,'Install the OneSplit debug APK on a dedicated test emulator first.')
  let socket,forward

  function disconnect() {
    socket?.close(); socket=undefined
    if(forward) { run('forward','--remove','tcp:'+forward);forward=undefined }
  }
  async function connect() {
    run('shell','am','start','-W','-n',pkg+'/.MainActivity')
    const pid=run('shell','pidof',pkg).split(/\s+/)[0]
    assert.match(pid,/^\d+$/)
    forward=run('forward','tcp:0','localabstract:webview_devtools_remote_'+pid)
    assert.match(forward,/^\d+$/)
    let target
    for(let i=0;i<50&&!target;i++){
      try{
        const url='http://127.0.0.1:'+forward+'/json/list'
        const targets=await (await fetch(url,{signal:AbortSignal.timeout(2000)})).json()
        target=targets.find(t=>t.url==='https://appassets.androidplatform.net/app/index.html')
      }catch{ /* WebView publishes its debug socket after the activity starts. */ }
      if(!target) await delay(350)
    }
    assert.ok(target,'The packaged OneSplit page did not open in the emulator.')
    const wsTarget=new URL(target.webSocketDebuggerUrl)
    assert.ok(/^\/devtools\/page\/[\w-]+$/.test(wsTarget.pathname))
    socket=new WebSocket('ws://127.0.0.1:'+forward+wsTarget.pathname)
    await new Promise((resolve,reject)=>{
      socket.addEventListener('open',resolve,{once:true})
      socket.addEventListener('error',()=>reject(Error('Emulator debug connection failed')),{once:true})
    })
  }
  let sequence=0
  async function evaluate(fn,...params){
    const id=++sequence
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{socket.removeEventListener('message',receive);reject(Error('Android check timed out'))},120000)
      function receive(event){
        const reply=JSON.parse(event.data)
        if(reply.id!==id)return
        clearTimeout(timer)
        socket.removeEventListener('message',receive)
        if(reply.error||reply.result?.exceptionDetails)reject(Error(reply.error?.message||reply.result.exceptionDetails.exception?.description||'WebView check failed'))
        else resolve(reply.result.result.value)
      }
      socket.addEventListener('message',receive)
      const expression='('+fn.toString()+')(...'+JSON.stringify(params)+')'
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
    })
  }
  return {pkg,run,connect,disconnect,evaluate}
}
