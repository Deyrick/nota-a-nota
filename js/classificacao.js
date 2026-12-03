// Sugestão de tratamento por item, a partir da base de NCM (anexos da LC 214)
// e da tabela oficial de classificação tributária (cClassTrib).

export const REGRA_GERAL = '000001';

export function prepararBase(tabela, regrasNcm, nbs = null) {
  const classes = new Map(tabela.classes.map(c => [c.c, c]));
  // Classes cujo NCM é listado na lei: servem para conferir o cClassTrib informado na nota.
  const classesComLista = new Set(regrasNcm.regras.map(r => r.classe));
  return { classes, tabela, regras: regrasNcm.regras, seletivo: regrasNcm.impostoSeletivo, servicos: regrasNcm.servicos, meta: regrasNcm, nbs: nbs?.nbs || {}, nbsMeta: nbs, classesComLista };
}

const casa = (ncm, r) => r.ncm.some(p => ncm.startsWith(p)) && !(r.exceto || []).some(p => ncm.startsWith(p));
const especificidade = (ncm, r) => Math.max(...r.ncm.filter(p => ncm.startsWith(p)).map(p => p.length));

// Devolve as sugestões para um item, da maior para a menor redução.
export function sugerir(base, item) {
  const out = [];
  if (item.tipo === 'servico' || !item.ncm) {
    const cod = item.cTribNac || '';
    // 1) Pela NBS: classificações que a tabela oficial aceita para este código de serviço.
    for (const classe of base.nbs[item.nbs] || []) {
      const c = base.classes.get(classe);
      if (c) out.push({ classe, origem: `NBS ${item.nbs} na tabela oficial`, produto: c.d, condicao: 'A tabela oficial aceita esta classificação para a NBS do serviço. Confira as condições do ' + c.art + '.', condicional: true, reducao: c.rc });
    }
    // 2) Pelo código de tributação nacional (LC 116), para atividades conhecidas.
    for (const s of base.servicos) {
      if (cod && s.cTribNac.some(p => cod.startsWith(p)) && !out.some(o => o.classe === s.classe)) {
        out.push({ classe: s.classe, origem: `serviço: ${s.servico}`, produto: s.servico, condicao: s.condicao, condicional: true, reducao: base.classes.get(s.classe)?.rc ?? 0 });
      }
    }
    return out.sort((a, b) => b.reducao - a.reducao);
  }
  const ncm = item.ncm.padEnd(8, '0');
  const achadas = base.regras.filter(r => casa(ncm, r));
  const temZeroAlimento = achadas.some(r => r.anexo === 'I' || r.anexo === 'XV');
  for (const r of achadas) {
    // O Anexo VII ressalva os produtos já relacionados nos Anexos I e XV.
    if (r.anexo === 'VII' && temZeroAlimento) continue;
    const c = base.classes.get(r.classe);
    if (!c) continue;
    out.push({
      classe: r.classe,
      origem: /^art/.test(r.anexo) ? `${r.anexo} da LC 214` : `Anexo ${r.anexo}${r.item ? ', item ' + r.item : ''} da LC 214`,
      produto: r.produto,
      condicao: r.condicao || '',
      condicional: !!r.condicao,
      reducao: c.rc,
      precisao: especificidade(ncm, r),
      agro: r.anexo === 'IX',
    });
  }
  // Mais específico primeiro (prefixo de NCM mais longo); empate: maior redução.
  out.sort((a, b) => b.precisao - a.precisao || b.reducao - a.reducao);
  const vistos = new Set();
  const unicas = out.filter(s => !vistos.has(s.classe) && vistos.add(s.classe));
  // Insumo agropecuário (Anexo IX) depende do uso do produto. Quando o item tem outro
  // tratamento possível, essa sugestão fica em segundo plano ("secundaria").
  const temOutra = unicas.some(s => !s.agro);
  for (const s of unicas) s.secundaria = s.agro && temOutra;
  return unicas.sort((a, b) => a.secundaria - b.secundaria);
}

export function seletivo(base, item) {
  if (!item.ncm) return null;
  const ncm = item.ncm.padEnd(8, '0');
  return base.seletivo.find(r => casa(ncm, r)) || null;
}

// Chave para lembrar a decisão tomada para um produto ou serviço.
export const chaveDecisao = it => (it.tipo === 'servico' || !it.ncm ? (it.nbs ? 's:' + it.nbs : it.cTribNac ? 't:' + it.cTribNac : '') : 'n:' + it.ncm);

