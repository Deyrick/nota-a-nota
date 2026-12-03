// Leitura de documentos fiscais: NF-e (55), NFC-e (65) e NFS-e de padrão nacional.
// Devolve sempre o mesmo formato de "nota", que o resto do app usa.
import { lerXml, achar, acharTodos, filho, via, txt, num } from './xml.js';

const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const soNum = s => (s || '').replace(/\D/g, '');

const numDesc = (no, nome) => { const v = parseFloat(achar(no, nome)?.texto); return Number.isFinite(v) ? v : 0; };

const REGIMES = { 1: 'Simples Nacional', 2: 'Simples Nacional (excesso de sublimite)', 3: 'Regime normal', 4: 'MEI' };

function somaIcms(grupoIcms) {
  // O grupo ICMS tem um único filho (ICMS00, ICMS20, ICMSSN102...). Lemos o que existir.
  const g = grupoIcms?.filhos[0];
  if (!g) return { icms: 0, st: 0, cst: '', aliq: 0, deson: 0 };
  const icms = num(g, 'vICMS') + num(g, 'vFCP') + num(g, 'vICMSMonoRet') + num(g, 'vICMSMono');
  const st = num(g, 'vICMSST') + num(g, 'vFCPST');
  return {
    icms, st,
    cst: txt(g, 'CST') || txt(g, 'CSOSN'),
    aliq: num(g, 'pICMS'),
    deson: num(g, 'vICMSDeson'),
    credSN: num(g, 'vCredICMSSN'),
  };
}

function lerIbsCbs(imposto) {
  const g = filho(imposto, 'IBSCBS');
  if (!g) return null;
  const gi = filho(g, 'gIBSCBS');
  return {
    cst: txt(g, 'CST'),
    cClassTrib: txt(g, 'cClassTrib'),
    base: num(gi, 'vBC'),
    cbs: num(gi, 'gCBS', 'vCBS'),
    pCbs: num(gi, 'gCBS', 'pCBS'),
    ibs: num(gi, 'vIBS') || num(gi, 'gIBSUF', 'vIBSUF') + num(gi, 'gIBSMun', 'vIBSMun'),
    pIbs: num(gi, 'gIBSUF', 'pIBSUF') + num(gi, 'gIBSMun', 'pIBSMun'),
  };
}

function lerNFe(doc) {
  const inf = achar(doc, 'infNFe');
  const ide = filho(inf, 'ide'), emit = filho(inf, 'emit'), dest = filho(inf, 'dest');
  const tot = via(inf, 'total', 'ICMSTot');
  const mod = txt(ide, 'mod');
  const chave = soNum(inf.attrs.Id) || txt(achar(doc, 'protNFe'), 'infProt', 'chNFe');
  const emissao = (txt(ide, 'dhEmi') || txt(ide, 'dEmi')).slice(0, 10);

  const itens = acharTodos(inf, 'det').map((det, i) => {
    const prod = filho(det, 'prod'), imp = filho(det, 'imposto');
    const ic = somaIcms(filho(imp, 'ICMS'));
    const iss = filho(imp, 'ISSQN');
    const difal = num(imp, 'ICMSUFDest', 'vICMSUFDest') + num(imp, 'ICMSUFDest', 'vFCPUFDest') + num(imp, 'ICMSUFDest', 'vICMSUFRemet');
    const pis = numDesc(filho(imp, 'PIS'), 'vPIS');
    const cofins = numDesc(filho(imp, 'COFINS'), 'vCOFINS');
    const ipi = num(achar(filho(imp, 'IPI'), 'IPITrib'), 'vIPI');
    const valor = r2(num(prod, 'vProd') + num(prod, 'vFrete') + num(prod, 'vSeg') + num(prod, 'vOutro') - num(prod, 'vDesc'));
    return {
      n: parseInt(det.attrs.nItem, 10) || i + 1,
      tipo: iss ? 'servico' : 'bem',
      descricao: txt(prod, 'xProd'),
      codigo: txt(prod, 'cProd'),
      ncm: soNum(txt(prod, 'NCM')),
      cfop: txt(prod, 'CFOP'),
      quantidade: num(prod, 'qCom'),
      unidade: txt(prod, 'uCom'),
      valor,
      icms: r2(ic.icms + difal),
      iss: r2(num(iss, 'vISSQN')),
      pis: r2(pis),
      cofins: r2(cofins),
      ipi: r2(ipi),
      st: r2(ic.st),
      cstIcms: ic.cst,
      aliqIcms: ic.aliq,
      cListServ: txt(iss, 'cListServ'),
      ibscbs: lerIbsCbs(imp),
      emissao,
    };
  });

  const avisos = [];
  const crt = parseInt(txt(emit, 'CRT'), 10) || 0;
  if (crt === 1 || crt === 4) avisos.push('Emitente no ' + REGIMES[crt] + ': os tributos atuais são pagos no DAS e não aparecem destacados na nota. A simulação mostra como ficaria no regime regular de IBS e CBS.');
  if (itens.some(it => it.st > 0 || ['60', '500', '10', '30', '70', '201', '202', '203'].includes(it.cstIcms)))
    avisos.push('Há itens com substituição tributária do ICMS. O imposto retido ou já recolhido em etapa anterior não entra como "tributo embutido" desta nota.');
  if (txt(ide, 'finNFe') && txt(ide, 'finNFe') !== '1') avisos.push('Nota de finalidade diferente da normal (complementar, ajuste ou devolução).');
  if (txt(ide, 'tpNF') === '0') avisos.push('Nota de entrada: os valores são lidos como se fossem de uma venda.');

  return {
    id: chave || `${txt(ide, 'serie')}-${txt(ide, 'nNF')}-${emissao}`,
    modelo: mod === '65' ? 'NFC-e' : 'NF-e',
    numero: txt(ide, 'nNF'), serie: txt(ide, 'serie'), chave, emissao,
    natureza: txt(ide, 'natOp'),
    emitente: { nome: txt(emit, 'xNome'), doc: txt(emit, 'CNPJ') || txt(emit, 'CPF'), cidade: txt(emit, 'enderEmit', 'xMun'), uf: txt(emit, 'enderEmit', 'UF'), regime: REGIMES[crt] || '', crt },
    destinatario: { nome: txt(dest, 'xNome'), doc: txt(dest, 'CNPJ') || txt(dest, 'CPF'), cidade: txt(dest, 'enderDest', 'xMun'), uf: txt(dest, 'enderDest', 'UF'), consumidorFinal: txt(ide, 'indFinal') === '1', contribuinte: txt(dest, 'indIEDest') === '1' },
    valorNota: num(tot, 'vNF'),
    itens, avisos,
  };
}

