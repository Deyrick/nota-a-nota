// Simples Nacional pelas tabelas da lei: Anexos I a V da LC 123/2006, na redação dos
// Anexos XVIII a XXII da LC 214/2025, que trazem a partilha de cada ano de 2027 a 2033.
// Nada aqui é estimado: com o anexo e a receita bruta dos 12 meses anteriores (RBT12),
// a alíquota efetiva e a parte de cada tributo saem direto da tabela.

const periodoDe = ano => (ano <= 2026 ? '2026' : ano <= 2028 ? '2027' : ano >= 2033 ? '2033' : String(ano));

export function faixaDe(tab, rbt12) {
  const i = tab.faixas.findIndex(lim => rbt12 <= lim);
  if (i < 0) throw new Error('Receita acima do limite do Simples Nacional (R$ 4.800.000,00).');
  return i;
}

// Alíquota efetiva do DAS, em % da receita: (RBT12 x Aliq - PD) / RBT12 (art. 18, § 1º-A, da LC 123).
export function aliquotaEfetiva(tab, anexo, rbt12, ano = 2026) {
  const a = tab.anexos[anexo], f = faixaDe(tab, rbt12);
  const nominal = f === 5 && (ano === 2027 || ano === 2028) ? a.aliq6_2027_2028 : a.aliq[f];
  return rbt12 > 0 ? (rbt12 * nominal / 100 - a.pd[f]) / rbt12 * 100 : nominal;
}

// Parte de cada tributo sobre consumo, em % da receita, no ano dado.
// Devolve { efetiva, dentro (ICMS ou ISS), pisCofins, cbs, ibs, ipi, faixa, teto }.
export function partilha(tab, anexo, rbt12, ano) {
  const a = tab.anexos[anexo], f = faixaDe(tab, rbt12), per = periodoDe(ano);
  const ef = aliquotaEfetiva(tab, anexo, rbt12, ano);
  const l = a.periodos[per][f];
  const out = { efetiva: ef, faixa: f + 1, teto: false, dentro: ef * l.DENTRO / 100, pisCofins: ef * l.PC / 100, cbs: ef * l.CBS / 100, ibs: ef * l.IBS / 100, ipi: ef * l.IPI / 100 };
  // 5ª faixa dos Anexos III e IV: acima do limite, o ISS fica fixo e o excedente vai para os demais tributos.
  const t = a.teto5;
  if (t && f === 4 && ef > t.limite && per !== '2033') {
    const [issFixo, ibsFixo] = t.fixo[per];
    const resto = t.resto[per] || t.resto['2029'];
    const sobra = ef - 5;
    out.teto = true;
    out.dentro = issFixo;
    out.pisCofins = per === '2026' ? sobra * resto.PC / 100 : 0;
    out.cbs = per === '2026' ? 0 : sobra * resto.CBS / 100;
    out.ibs = ibsFixo ?? sobra * resto.IBS / 100;
  }
  return out;
}

// Marca a nota como de emitente do Simples e grava em cada item o tributo de hoje (2026) pela tabela.
// Passar anexo vazio desfaz e volta aos valores lidos da nota.
export function aplicarSimples(nota, tab, anexo, rbt12, regular = false) {
  const ok = anexo && tab.anexos[anexo] && rbt12 > 0 && rbt12 <= tab.faixas.at(-1);
  // regular: a empresa continua no Simples, mas apura IBS e CBS por fora do DAS (art. 41, § 3º, da LC 214/2025).
  nota.simples = ok ? { anexo, rbt12, regular: !!regular } : null;
  for (const it of nota.itens) {
    it._orig ||= { icms: it.icms, iss: it.iss, pis: it.pis, cofins: it.cofins };
    Object.assign(it, it._orig);
    it.simples = nota.simples;
    if (!ok) continue;
    const p = partilha(tab, anexo, rbt12, 2026);
    const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
    const dentro = r2(it.valor * p.dentro / 100);
    if (['III', 'IV', 'V'].includes(anexo)) { it.iss = dentro; it.icms = 0; } else { it.icms = dentro; it.iss = 0; }
    // A tabela dá PIS e Cofins somados; o total fica no campo cofins (os dois só são usados em soma).
    it.pis = 0; it.cofins = r2(it.valor * p.pisCofins / 100);
  }
  return nota;
}
