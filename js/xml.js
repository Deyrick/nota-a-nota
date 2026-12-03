// Leitor mínimo de XML (sem dependências), suficiente para documentos fiscais:
// elementos, atributos, texto, CDATA e entidades. Ignora namespaces e prefixos.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decod = s => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] ?? m;
});

export function lerXml(texto) {
  const raiz = { nome: '#doc', attrs: {}, filhos: [], texto: '' };
  const pilha = [raiz];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s>\/]+)((?:\s+[^\s=>\/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(texto))) {
    const topo = pilha[pilha.length - 1];
    if (m[1] !== undefined) topo.texto += m[1];
    else if (m[2]) { if (pilha.length > 1) pilha.pop(); }
    else if (m[3]) {
      const no = { nome: m[3].replace(/^.*:/, ''), attrs: {}, filhos: [], texto: '' };
      const ra = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ra.exec(m[4] || ''))) no.attrs[a[1].replace(/^.*:/, '')] = decod(a[2] ?? a[3]);
      topo.filhos.push(no);
      if (!m[5]) pilha.push(no);
    } else if (m[6]) topo.texto += decod(m[6]);
  }
  if (!raiz.filhos.length) throw new Error('O arquivo não parece ser um XML.');
  return raiz;
}

// Primeiro descendente (em qualquer profundidade) com o nome dado.
export function achar(no, nome) {
  if (!no) return null;
  for (const f of no.filhos) {
    if (f.nome === nome) return f;
    const d = achar(f, nome);
    if (d) return d;
  }
  return null;
}
// Todos os descendentes com o nome dado.
export function acharTodos(no, nome, acc = []) {
  if (!no) return acc;
  for (const f of no.filhos) {
    if (f.nome === nome) acc.push(f);
    acharTodos(f, nome, acc);
  }
  return acc;
}
// Filho direto.
export const filho = (no, nome) => (no ? no.filhos.find(f => f.nome === nome) || null : null);
// Caminho de filhos diretos: via(no, 'emit', 'enderEmit', 'UF')
export const via = (no, ...nomes) => nomes.reduce((n, nome) => filho(n, nome), no);
export const txt = (no, ...nomes) => (via(no, ...nomes)?.texto ?? '').trim();
export const num = (no, ...nomes) => {
  const v = parseFloat(txt(no, ...nomes));
  return Number.isFinite(v) ? v : 0;
};
