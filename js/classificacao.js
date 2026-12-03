// Sugestão de tratamento por item, a partir da base de NCM (anexos da LC 214)
// e da tabela oficial de classificação tributária (cClassTrib).

export const REGRA_GERAL = '000001';

export function prepararBase(tabela, regrasNcm) {
  const classes = new Map(tabela.classes.map(c => [c.c, c]));
  return { classes, tabela, regras: regrasNcm.regras, seletivo: regrasNcm.impostoSeletivo, servicos: regrasNcm.servicos, meta: regrasNcm };
}

const casa = (ncm, r) => r.ncm.some(p => ncm.startsWith(p)) && !(r.exceto || []).some(p => ncm.startsWith(p));
const especificidade = (ncm, r) => Math.max(...r.ncm.filter(p => ncm.startsWith(p)).map(p => p.length));

// Devolve as sugestões para um item, da maior para a menor redução.
export function sugerir(base, item) {
  const out = [];
  if (item.tipo === 'servico' || !item.ncm) {
    const cod = item.cTribNac || '';
    for (const s of base.servicos) {
      if (cod && s.cTribNac.some(p => cod.startsWith(p))) {
        out.push({ classe: s.classe, origem: `serviço: ${s.servico}`, produto: s.servico, condicao: s.condicao, condicional: true });
      }
    }
    return out;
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
    });
  }
  // Mais específico primeiro (prefixo de NCM mais longo); empate: maior redução.
  out.sort((a, b) => b.precisao - a.precisao || b.reducao - a.reducao);
  const vistos = new Set();
  return out.filter(s => !vistos.has(s.classe) && vistos.add(s.classe));
}

export function seletivo(base, item) {
  if (!item.ncm) return null;
  const ncm = item.ncm.padEnd(8, '0');
  return base.seletivo.find(r => casa(ncm, r)) || null;
}

// Classificação inicial de cada item.
// 1) Se a nota já traz cClassTrib (grupo IBSCBS), ele é respeitado.
// 2) Caso contrário, fica na regra geral; as sugestões aparecem para o usuário confirmar.
export function classificarNota(base, nota) {
  for (const it of nota.itens) {
    it.sugestoes = sugerir(base, it);
    it.seletivo = seletivo(base, it);
    const daNota = it.ibscbs?.cClassTrib;
    if (daNota && base.classes.has(daNota)) {
      it.classe = daNota;
      it.origemClasse = 'nota';
    } else {
      it.classe = REGRA_GERAL;
      it.origemClasse = 'regra geral';
    }
    it.confirmado = it.sugestoes.length === 0 || it.origemClasse === 'nota';
  }
  return nota;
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
