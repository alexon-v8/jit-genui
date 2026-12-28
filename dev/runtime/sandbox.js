export const BLOCKED_TAGS = ['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'applet'];
const URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'background', 'data'];
const SAFE_DATA_IMG = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const cleanups = new WeakMap();
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function generateNonce() {
 const b = new Uint8Array(16);
 globalThis.crypto.getRandomValues(b);
 return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
export function buildCspMeta(nonce) {
 return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: https:; font-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';">`;
}
export function sanitizeUrl(raw) {
 const u = String(raw ?? '').trim().replace(/[\u0000-\u001F\u007F]/g, '');
 if (!u || u.startsWith('//')) return '';
 const l = u.toLowerCase();
 if (l.startsWith('javascript:') || l.startsWith('vbscript:')) return '';
 if (l.startsWith('data:')) return SAFE_DATA_IMG.test(u) ? u : '';
 if (l.startsWith('https:') || l.startsWith('http:') || l.startsWith('mailto:') || l.startsWith('./') || l.startsWith('../') || l.startsWith('/') || l.startsWith('#')) return u;
 return '';
}
export function sanitizeCss(raw) {
 return String(raw ?? '')
  .replace(/@import\b[^;]*;?/gi, '')
  .replace(/expression\s*\([^)]*\)/gi, 'none')
  .replace(/-moz-binding\s*:[^;]*(;|$)/gi, '')
  .replace(/behavior\s*:[^;]*(;|$)/gi, '')
  .replace(/url\s*\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi, (_, __, inner) => {
   const v = String(inner || '').trim();
   return SAFE_DATA_IMG.test(v) ? `url("${v}")` : 'none';
  })
  .replace(/<\/style/gi, '<\\/style');
}
export function sanitizeHtml(input) {
 const raw = String(input ?? '');
 const stripped = [];
 if (typeof DOMParser === 'function') {
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const cleanTree = (root) => {
   if (!root) return;
   for (const el of Array.from(root.querySelectorAll(BLOCKED_TAGS.join(',')))) {
    stripped.push({ type: 'tag', detail: el.tagName.toLowerCase() });
    el.remove();
   }
   for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.tagName === 'STYLE') {
     const safe = sanitizeCss(el.textContent || '');
     if (safe !== (el.textContent || '').trim()) stripped.push({ type: 'css', detail: 'style' });
     el.textContent = safe;
     continue;
    }
    for (const attr of Array.from(el.attributes)) {
     const name = attr.name.toLowerCase();
     if (name.startsWith('on') || name === 'srcdoc') {
      stripped.push({ type: 'attr', detail: name });
      el.removeAttribute(attr.name);
     } else if (name === 'style') {
      el.setAttribute('style', sanitizeCss(attr.value));
     } else if (URL_ATTRS.includes(name)) {
      const safe = sanitizeUrl(attr.value);
      if (!safe && attr.value.trim()) {
       stripped.push({ type: 'url', detail: name });
       el.removeAttribute(attr.name);
      } else if (safe) el.setAttribute(attr.name, safe);
     }
    }
   }
  };
  cleanTree(doc.head);
  cleanTree(doc.body);
  const styles = Array.from(doc.head?.querySelectorAll('style') || []).map((s) => `<style>${s.textContent}</style>`).join('');
  return { html: `${styles}${doc.body?.innerHTML || ''}`, stripped };
 }
 let out = raw;
 for (const tag of BLOCKED_TAGS) {
  const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/?>`, 'gi');
  out = out.replace(re, () => { stripped.push({ type: 'tag', detail: tag }); return ''; });
 }
 out = out.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css) => {
  const safe = sanitizeCss(css);
  if (safe !== css.trim()) stripped.push({ type: 'css', detail: 'style' });
  return `<style>${safe}</style>`;
 });
 out = out.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, () => { stripped.push({ type: 'attr', detail: 'on*' }); return ''; });
 out = out.replace(new RegExp(`\\b(${URL_ATTRS.join('|')})\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'gi'), (m, name, a, b, c) => {
  const val = a ?? b ?? c ?? '';
  const safe = sanitizeUrl(val);
  if (!safe && val.trim()) { stripped.push({ type: 'url', detail: name.toLowerCase() }); return ''; }
  return safe ? `${name}="${safe}"` : m;
 });
 out = out.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_, a, b) => `style="${sanitizeCss(a ?? b ?? '')}"`);
 return { html: out, stripped };
}
function buildBridge(nonce) {
 return `(function(){
function emitPainted(){requestAnimationFrame(function(){requestAnimationFrame(function(){window.parent.postMessage({type:'jit-painted',nonce:'${nonce}'},'*');});});}
window.addEventListener('message',function(e){
 if(e.source!==window.parent||!e.data||typeof e.data!=='object')return;
 if(e.data.type==='jit-freeform-update'){
  var st=document.getElementById('jit-freeform-style');
  if(st&&typeof e.data.css==='string')st.textContent=e.data.css;
  var root=document.getElementById('jit-freeform-root');
  if(root&&typeof e.data.html==='string')root.innerHTML=e.data.html;
  emitPainted();
 }else if(e.data.type==='jit-slot-update'&&typeof e.data.slot==='string'){
  var els=document.querySelectorAll('[data-morph-slot]');
  for(var i=0;i<els.length;i++){
   if(els[i].getAttribute('data-morph-slot')===e.data.slot){
    els[i].innerHTML=e.data.html||'';
    els[i].setAttribute('data-chunk-state',e.data.status||'ready');
   }
  }
  emitPainted();
 }
});
if(typeof IntersectionObserver==='function'){
 var io=new IntersectionObserver(function(entries){
  for(var i=0;i<entries.length;i++){
   if(entries[i].isIntersecting){
    var s=entries[i].target.getAttribute('data-morph-slot');
    if(s)window.parent.postMessage({type:'jit-chunk-visible',slot:s},'*');
   }
  }
 },{rootMargin:'200px 0px'});
 var slots=document.querySelectorAll('[data-morph-slot]');
 for(var j=0;j<slots.length;j++)io.observe(slots[j]);
}
document.addEventListener('click',function(e){
 var el=e.target&&e.target.closest&&e.target.closest('[data-morph-slot]');
 if(el){var s=el.getAttribute('data-morph-slot');if(s)window.parent.postMessage({type:'jit-chunk-interact',slot:s},'*');}
});
window.parent.postMessage({type:'jit-ready'},'*');
emitPainted();
})();`;
}
export function mountSandboxed(iframe, bodyHtml, { css = '', title = 'JIT-genUI', onReady, onPainted, onChunkVisible, onChunkInteract, onSecurityReport } = {}) {
 cleanups.get(iframe)?.();
 iframe.setAttribute('sandbox', 'allow-scripts');
 const nonce = generateNonce();
 const safeBody = sanitizeHtml(bodyHtml);
 const safeCss = sanitizeCss(css);
 onSecurityReport?.(safeBody.stripped);
 iframe.srcdoc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${buildCspMeta(nonce)}<title>${esc(title)}</title><style id="jit-freeform-style">${safeCss}</style></head><body><div id="jit-freeform-root">${safeBody.html}</div><script nonce="${nonce}">${buildBridge(nonce)}</script></body></html>`;
 const onMsg = (e) => {
  if (e.source !== iframe.contentWindow || !e.data || typeof e.data !== 'object') return;
  if (e.data.type === 'jit-ready') onReady?.();
  else if (e.data.type === 'jit-painted' && e.data.nonce === nonce) onPainted?.(nonce);
  else if (e.data.type === 'jit-chunk-visible' && e.data.slot) onChunkVisible?.(e.data.slot);
  else if (e.data.type === 'jit-chunk-interact' && e.data.slot) onChunkInteract?.(e.data.slot);
 };
 let dead = false;
 const destroy = () => {
  if (dead) return;
  dead = true;
  globalThis.removeEventListener?.('message', onMsg);
  if (cleanups.get(iframe) === destroy) cleanups.delete(iframe);
 };
 globalThis.addEventListener?.('message', onMsg);
 cleanups.set(iframe, destroy);
 return {
  nonce,
  stripped: safeBody.stripped,
  updateFreeform(html, { css: nextCss } = {}) {
   if (dead) return;
   const sh = sanitizeHtml(html);
   if (sh.stripped.length) onSecurityReport?.(sh.stripped);
   iframe.contentWindow?.postMessage({ type: 'jit-freeform-update', html: sh.html, css: nextCss !== undefined ? sanitizeCss(nextCss) : undefined }, '*');
  },
  updateSlot(slot, html, status = 'ready') {
   if (dead) return;
   const sh = sanitizeHtml(html);
   if (sh.stripped.length) onSecurityReport?.(sh.stripped);
   iframe.contentWindow?.postMessage({ type: 'jit-slot-update', slot, html: sh.html, status }, '*');
  },
  destroy,
 };
}
