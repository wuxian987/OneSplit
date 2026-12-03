import { report } from './settle.js'

self.onmessage = ({data}) => {
  try { self.postMessage({result:report(data)}) }
  catch (e) { self.postMessage({error:e.message}) }
}
