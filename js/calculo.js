// Motor de cálculo da transição (2026 a 2033) para uma ou mais notas.
// Regras usadas (LC 214/2025 e EC 132/2023):
//  - IBS e CBS são cobrados "por fora" e não entram na própria base (art. 12, § 2º, I).
//  - Até serem extintos, ICMS, ISS, PIS e Cofins não entram na base do IBS/CBS (art. 12, § 2º, V).
//  - 2026: teste de 0,9% (CBS) + 0,1% (IBS), compensável com PIS/Cofins: sem custo adicional.
//  - 2027 e 2028: PIS/Cofins extintos; CBS = referência - 0,1 p.p.; IBS = 0,1%.
//  - 2029 a 2032: ICMS e ISS caem para 90%, 80%, 70% e 60%; o IBS sobe na mesma proporção.
//  - 2033: ICMS e ISS extintos; IBS e CBS cheios.
import { modoCalculo } from './classificacao.js';

const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;

export function aliquotasDoAno(p, ano, cenario = {}) {
  const cbsRef = cenario.cbsRef ?? p.cbsReferencia.valor;
  const ibsCheio = cenario.ibsCheio ?? p.ibsCheio.valor;
  if (ano <= 2026) return { cbs: p.teste2026.cbs, ibs: p.teste2026.ibs, teste: true, fator: 1, pisCofins: true };
  const fator = p.fatorIcmsIss[ano] ?? 0;
  if (ano <= 2028) return { cbs: r2(cbsRef - p.reducaoCbs2027_2028), ibs: p.ibsTeste2027_2028, teste: false, fator, pisCofins: false };
  return { cbs: cbsRef, ibs: r2(ibsCheio * (p.fracaoIbs[ano] ?? 1)), teste: false, fator, pisCofins: false };
}

// Calcula um item em um ano. "modo":
//  'mesmaNota' -> mantém o preço da nota de hoje (o valor que a empresa cobra antes de IBS/CBS).
//  'mesmaSobra' -> recalcula o preço para a empresa ficar com o mesmo valor líquido de hoje (gross-up).
export function calcularItem(item, classe, p, ano, modo = 'mesmaNota', cenario) {
  const a = aliquotasDoAno(p, ano, cenario);
  const V = item.valor;
  const dentro0 = item.icms + item.iss;            // ICMS/ISS por dentro, hoje
  const pc0 = item.pis + item.cofins;              // PIS/Cofins por dentro, hoje
  const liquido0 = V - dentro0 - pc0;              // o que sobra para a empresa hoje
  let preco, icmsIss, pisCofins;
  if (modo === 'mesmaSobra' && V > 0) {
    const aliqDentro = (dentro0 / V) * a.fator + (a.pisCofins ? pc0 / V : 0);
    preco = liquido0 / (1 - aliqDentro);
    icmsIss = preco * (dentro0 / V) * a.fator;
    pisCofins = a.pisCofins ? preco * (pc0 / V) : 0;
  } else {
    preco = V;
    icmsIss = dentro0 * a.fator;
    pisCofins = a.pisCofins ? pc0 : 0;
  }
  const base = Math.max(0, preco - icmsIss - pisCofins);
  const m = modoCalculo(classe);
  const redCbs = m === 'zero' ? 100 : classe?.rc ?? 0;
  const redIbs = m === 'zero' ? 100 : classe?.ri ?? 0;
  const pCbs = a.cbs * (1 - redCbs / 100);
  const pIbs = a.ibs * (1 - redIbs / 100);
  const cbs = base * pCbs / 100;
  const ibs = base * pIbs / 100;
  // Em 2026 o IBS/CBS de teste é destacado mas compensado: não soma ao que se paga.
  const novos = a.teste ? 0 : cbs + ibs;
  const credito = classe?.cr && m !== 'zero' ? novos : 0;
  return {
    ano, preco, base, icmsIss, pisCofins, cbs, ibs, pCbs, pIbs,
    teste: a.teste,
    antigos: icmsIss + pisCofins,
    novos,
    tributo: icmsIss + pisCofins + novos,
    total: preco + novos,               // quanto o comprador desembolsa (sem IPI/ST)
    credito,                            // IBS/CBS que um comprador contribuinte recupera
    sobra: preco - icmsIss - pisCofins, // o que fica com a empresa
    foraDoCalculo: m === 'fora',
  };
}

