/* Small renderer for the SOUT PAY prototype: {{holes}}, <sc-if>, <sc-for>, events. */
(function () {
  var pending = false, app = null, root = null, tree = [], mounted = false;

  window.DCLogic = class {
    constructor(props) { this.props = props || {}; }
    setState(u, cb) {
      var next = typeof u === 'function' ? u(this.state) : u;
      this.state = Object.assign({}, this.state, next);
      if (cb) (this._cbs || (this._cbs = [])).push(cb);
      schedule();
    }
    forceUpdate() { schedule(); }
    componentDidMount() {}
    componentDidUpdate() {}
    renderVals() { return {}; }
  };

  function schedule() { if (pending || !app) return; pending = true; queueMicrotask(render); }

  function lookup(path, scope) {
    var keys = path.split('.'), o;
    for (var i = scope.length - 1; i >= 0; i--) if (keys[0] in scope[i]) { o = scope[i][keys[0]]; break; }
    for (var j = 1; j < keys.length && o != null; j++) o = o[keys[j]];
    return o;
  }
  var WHOLE = /^\s*\{\{([^}]*)\}\}\s*$/;
  function value(str, scope) {
    var m = WHOLE.exec(str);
    if (m) return lookup(m[1].trim(), scope);
    return str.replace(/\{\{([^}]*)\}\}/g, function (_, h) {
      var v = lookup(h.trim(), scope);
      return v == null || typeof v === 'boolean' ? '' : v;
    });
  }

  var uid = 0;
  function id(node) { return node._uid || (node._uid = ++uid); }

  function expand(nodes, scope, path, out, raw) {
    nodes.forEach(function (n) {
      if (n.nodeType === 3) {
        var t = value(n.nodeValue, scope);
        if (t == null || typeof t === 'boolean') t = '';
        out.push({ key: id(n) + path, text: !raw && app.say ? app.say(String(t)) : String(t) });
        return;
      }
      if (n.nodeType !== 1) return;
      var tag = n.localName;
      if (tag === 'sc-if') {
        if (value(n.getAttribute('value'), scope)) expand(Array.from(n.childNodes), scope, path, out, raw);
        return;
      }
      if (tag === 'sc-for') {
        var list = value(n.getAttribute('list'), scope), as = n.getAttribute('as');
        (Array.isArray(list) ? list : []).forEach(function (item, i) {
          var s = {}; s[as] = item; s.$index = i;
          expand(Array.from(n.childNodes), scope.concat([s]), path + '.' + i, out, raw);
        });
        return;
      }
      var attrs = {}, on = {};
      Array.from(n.attributes).forEach(function (a) {
        if (a.name.indexOf('on') === 0) { var f = value(a.value, scope); if (typeof f === 'function') on[a.name.slice(2)] = f; }
        else attrs[a.name] = a.value.indexOf('{{') < 0 ? a.value : value(a.value, scope);
      });
      // the test panel is not part of the app: never reworded
      var skip = raw || tag === 'aside';
      if (!skip && app.say) ['aria-label', 'placeholder'].forEach(function (k) { if (typeof attrs[k] === 'string') attrs[k] = app.say(attrs[k]); });
      var kids = [];
      expand(Array.from(n.childNodes), scope, path, kids, skip);
      out.push({ key: id(n) + path, tag: tag, ns: n.namespaceURI, attrs: attrs, on: on, kids: kids });
    });
    return out;
  }

  function setAttr(el, name, v) {
    if (name === 'disabled' || name === 'checked') { el[name] = !!v; if (v) el.setAttribute(name, ''); else el.removeAttribute(name); return; }
    if (name === 'value') { var s = v == null ? '' : String(v); if (el.value !== s) el.value = s; return; }
    if (v == null || (v === false && name.indexOf('aria-') !== 0)) { el.removeAttribute(name); return; }
    el.setAttribute(name, String(v));
  }

  function listen(el, on) {
    // "change" behaves like React: it fires on every keystroke in a text field
    var map = {};
    Object.keys(on).forEach(function (k) {
      var type = k === 'change' && /^(input|textarea)$/.test(el.localName) && !/^(checkbox|radio|file)$/.test(el.type) ? 'input' : k;
      map[type] = on[k];
    });
    el._on = el._on || {};
    Object.keys(map).forEach(function (type) {
      if (!(type in el._on)) el.addEventListener(type, function (e) { var f = el._on[type]; if (f) f(e); });
      el._on[type] = map[type];
    });
    Object.keys(el._on).forEach(function (type) { if (!map[type]) el._on[type] = null; });
  }

  function patch(parent, old, vnodes) {
    var byKey = new Map();
    old.forEach(function (o) { byKey.set(o.v.key, o); });
    var next = vnodes.map(function (v) {
      var o = byKey.get(v.key);
      if (o) byKey.delete(v.key);
      else o = { el: v.tag ? document.createElementNS(v.ns, v.tag) : document.createTextNode(''), v: { key: v.key }, kids: [] };
      if (!v.tag) { if (o.el.nodeValue !== v.text) o.el.nodeValue = v.text; }
      else {
        var before = o.v.attrs || {};
        Object.keys(before).forEach(function (k) { if (!(k in v.attrs)) o.el.removeAttribute(k); });
        Object.keys(v.attrs).forEach(function (k) { if (k !== 'value' && before[k] !== v.attrs[k]) setAttr(o.el, k, v.attrs[k]); });
        listen(o.el, v.on);
        o.kids = patch(o.el, o.kids, v.kids);
        if ('value' in v.attrs) setAttr(o.el, 'value', v.attrs.value);
      }
      o.v = v;
      return o;
    });
    byKey.forEach(function (o) { o.el.remove(); });
    var cursor = parent.firstChild;
    next.forEach(function (o) {
      if (o.el === cursor) cursor = cursor.nextSibling;
      else parent.insertBefore(o.el, cursor);
    });
    return next;
  }

  function render() {
    pending = false;
    var vals = app.renderVals();
    tree = patch(root, tree, expand(Array.from(document.getElementById('tpl').content.childNodes), [vals], '', []));
    try { if (!mounted) { mounted = true; app.componentDidMount(); } else app.componentDidUpdate({}); }
    catch (e) { console.error(e); }
    var cbs = app._cbs || []; app._cbs = [];
    cbs.forEach(function (f) { f(); });
  }

  window.mountApp = function (Component, el) { root = el; app = new Component({}); render(); };
  window.addEventListener('beforeunload', function () { if (app && app.componentWillUnmount) app.componentWillUnmount(); });
})();
