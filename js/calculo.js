// Motor de cálculo da transição (2026 a 2033) para uma ou mais notas.
// Regras usadas (LC 214/2025 e EC 132/2023):
//  - IBS e CBS são cobrados "por fora" e não entram na própria base (art. 12, § 2º, I).
//  - Até serem extintos, ICMS, ISS, PIS e Cofins não entram na base do IBS/CBS (art. 12, § 2º, V).
//  - 2026: teste de 0,9% (CBS) + 0,1% (IBS), compensável com PIS/Cofins: sem custo adicional.
//  - 2027 e 2028: PIS/Cofins extintos; CBS = referência - 0,1 p.p.; IBS = 0,1%.
//  - 2029 a 2032: ICMS e ISS caem para 90%, 80%, 70% e 60%; o IBS sobe na mesma proporção.
//  - 2033: ICMS e ISS extintos; IBS e CBS cheios.
import { modoCalculo } from './classificacao.js';
import { partilha } from './simples.js';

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
// Divisão do IBS entre Estado e Município, como a calculadora da Receita faz (cada parte é
// arredondada em separado). 2026: 0,1% estadual. 2027 e 2028: 0,05% + 0,05%.
// De 2029 em diante a divisão ainda não foi fixada: o IBS é arredondado inteiro.
function partesIbs(ano, pIbs) {
  if (ano <= 2026) return [pIbs, 0];
  if (ano <= 2028) return [pIbs / 2, pIbs / 2];
  return [pIbs, 0];
}

// Item de emitente que fica no Simples Nacional: tudo está dentro do DAS, pela tabela do ano.
// O preço não muda, e o crédito de quem compra é o IBS e a CBS efetivamente pagos no DAS.
function calcularItemSimples(item, p, ano) {
  const s = partilha(p.simples, item.simples.anexo, item.simples.rbt12, ano);
  const V = item.valor;
  const icmsIss = r2(V * s.dentro / 100), pisCofins = r2(V * s.pisCofins / 100);
  const cbs = r2(V * s.cbs / 100), ibs = r2(V * s.ibs / 100);
  const tributo = icmsIss + pisCofins + cbs + ibs;
  return {
    ano, preco: V, base: V, icmsIss, pisCofins, cbs, ibs, pCbs: s.cbs, pIbs: s.ibs, teste: false,
    antigos: icmsIss + pisCofins, novos: cbs + ibs, tributo, total: V, credito: cbs + ibs,
    sobra: V - tributo, foraDoCalculo: false, noSimples: true, efetiva: s.efetiva,
  };
}

// Calcula um item em um ano. "modo":
//  'mesmaNota' -> mantém o preço da nota de hoje (o valor que a empresa cobra antes de IBS/CBS).
//  'mesmaSobra' -> recalcula o preço para a empresa ficar com o mesmo valor líquido de hoje (gross-up).
// Os valores de CBS e IBS são arredondados por item, em centavos, como na calculadora da Receita.
export function calcularItem(item, classe, p, ano, modo = 'mesmaNota', cenario) {
  if (item.simples && p.simples) return calcularItemSimples(item, p, ano);
  const a = aliquotasDoAno(p, ano, cenario);
  const V = item.valor;
  const dentro0 = item.icms + item.iss;            // ICMS/ISS por dentro, hoje
  const pc0 = item.pis + item.cofins;              // PIS/Cofins por dentro, hoje
  const liquido0 = V - dentro0 - pc0;              // o que sobra para a empresa hoje
  let preco, icmsIss, pisCofins;
  if (modo === 'mesmaSobra' && V > 0) {
    const aliqDentro = (dentro0 / V) * a.fator + (a.pisCofins ? pc0 / V : 0);
    preco = r2(liquido0 / (1 - aliqDentro));
    icmsIss = r2(preco * (dentro0 / V) * a.fator);
    pisCofins = a.pisCofins ? r2(preco - icmsIss - liquido0) : 0;
    if (!a.pisCofins) icmsIss = r2(preco - liquido0);
  } else {
    preco = V;
    icmsIss = r2(dentro0 * a.fator);
    pisCofins = a.pisCofins ? pc0 : 0;
  }
  const base = Math.max(0, r2(preco - icmsIss - pisCofins));
  const m = modoCalculo(classe);
  const redCbs = m === 'zero' ? 100 : classe?.rc ?? 0;
  const redIbs = m === 'zero' ? 100 : classe?.ri ?? 0;
  const pCbs = a.cbs * (1 - redCbs / 100);
  const pIbs = a.ibs * (1 - redIbs / 100);
  const cbs = r2(base * pCbs / 100);
  const [pUf, pMun] = partesIbs(ano, pIbs);
  const ibsUf = r2(base * pUf / 100), ibsMun = r2(base * pMun / 100);
  const ibs = r2(ibsUf + ibsMun);
  // Em 2026 o IBS/CBS de teste é destacado mas compensado: não soma ao que se paga.
  const novos = a.teste ? 0 : r2(cbs + ibs);
  const credito = classe?.cr && m !== 'zero' ? novos : 0;
  return {
    ano, preco, base, icmsIss, pisCofins, cbs, ibs, ibsUf, ibsMun, pCbs, pIbs,
    teste: a.teste,
    antigos: r2(icmsIss + pisCofins),
    novos,
    tributo: r2(icmsIss + pisCofins + novos),
    total: r2(preco + novos),           // quanto o comprador desembolsa (sem IPI/ST)
    credito,                            // IBS/CBS que um comprador contribuinte recupera
    sobra: r2(preco - icmsIss - pisCofins), // o que fica com a empresa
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

// IBS/CBS que a empresa recolhe: débito das notas de venda menos crédito das notas de compra,
// item a item. Sem percentuais presumidos: o crédito vem das próprias notas de compra.
export function apurar(tVendas, tCompras) {
  return tVendas.anos.map((v, i) => {
    const c = tCompras.anos[i];
    const debito = v.aliq.teste ? 0 : v.novos, credito = c.aliq.teste ? 0 : c.credito;
    return { ano: v.ano, debito, compras: c.preco, credito, aRecolher: r2(Math.max(0, debito - credito)), saldoCredor: r2(Math.max(0, credito - debito)) };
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