const CAMPOS = ['preco', 'base', 'icmsIss', 'pisCofins', 'cbs', 'ibs', 'antigos', 'novos', 'tributo', 'total', 'credito', 'sobra'];

// Soma todos os itens de todas as notas, ano a ano.
export function calcularTudo(notas, base, p, modo = 'mesmaNota', cenario) {
  const itens = notas.flatMap(n => n.itens.map(it => ({ nota: n, item: it, classe: base.classes.get(it.classe) })));
  const hoje = { valor: 0, icmsIss: 0, pisCofins: 0, tributo: 0, sobra: 0, ipi: 0, st: 0 };
  for (const { item } of itens) {
    hoje.valor += item.valor;
    hoje.icmsIss += item.icms + item.iss;
    hoje.pisCofins += item.pis + item.cofins;
    hoje.ipi += item.ipi;
    hoje.st += item.st;
  }
  hoje.tributo = hoje.icmsIss + hoje.pisCofins;
  hoje.sobra = hoje.valor - hoje.tributo;
  const anos = p.anos.map(ano => {
    const s = Object.fromEntries(CAMPOS.map(c => [c, 0]));
    for (const { item, classe } of itens) {
      const r = calcularItem(item, classe, p, ano, modo, cenario);
      for (const c of CAMPOS) s[c] += r[c];
    }
    for (const c of CAMPOS) s[c] = r2(s[c]);
    const a = aliquotasDoAno(p, ano, cenario);
    return { ano, ...s, aliq: a, pct: s.preco ? s.tributo / s.preco : 0 };
  });
  for (const k of Object.keys(hoje)) hoje[k] = r2(hoje[k]);
  hoje.pct = hoje.valor ? hoje.tributo / hoje.valor : 0;
  return { hoje, anos, foraDoCalculo: itens.filter(x => modoCalculo(x.classe) === 'fora').length };
}

// Detalhe por item para um ano (tabela "Por item").
export function detalharItens(notas, base, p, ano, modo, cenario) {
  return notas.flatMap(n => n.itens.map(item => {
    const classe = base.classes.get(item.classe);
    return { nota: n, item, classe, hoje: item.icms + item.iss + item.pis + item.cofins, r: calcularItem(item, classe, p, ano, modo, cenario) };
  }));
}

// Estimativa do IBS/CBS que a empresa recolhe: débito das vendas menos crédito das compras.
// pctCompras: de cada R$ 100 faturados (sem IBS/CBS), quanto vai para compras que dão crédito.
// Simplificação declarada: as compras são tratadas como tributadas pela alíquota padrão do ano.
export function estimarRecolhimento(t, pctCompras) {
  return t.anos.map(a => {
    const compras = a.base * (pctCompras / 100);
    const credito = a.aliq.teste ? 0 : compras * (a.aliq.cbs + a.aliq.ibs) / 100;
    return { ano: a.ano, debito: a.novos, compras: r2(compras), creditoCompras: r2(credito), aRecolher: r2(Math.max(0, a.novos - credito)), saldoCredor: r2(Math.max(0, credito - a.novos)) };
  });
}

// Agrupa os itens por uma chave (produto, cliente, tratamento...) comparando hoje com um ano.
export function consolidar(notas, base, p, ano, modo, cenario, chaveDe) {
  const grupos = new Map();
  for (const x of detalharItens(notas, base, p, ano, modo, cenario)) {
    const { chave, rotulo, detalhe } = chaveDe(x);
    const g = grupos.get(chave) || { rotulo, detalhe, itens: 0, notas: new Set(), valor: 0, hoje: 0, futuro: 0, novos: 0 };
    g.itens++; g.notas.add(x.nota.id); g.valor += x.item.valor; g.hoje += x.hoje; g.futuro += x.r.tributo; g.novos += x.r.novos;
    grupos.set(chave, g);
  }
  return [...grupos.values()].map(g => ({ ...g, notas: g.notas.size, valor: r2(g.valor), hoje: r2(g.hoje), futuro: r2(g.futuro), dif: r2(g.futuro - g.hoje) })).sort((a, b) => b.valor - a.valor);
}
