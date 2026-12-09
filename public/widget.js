// Website widget. Add one line to any page:
//
//   <script src="https://YOUR-HOST/widget.js" data-title="Questions? Ask us" defer></script>
//
// It adds a button in the bottom right corner that opens the assistant in a
// small panel. The panel is an iframe served by the assistant, so the website
// needs no other code and its own styles cannot break it.
(function () {
  var me = document.currentScript || document.querySelector('script[src*="widget.js"]')
  var origin = new URL(me.src, location.href).origin
  var title = me.getAttribute('data-title') || 'Ask a question'
  var color = me.getAttribute('data-color') || '#2b4fce'

  var css = document.createElement('style')
  css.textContent =
    '#dcw-btn{position:fixed;right:20px;bottom:20px;z-index:2147483646;border:0;background:' + color + ';color:#fff;' +
    'font:700 15px/1 "Helvetica Neue",Helvetica,Arial,sans-serif;padding:14px 18px;border-radius:4px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25)}' +
    '#dcw-frame{position:fixed;right:20px;bottom:76px;z-index:2147483647;width:400px;height:600px;max-height:calc(100vh - 100px);' +
    'max-width:calc(100vw - 40px);border:1px solid #c9cedb;border-radius:4px;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.2);display:none}' +
    '#dcw-frame.open{display:block}'
  document.head.appendChild(css)

  var btn = document.createElement('button')
  btn.id = 'dcw-btn'
  btn.type = 'button'
  btn.textContent = title
  var frame = document.createElement('iframe')
  frame.id = 'dcw-frame'
  frame.title = title
  frame.setAttribute('loading', 'lazy')

  btn.onclick = function () {
    if (!frame.src) frame.src = origin + '/embed'
    var open = frame.classList.toggle('open')
    btn.textContent = open ? 'Close' : title
  }
  document.body.appendChild(frame)
  document.body.appendChild(btn)
})()
