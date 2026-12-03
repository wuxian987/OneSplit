import http from 'node:http'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

const require=createRequire(import.meta.url)
export const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const root=path.resolve(fileURLToPath(new URL('../web/',import.meta.url)))
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml'}
export async function serveApp(){
  const server=http.createServer(async(req,res)=>{
    try {
      const url=new URL(req.url,'http://localhost')
      const name=decodeURIComponent(url.pathname).slice(1)||'index.html'
      const target=path.resolve(root,name)
      if(!target.startsWith(root+path.sep))throw new Error('Unknown asset')
      const data=await readFile(target)
      res.writeHead(200,{'Content-Type':mime[path.extname(name)]||'application/octet-stream'});res.end(data)
    } catch {res.writeHead(404);res.end()}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return {base:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))}
}
