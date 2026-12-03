import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseBackup, copyText, saveFile, shareFile, shareText } from '../web/share.js';

const w = new EventTarget();
globalThis.window = w;
globalThis.FileReader = class {
  async readAsDataURL(blob) {
    this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
    this.onload();
  }
};
const notify = (type, detail) => w.dispatchEvent(new CustomEvent(type, {detail}));

test('file picker handles cancellation and subsequent selection independently', async () => {
  w.OneSplitNative = {pickBackup: () => true};
  const cancelled = chooseBackup();
  await assert.rejects(chooseBackup(), /选择/);
  notify('onesplit-import-cancel');
  assert.equal(await cancelled,null);
  const next = chooseBackup();
  notify('onesplit-import','{"活动":"周末"}');
  assert.equal(await next,'{"活动":"周末"}');
  const failure = chooseBackup();
  notify('onesplit-import-error','文件过大');
  await assert.rejects(failure,/文件过大/);
});

test('export keeps Unicode, creation failure and cancelled save explicit', async () => {
  let read;
  w.OneSplitNative = {saveFile(name,type,encoded) {
    read = [name,type,Buffer.from(encoded,'base64').toString('utf8')];
    queueMicrotask(() => notify('onesplit-file',{ok:false,cancelled:true}));
    return true;
  }};
  assert.equal(await saveFile('活动/导出.json','application/json','聚餐'),false);
  assert.deepEqual(read,['活动_导出.json','application/json','聚餐']);
  w.OneSplitNative.saveFile = () => false;
  await assert.rejects(saveFile('活动.json','application/json','{}'),/保存/);
});

test('text and image use the system bridge; image bytes survive conversion', async () => {
  const texts = [];
  let payload;
  w.OneSplitNative = {
    copyText(t){texts.push(t);return true},
    shareText(t){texts.push(t);return true},
    shareFile(n,m,b){payload=[n,m,b];return true}
  };
  assert.equal(await copyText('甲 → 乙 ¥1.01'),true);
  assert.equal(await shareText('支付方案'),true);
  assert.deepEqual(texts,['甲 → 乙 ¥1.01','支付方案']);
  assert.equal(await shareFile('结算.png','image/png','data:image/png;base64,iVBORw0KGgo='),true);
  assert.deepEqual(payload,['结算.png','image/png','iVBORw0KGgo=']);
  w.OneSplitNative.shareFile=()=>false;
  await assert.rejects(shareFile('活动.json','application/json','{}'),/分享/);
});