function lerNFSe(doc) {
  const inf = achar(doc, 'infNFSe') || achar(doc, 'infDPS');
  const dps = achar(doc, 'infDPS');
  if (!dps) throw new Error('NFS-e fora do padrão nacional. Use "Preencher à mão" para esta nota.');
  const emit = filho(inf, 'emit') || filho(dps, 'prest');
  const prest = filho(dps, 'prest'), toma = filho(dps, 'toma');
  const serv = filho(dps, 'serv'), cServ = filho(serv, 'cServ');
  const valores = filho(dps, 'valores'), valNf = filho(inf, 'valores');
  const vServ = num(valores, 'vServPrest', 'vServ');
  const desc = num(valores, 'vDescCondIncond', 'vDescIncond');
  const valor = r2(vServ - desc);
  const tribMun = via(valores, 'trib', 'tribMun');
  let iss = num(valNf, 'vISSQN');
  if (!iss) iss = r2((num(valNf, 'vBC') || valor) * (num(valNf, 'pAliqAplic') || num(tribMun, 'pAliq')) / 100);
  if (txt(tribMun, 'tribISSQN') && txt(tribMun, 'tribISSQN') !== '1') iss = 0;
  const pc = achar(valores, 'piscofins');
  const emissao = txt(dps, 'dhEmi').slice(0, 10) || txt(dps, 'dCompet');
  const regSN = txt(prest, 'regTrib', 'opSimpNac');
  const avisos = [];
  if (regSN === '2' || regSN === '3') avisos.push('Prestador no Simples Nacional ou MEI: os tributos atuais são pagos no DAS. A simulação mostra como ficaria no regime regular de IBS e CBS.');
  const numero = txt(inf, 'nNFSe') || txt(dps, 'nDPS');
  return {
    id: soNum(inf.attrs.Id) || `nfse-${numero}-${emissao}`,
    modelo: 'NFS-e', numero, serie: txt(dps, 'serie'), chave: soNum(inf.attrs.Id), emissao,
    natureza: 'Prestação de serviço',
    emitente: { nome: txt(emit, 'xNome'), doc: txt(emit, 'CNPJ') || txt(emit, 'CPF'), cidade: txt(inf, 'xLocEmi'), uf: txt(emit, 'enderNac', 'UF'), regime: regSN === '2' ? 'MEI' : regSN === '3' ? 'Simples Nacional' : '', crt: regSN === '3' ? 1 : regSN === '2' ? 4 : 3 },
    destinatario: { nome: txt(toma, 'xNome'), doc: txt(toma, 'CNPJ') || txt(toma, 'CPF'), cidade: '', uf: '', consumidorFinal: false, contribuinte: !!txt(toma, 'CNPJ') },
    valorNota: num(valNf, 'vLiq') || valor,
    itens: [{
      n: 1, tipo: 'servico',
      descricao: txt(serv, 'cServ', 'xDescServ') || 'Serviço',
      codigo: txt(cServ, 'cTribNac'), ncm: '', nbs: soNum(txt(cServ, 'cNBS')), cTribNac: soNum(txt(cServ, 'cTribNac')),
      cfop: '', quantidade: 1, unidade: 'UN', valor,
      icms: 0, iss: r2(iss), pis: r2(num(pc, 'vPis')), cofins: r2(num(pc, 'vCofins')), ipi: 0, st: 0,
      cstIcms: '', aliqIcms: 0, cListServ: '', ibscbs: null,
    }],
    avisos,
  };
}

