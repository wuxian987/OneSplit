// Keep this entry parseable by older WebViews so that startup problems are visible.
(function () {
  var entry = document.createElement('script')
  var hint = document.querySelector('#app p')
  if (!('noModule' in entry) || !window.Element || !Element.prototype.replaceChildren || !Array.prototype.flat) {
    hint.textContent = '此设备的网页组件版本较旧。请更新 Android 系统 WebView 或 Chrome，再重新打开一块分账。'
    return
  }
  entry.type = 'module'
  entry.src = 'ui.js'
  entry.onerror = function () {
    hint.textContent = '应用页面加载失败。请更新系统网页组件后重试，如仍有问题，请核对安装包版本。'
  }
  document.body.appendChild(entry)
})()
