const native = () => window.OneSplitNative;
const pngPrefix = 'data:image/png;base64,';

function fileName(name) {
  return String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 100) || '一块分账';
}

function asBlob(type, data) {
  if (data instanceof Blob) return data;
  if (type === 'image/png' && typeof data === 'string' && data.startsWith(pngPrefix)) {
    return new Blob([Uint8Array.from(atob(data.slice(pngPrefix.length)), ch => ch.charCodeAt(0))], {type});
  }
  return new Blob([data], {type});
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('文件编码失败，请重试'));
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

export async function copyText(text) {
  if (native()) {
    if (!native().copyText(text)) throw new Error('未能复制文字');
  } else {
    await navigator.clipboard.writeText(text);
  }
  return true;
}

export async function shareText(text) {
  if (native()) {
    if (!native().shareText(text)) throw new Error('无法打开系统分享');
    return true;
  }
  if (!navigator.share) throw new Error('当前浏览器未提供系统分享，可复制结算文字');
  try { await navigator.share({text}); return true; }
  catch (error) { if (error.name === 'AbortError') return false; throw error; }
}

let picking = false;
export async function chooseBackup() {
  if (picking) throw new Error('请先完成当前文件选择');
  picking = true;
  try {
    if (!native()) {
      const file = await new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json,text/plain';
        input.oncancel = () => resolve(null);
        input.onchange = () => resolve(input.files?.[0] ?? null);
        input.click();
      });
      if (!file) return null;
      if (file.size > 32 * 1024 * 1024) throw new Error('备份文件须在 32 MiB 以内');
      const bytes = await file.arrayBuffer();
      try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
      catch { throw new Error('备份编码有误，请选择完整的 UTF-8 文件'); }
    }
    return await new Promise((resolve, reject) => {
      function finish(event) {
        for (const type of events) window.removeEventListener(type, finish);
        if (event.type === 'onesplit-import-error') reject(new Error(String(event.detail || '文件读取失败')));
        else resolve(event.type === 'onesplit-import' ? event.detail : null);
      }
      const events = ['onesplit-import','onesplit-import-cancel','onesplit-import-error'];
      for (const type of events) window.addEventListener(type, finish);
      try {
        if (!native().pickBackup()) finish({type:'onesplit-import-error', detail:'无法打开文件选择器'});
      } catch (error) { finish({type:'onesplit-import-error', detail:error.message}); }
    });
  } finally { picking = false; }
}

let saving = false;
export async function saveFile(name, mime, data) {
  const blob = asBlob(mime, data);
  name = fileName(name);
  if (!native()) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return true;
  }
  if (saving) throw new Error('请先完成上一个文件的保存');
  saving = true;
  try {
    const encoded = await toBase64(blob);
    return await new Promise((resolve, reject) => {
      const finish = event => {
        window.removeEventListener('onesplit-file', finish);
        const result = event.detail || {};
        if (result.cancelled) resolve(false);
        else if (result.ok) resolve(true);
        else reject(new Error(result.message || '保存文件失败'));
      };
      window.addEventListener('onesplit-file', finish);
      try {
        if (!native().saveFile(name, mime, encoded)) finish({detail:{message:'无法打开保存位置'}});
      } catch (error) { finish({detail:{message:error.message}}); }
    });
  } finally { saving = false; }
}

export async function shareFile(name, mime, data) {
  const blob = asBlob(mime, data);
  name = fileName(name);
  if (native()) {
    if (!native().shareFile(name, mime, await toBase64(blob))) throw new Error('无法分享此文件');
    return true;
  }
  const files = [new File([blob], name, {type:mime})];
  if (!navigator.canShare?.({files})) throw new Error('当前浏览器未提供文件分享，可先保存文件');
  try { await navigator.share({files}); return true; }
  catch (error) { if (error.name === 'AbortError') return false; throw error; }
}

const money = cents => '¥' + Math.floor(Math.abs(cents) / 100).toLocaleString('zh-CN') + '.' + String(Math.abs(cents) % 100).padStart(2, '0');