export function lerNota(textoXml) {
  const doc = lerXml(textoXml);
  if (achar(doc, 'infNFe')) return lerNFe(doc);
  if (achar(doc, 'infNFSe') || achar(doc, 'infDPS')) return lerNFSe(doc);
  if (achar(doc, 'infCte')) throw new Error('Este arquivo é um CT-e (transporte). Por enquanto o app lê NF-e, NFC-e e NFS-e nacional.');
  if (achar(doc, 'infEvento') || achar(doc, 'procEventoNFe')) throw new Error('Este arquivo é um evento da nota (cancelamento, carta de correção...), não a nota.');
  throw new Error('Não reconheci este XML como NF-e, NFC-e ou NFS-e nacional.');
}

// Nota digitada à mão: valores e alíquotas atuais informados pelo usuário.
export function notaManual({ emitente, destinatario, itens }) {
  const lista = itens.map((it, i) => {
    const valor = r2(it.valor);
    const icms = r2(valor * (it.aliqIcms || 0) / 100);
    const iss = r2(valor * (it.aliqIss || 0) / 100);
    const pisCofins = r2((valor - icms) * (it.aliqPisCofins || 0) / 100);
    return {
      n: i + 1, tipo: it.tipo || 'bem', descricao: it.descricao || `Item ${i + 1}`, codigo: '',
      ncm: soNum(it.ncm), cTribNac: soNum(it.cTribNac), cfop: '', quantidade: 1, unidade: 'UN', valor,
      icms, iss, pis: r2(pisCofins * 0.1784), cofins: r2(pisCofins - r2(pisCofins * 0.1784)), ipi: 0, st: 0,
      cstIcms: '', aliqIcms: it.aliqIcms || 0, cListServ: '', ibscbs: null,
    };
  });
  return {
    id: 'manual-' + Date.now(), modelo: 'Digitada', numero: '', serie: '', chave: '', emissao: '',
    natureza: 'Nota digitada',
    emitente: { nome: emitente || 'Emitente', doc: '', cidade: '', uf: '', regime: '', crt: 3 },
    destinatario: { nome: destinatario || 'Destinatário', doc: '', cidade: '', uf: '', consumidorFinal: false, contribuinte: true },
    valorNota: r2(lista.reduce((s, i) => s + i.valor, 0)),
    itens: lista, avisos: [],
  };
}

// Simples Nacional: a nota não destaca os tributos, que são pagos no DAS.
// Com a alíquota efetiva do DAS e a parcela dela que é tributo sobre consumo
// (ICMS ou ISS, PIS e Cofins: perto de metade nos Anexos I e III), estimamos o embutido de hoje.
// Passar efetiva = 0 desfaz a estimativa.
export function aplicarSimples(nota, efetiva, parcelaConsumo = 50) {
  nota.simples = efetiva > 0 ? { efetiva, parcelaConsumo } : null;
  for (const it of nota.itens) {
    it._orig ||= { icms: it.icms, iss: it.iss, pis: it.pis, cofins: it.cofins };
    Object.assign(it, it._orig);
    if (!(efetiva > 0)) continue;
    const consumo = r2(it.valor * efetiva / 100 * parcelaConsumo / 100);
    const dentro = r2(consumo * 0.69);            // ICMS (ou ISS): cerca de 69% da parcela de consumo
    const pc = r2(consumo - dentro);
    if (it.tipo === 'servico') it.iss = dentro; else it.icms = dentro;
    it.pis = r2(pc * 0.18); it.cofins = r2(pc - it.pis);
  }
  return nota;
}
