// 舊手機沒有的功能，只補網頁用到的
const def = (o, k, f) => { if (!o[k]) Object.defineProperty(o, k, { value: f, configurable: true, writable: true }); };
def(Array.prototype, 'flatMap', function (f, t) { return [].concat(...this.map(f, t)); });
def(Array.prototype, 'includes', function (x) { return this.indexOf(x) > -1; });
def(Object, 'entries', o => Object.keys(o).map(k => [k, o[k]]));
def(Object, 'values', o => Object.keys(o).map(k => o[k]));
def(Object, 'fromEntries', a => { const o = {}; for (const [k, v] of a) o[k] = v; return o; });
def(String.prototype, 'padStart', function (n, c) { let s = String(this); while (s.length < n) s = c + s; return s; });
// 舊瀏覽器不認得 flex 的 gap，改用外距
const d = document.createElement('div');
d.style.cssText = 'display:flex;flex-direction:column;gap:1px;position:absolute';
d.innerHTML = '<i></i><i></i>'; document.body.appendChild(d);
if (d.scrollHeight !== 1) document.documentElement.className += ' nogap';
d.parentNode.removeChild(d);