// Classificação inicial de cada item.
// 1) Se a nota já traz cClassTrib (grupo IBSCBS), ele é respeitado.
// 2) Se há decisão lembrada para o mesmo NCM/serviço, ela é reaplicada.
// 3) Caso contrário, fica na regra geral; as sugestões aparecem para o usuário confirmar.
export function classificarNota(base, nota, decisoes = {}) {
  for (const it of nota.itens) {
    it.sugestoes = sugerir(base, it);
    it.seletivo = seletivo(base, it);
    const daNota = it.ibscbs?.cClassTrib;
    const lembrada = decisoes[chaveDecisao(it)];
    if (daNota && base.classes.has(daNota)) {
      it.classe = daNota;
      it.origemClasse = 'nota';
    } else if (lembrada && base.classes.has(lembrada)) {
      it.classe = lembrada;
      it.origemClasse = 'lembrada';
    } else {
      it.classe = REGRA_GERAL;
      it.origemClasse = 'regra geral';
    }
    it.confirmado = it.origemClasse !== 'regra geral' || !it.sugestoes.some(s => !s.secundaria);
  }
  return nota;
}

// Confere o IBS/CBS que já vem destacado na nota (grupo IBSCBS), contra o NCM e a conta.
// Devolve uma lista de achados: { nivel: 'ok' | 'atencao', texto }.
export function conferirDestaque(base, it, p) {
  const g = it.ibscbs;
  if (!g || !g.cClassTrib) return [];
  const out = [];
  const c = base.classes.get(g.cClassTrib);
  if (!c) return [{ nivel: 'atencao', texto: `O cClassTrib ${g.cClassTrib} informado não existe na tabela oficial vigente.` }];
  if (g.cst && g.cst !== c.cst) out.push({ nivel: 'atencao', texto: `CST ${g.cst} não corresponde ao cClassTrib ${c.c}, que pertence ao CST ${c.cst}.` });
  const diretas = (it.sugestoes || []).filter(s => !s.secundaria);
  if (it.tipo !== 'servico' && it.ncm) {
    if (base.classesComLista.has(c.c) && !(it.sugestoes || []).some(s => s.classe === c.c))
      out.push({ nivel: 'atencao', texto: `A nota usa "${c.d}", mas o NCM ${it.ncm} não está na lista desse tratamento nos anexos da LC 214.` });
    else if (c.c === REGRA_GERAL && diretas.length)
      out.push({ nivel: 'atencao', texto: `A nota está na regra geral, mas o NCM tem tratamento possível: ${diretas.map(s => s.origem).join('; ')}.` });
  }
  const ano = parseInt((it.emissao || '').slice(0, 4), 10) || 2026;
  if (ano <= 2026 && g.base > 0) {
    const baseEsperada = it.valor - it.icms - it.iss - it.pis - it.cofins;
    if (Math.abs(g.base - baseEsperada) > 0.05)
      out.push({ nivel: 'atencao', texto: `Base do IBS/CBS informada: ${g.base.toFixed(2)}. Esperada (valor menos ICMS, ISS, PIS e Cofins): ${baseEsperada.toFixed(2)}.` });
    if (modoCalculo(c) !== 'fora') {
      const zero = modoCalculo(c) === 'zero';
      const cbs = g.base * p.teste2026.cbs / 100 * (zero ? 0 : 1 - c.rc / 100);
      const ibs = g.base * p.teste2026.ibs / 100 * (zero ? 0 : 1 - c.ri / 100);
      if (Math.abs(g.cbs - cbs) > 0.02) out.push({ nivel: 'atencao', texto: `CBS destacada: ${g.cbs.toFixed(2)}. Pela base e pela redução da classificação, seriam ${cbs.toFixed(2)}.` });
      if (Math.abs(g.ibs - ibs) > 0.02) out.push({ nivel: 'atencao', texto: `IBS destacado: ${g.ibs.toFixed(2)}. Pela base e pela redução da classificação, seriam ${ibs.toFixed(2)}.` });
    }
  }
  if (!out.length) out.push({ nivel: 'ok', texto: 'O destaque de IBS e CBS da nota bate com o NCM e com a conta.' });
  return out;
}

// Como a classe entra na conta.
// 'calculado': alíquota padrão com a redução da tabela.
// 'zero': sem IBS/CBS nesta nota (isenção, imunidade, não incidência, suspensão, diferimento).
// 'fora': regime com alíquota própria (fixa, uniforme, monofásica...) que este app não calcula.
export function modoCalculo(c) {
  if (!c) return 'calculado';
  if (['400', '410', '510', '550'].includes(c.cst)) return 'zero';
  if (c.tipo === 'Padrão') return 'calculado';
  if (c.cst === '000' || c.cst === '200') return 'calculado';
  return 'fora';
}
