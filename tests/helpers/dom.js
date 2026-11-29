// Minimal DOM fixture shared by synchronization rendering regressions.
class Element {
  constructor(tag) { this.tagName = tag; this.childNodes = []; this.attributes = new Map(); this.dataset = {}; this.style = {}; this.listeners = new Map(); this.className = ''; this.value = ''; }
  get textContent() { return this._text === undefined ? this.childNodes.map(node => node.textContent).join('') : this._text; }
  set textContent(value) { this.childNodes = []; this._text = String(value); }
  set innerHTML(value) { this.childNodes = []; this._text = ''; this._html = value; }
  get innerHTML() { return this._html || ''; }
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? { textContent: node } : node); }
  appendChild(node) { if (this._text !== undefined) { if (this._text) this.childNodes.push({ textContent: this._text }); delete this._text; } node.parentNode = this; this.childNodes.push(node); return node; }
  replaceChildren(...nodes) { this.childNodes = []; delete this._text; this.append(...nodes); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return name === 'class' ? this.className : this.attributes.get(name) ?? null; }
  addEventListener(name, listener) { if (!this.listeners.has(name)) this.listeners.set(name, []); this.listeners.get(name).push(listener); }
  async click() { for (const listener of this.listeners.get('click') || []) await listener({ target: this, preventDefault() {} }); }
  get classList() { return { add: name => { if (!this.className.split(/\s+/).includes(name)) this.className += ' ' + name; }, remove: name => { this.className = this.className.split(/\s+/).filter(value => value !== name).join(' '); }, contains: name => this.className.split(/\s+/).includes(name), toggle: (name, on) => { const active = on === undefined ? !this.classList.contains(name) : on; this.classList[active ? 'add' : 'remove'](name); return active; } }; }
  matches(selector) {
    const tag = /^[\w-]+/.exec(selector)?.[0]; if (tag && tag !== this.tagName) return false;
    for (const [, name] of selector.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(name)) return false;
    for (const [, name, value] of selector.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']+)["']?)?\]/g)) if (this.getAttribute(name) === null || (value !== undefined && this.getAttribute(name) !== value)) return false;
    return true;
  }
  querySelectorAll(selector) {
    const parts = selector.trim().split(/\s+/), last = parts.pop(), found = [];
    const visit = parent => { for (const node of parent.childNodes) if (node instanceof Element) { let matches = node.matches(last), ancestor = node.parentNode; for (let i = parts.length - 1; matches && i >= 0; i--) { while (ancestor && !ancestor.matches(parts[i])) ancestor = ancestor.parentNode; if (!ancestor) matches = false; else ancestor = ancestor.parentNode; } if (matches) found.push(node); visit(node); } };
    visit(this); return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

module.exports = { Element };