function wrap(ctx, text, width) {
  const lines = [];
  let line = '';
  for (const char of text) {
    if (line && ctx.measureText(line + char).width > width) {
      lines.push(line); line = '';
    }
    line += char;
  }
  lines.push(line);
  return lines;
}

export async function makePosters(snapshot) {
  const width = 840, side = 52, blockWidth = width - 2 * side;
  const canvas = document.createElement('canvas');
  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法生成结算图');
  const pages = [[]];
  let used = 0;
  function block(entries) {
    const rows = [];
    for (const [text,size,bold,color] of entries) {
      const font = (bold ? '600 ' : '') + size + 'px sans-serif';
      ctx.font = font;
      for (const line of wrap(ctx,text,blockWidth)) rows.push({line,font,color,height:size+15});
    }
    const height = rows.reduce((sum,r) => sum+r.height,0)+18;
    if (used && used+height>1850) { pages.push([]); used=0; }
    pages[pages.length-1].push({rows,height}); used+=height;
  }
  block([['活动总消费　' + money(snapshot.total),34,true,'#153e34'],
    [snapshot.personCount+' 人参与  ·  '+snapshot.count+' 笔账单',26,false,'#4d655c']]);
  for (const row of snapshot.rows) {
    const net = row.net === 0 ? '已结清' : (row.net>0?'应收 ':'应付 ')+money(row.net);
    block([[row.name+'　'+net,30,true,'#183e32'],
      ['垫付 '+money(row.paid)+'　应摊 '+money(row.owed),25,false,'#50675e']]);
  }
  const heading=(snapshot.person?'个人相关转账':snapshot.optimal?'最少转账':'优化转账')+' · '+snapshot.transfers.length+' 笔';
  const instructions=snapshot.transfers.map(t=>[t.from+' → '+t.to+'　'+money(t.amount),29,true,'#205e47']);
  block([[heading,31,true,'#153e34'],...(instructions.length?[instructions[0]]:[])]);
  for (const line of instructions.slice(1)) block([line]);
  block([[snapshot.optimal?'全体方案已达到最少转账次数。':'本方案可结清全部款项，转账次数可能还有优化空间。',23,false,'#51685e']]);
  ctx.font='600 45px sans-serif';
  const titles=wrap(ctx,snapshot.title,blockWidth);
  ctx.font='26px sans-serif';
  const subtitles=wrap(ctx,snapshot.person?snapshot.person+'的个人结算':'全体成员结算',blockWidth);
  const header=108+titles.length*59+subtitles.length*38;
  const images=[];
  for(const [pageIndex,blocks] of pages.entries()){
    canvas.width=width; canvas.height=header+blocks.reduce((a,b)=>a+b.height,0)+120;
    ctx=canvas.getContext('2d'); ctx.fillStyle='#faf9f2'; ctx.fillRect(0,0,width,canvas.height);
    ctx.fillStyle='#164b3b'; ctx.fillRect(0,0,width,header);
    ctx.font='600 26px sans-serif'; ctx.fillStyle='#d9edaa';ctx.fillText('一块分账',side,56);
    ctx.font='600 45px sans-serif';ctx.fillStyle='#ffffff';
    titles.forEach((s,i)=>ctx.fillText(s,side,120+i*59));
    ctx.font='26px sans-serif';ctx.fillStyle='#e4eddc';
    subtitles.forEach((s,i)=>ctx.fillText(s,side,116+titles.length*59+i*38));
    let y=header+35;
    for(const entry of blocks){
      for(const row of entry.rows){
        ctx.font=row.font;ctx.fillStyle=row.color;ctx.textBaseline='top';ctx.fillText(row.line,side,y);y+=row.height;
      }
      ctx.fillStyle='#d8dfd2';ctx.fillRect(side,y+2,blockWidth,1);y+=18;
    }
    ctx.font='24px sans-serif';ctx.fillStyle='#52685b';ctx.fillText((pageIndex+1)+' / '+pages.length,side,canvas.height-58);
    const uri=canvas.toDataURL('image/png');
    if (!uri.startsWith(pngPrefix)) throw new Error('设备无法导出这张结算图片');
    images.push(uri);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  canvas.width=canvas.height=1;
  return images;
}
