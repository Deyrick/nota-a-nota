// Testes do leitor de notas, das sugestões e do motor de cálculo.
// Rodar: node --test testes/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerNota, notaManual } from '../js/nota.js';
import { aplicarSimples, partilha, aliquotaEfetiva, faixaDe } from '../js/simples.js';
import { prepararBase, classificarNota, sugerir, seletivo, modoCalculo, conferirDestaque, chaveDecisao } from '../js/classificacao.js';
import { aliquotasDoAno, calcularItem, calcularTudo, apurar, consolidar, compararSimples } from '../js/calculo.js';

const ler = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const base = prepararBase(JSON.parse(ler('dados/cclasstrib.json')), JSON.parse(ler('dados/ncm-tratamentos.json')), JSON.parse(ler('dados/nbs-tratamentos.json')));
const P = JSON.parse(ler('dados/parametros.json'));
const SN = JSON.parse(ler('dados/simples.json'));
P.simples = SN;
const perto = (a, b, tol = 0.011) => assert.ok(Math.abs(a - b) <= tol, `${a} deveria ser ${b}`);

test('lê a NF-e de exemplo: partes, itens e tributos', () => {
  const n = lerNota(ler('exemplos/nfe-atacado-ficticia.xml'));
  assert.equal(n.modelo, 'NF-e');
  assert.equal(n.numero, '1234');
  assert.equal(n.emissao, '2026-11-18');
  assert.equal(n.chave.length, 44);
  assert.match(n.emitente.nome, /Vale do Ipê/);
  assert.equal(n.destinatario.uf, 'SP');
  assert.equal(n.itens.length, 4);
  assert.equal(n.valorNota, 4800);
  const [arroz, det] = n.itens;
  assert.equal(arroz.ncm, '10063021');
  assert.equal(arroz.valor, 2400);
  assert.equal(arroz.icms, 168);
  assert.equal(arroz.pis + arroz.cofins, 0);
  assert.equal(det.icms, 180);
  perto(det.pis, 13.53); perto(det.cofins, 62.32);
});

test('lê a NFS-e nacional de exemplo', () => {
  const n = lerNota(ler('exemplos/nfse-advocacia-ficticia.xml'));
  assert.equal(n.modelo, 'NFS-e');
  assert.match(n.emitente.nome, /Almeida & Prado/);
  const [s] = n.itens;
  assert.equal(s.tipo, 'servico');
  assert.equal(s.valor, 12000);
  assert.equal(s.iss, 600);
  assert.equal(s.pis, 78); assert.equal(s.cofins, 360);
  assert.equal(s.cTribNac, '171401');
});

test('recusa XML que não é nota', () => {
  assert.throws(() => lerNota('<a><b>1</b></a>'), /Não reconheci/);
  assert.throws(() => lerNota('isto não é xml'), /XML/);
  assert.throws(() => lerNota('<procEventoNFe><evento><infEvento/></evento></procEventoNFe>'), /evento/);
});

test('lê NF-e com namespace prefixado, ST, IPI, frete e desconto', () => {
  const xml = `<ns:NFe xmlns:ns="http://www.portalfiscal.inf.br/nfe"><ns:infNFe Id="NFe1"><ns:ide><ns:mod>55</ns:mod><ns:nNF>9</ns:nNF><ns:dhEmi>2026-01-05T08:00:00-03:00</ns:dhEmi></ns:ide>
  <ns:emit><ns:xNome>A &amp; B</ns:xNome><ns:CRT>1</ns:CRT></ns:emit>
  <ns:det nItem="1"><ns:prod><ns:xProd>Peça</ns:xProd><ns:NCM>87089990</ns:NCM><ns:vProd>1000.00</ns:vProd><ns:vFrete>50.00</ns:vFrete><ns:vDesc>30.00</ns:vDesc></ns:prod>
  <ns:imposto><ns:ICMS><ns:ICMS10><ns:CST>10</ns:CST><ns:vICMS>120.00</ns:vICMS><ns:vICMSST>80.00</ns:vICMSST><ns:vFCPST>5.00</ns:vFCPST></ns:ICMS10></ns:ICMS>
  <ns:IPI><ns:IPITrib><ns:vIPI>50.00</ns:vIPI></ns:IPITrib></ns:IPI></ns:imposto></ns:det></ns:infNFe></ns:NFe>`;
  const n = lerNota(xml);
  const [it] = n.itens;
  assert.equal(n.emitente.nome, 'A & B');
  assert.equal(it.valor, 1020);
  assert.equal(it.icms, 120);
  assert.equal(it.st, 85);
  assert.equal(it.ipi, 50);
  assert.equal(n.avisos.length, 2); // Simples + ST
});

test('respeita o cClassTrib que já vem na nota (grupo IBSCBS)', () => {
  const xml = `<NFe><infNFe Id="NFe2"><ide><mod>55</mod></ide><det nItem="1"><prod><xProd>Arroz</xProd><NCM>10063021</NCM><vProd>100.00</vProd></prod>
  <imposto><IBSCBS><CST>200</CST><cClassTrib>200003</cClassTrib><gIBSCBS><vBC>100.00</vBC><gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>0.00</vIBSUF></gIBSUF><gCBS><pCBS>0.90</pCBS><vCBS>0.00</vCBS></gCBS></gIBSCBS></IBSCBS></imposto></det></infNFe></NFe>`;
  const n = classificarNota(base, lerNota(xml));
  assert.equal(n.itens[0].classe, '200003');
  assert.equal(n.itens[0].origemClasse, 'nota');
  assert.equal(n.itens[0].confirmado, true);
});

test('sugestões por NCM seguem os anexos da LC 214', () => {
  const s = ncm => sugerir(base, { tipo: 'bem', ncm }).map(x => x.classe);
  assert.deepEqual(s('10063021'), ['200003']);            // arroz: cesta básica, sem cair no Anexo VII
  assert.deepEqual(s('07020000'), ['200014']);            // tomate: Anexo XV
  assert.deepEqual(s('34011190'), ['200035']);            // sabonete: Anexo VIII
  assert.deepEqual(s('34025000'), []);                    // detergente: regra geral
  assert.deepEqual(s('15079011'), ['200034']);            // óleo de soja refinado: 60%
  assert.deepEqual(s('03021100'), []);                    // truta (salmonídeo): fora da cesta
  assert.deepEqual(s('03028990'), ['200003']);            // outros peixes frescos
  assert.deepEqual(s('07095100'), ['200034']);            // cogumelo: fora do XV, cai no VII
  assert.ok(s('96190000').includes('200013') && s('96190000').includes('200035')); // absorvente x fralda
  assert.ok(s('30049099').includes('200032'));            // medicamento
  assert.equal(sugerir(base, { tipo: 'bem', ncm: '10063021' })[0].origem, 'Anexo I, item 1 da LC 214');
});

test('toda classe citada nas regras existe na tabela oficial', () => {
  for (const r of [...base.regras, ...base.servicos]) assert.ok(base.classes.has(r.classe), r.classe);
  assert.equal(base.classes.size, 170);
  assert.equal(base.classes.get('200003').art, 'Art. 125');
});

test('imposto seletivo e serviços', () => {
  assert.equal(seletivo(base, { ncm: '22021000' }).grupo, 'Bebidas açucaradas');
  assert.equal(seletivo(base, { ncm: '10063021' }), null);
  assert.equal(seletivo(base, { ncm: '88026000' }), null);
  assert.equal(sugerir(base, { tipo: 'servico', cTribNac: '171401' })[0].classe, '200052');
});

test('alíquotas ano a ano', () => {
  assert.deepEqual(aliquotasDoAno(P, 2026), { cbs: 0.9, ibs: 0.1, teste: true, fator: 1, pisCofins: true });
  const a27 = aliquotasDoAno(P, 2027);
  assert.equal(a27.cbs, 11.2); assert.equal(a27.ibs, 0.1); assert.equal(a27.pisCofins, false);
  assert.equal(aliquotasDoAno(P, 2029).cbs, 11.3);
  assert.equal(aliquotasDoAno(P, 2029).ibs, 1.52);
  assert.equal(aliquotasDoAno(P, 2032).fator, 0.6);
  const a33 = aliquotasDoAno(P, 2033);
  perto(a33.cbs + a33.ibs, 26.5, 1e-9); assert.equal(a33.fator, 0);
  assert.equal(aliquotasDoAno(P, 2033, { cbsRef: 9, ibsCheio: 18 }).ibs, 18);
});

test('conta de um item, feita à mão', () => {
  // Detergente: R$ 1.000, ICMS 180, PIS 13,53, Cofins 62,32. Regra geral.
  const it = { valor: 1000, icms: 180, iss: 0, pis: 13.53, cofins: 62.32, ipi: 0, st: 0 };
  const geral = base.classes.get('000001');
  const r26 = calcularItem(it, geral, P, 2026);
  perto(r26.base, 1000 - 180 - 75.85); perto(r26.cbs, 744.15 * 0.009); assert.equal(r26.novos, 0);
  perto(r26.tributo, 255.85);
  const r27 = calcularItem(it, geral, P, 2027);
  perto(r27.base, 820); perto(r27.cbs, 91.84); perto(r27.ibs, 0.82); perto(r27.tributo, 180 + 92.66);
  const r30 = calcularItem(it, geral, P, 2030);
  perto(r30.icmsIss, 144); perto(r30.base, 856); assert.equal(r30.cbs, 96.73); assert.equal(r30.ibs, 26.02);
  const r33 = calcularItem(it, geral, P, 2033);
  perto(r33.base, 1000); perto(r33.tributo, 265); perto(r33.total, 1265); perto(r33.credito, 265);
  // Mesma sobra (gross-up): a empresa mantém 744,15 e o tributo é cobrado por fora.
  const g33 = calcularItem(it, geral, P, 2033, 'mesmaSobra');
  perto(g33.preco, 744.15); perto(g33.sobra, 744.15); perto(g33.novos, 744.15 * 0.265); perto(g33.total, 744.15 * 1.265);
  const g29 = calcularItem(it, geral, P, 2029, 'mesmaSobra');
  perto(g29.sobra, 744.15); perto(g29.preco, 744.15 / (1 - 0.18 * 0.9)); perto(g29.icmsIss, g29.preco * 0.162);
  const g26 = calcularItem(it, geral, P, 2026, 'mesmaSobra');
  perto(g26.preco, 1000); perto(g26.sobra, 744.15);
});

test('reduções: alíquota zero, 60% e 30%', () => {
  const it = { valor: 1000, icms: 0, iss: 0, pis: 0, cofins: 0, ipi: 0, st: 0 };
  const zero = calcularItem(it, base.classes.get('200003'), P, 2033);
  assert.equal(zero.novos, 0); assert.equal(zero.credito, 0);
  perto(calcularItem(it, base.classes.get('200034'), P, 2033).novos, 106);
  perto(calcularItem(it, base.classes.get('200052'), P, 2033).novos, 185.5);
  perto(calcularItem(it, base.classes.get('200034'), P, 2027).novos, 1000 * 0.113 * 0.4);
  assert.equal(modoCalculo(base.classes.get('410002')), 'zero');
  assert.equal(calcularItem(it, base.classes.get('550001'), P, 2033).novos, 0);
  assert.equal(modoCalculo(base.classes.get('620001')), 'fora');
});

test('nota de exemplo inteira, do início ao fim', () => {
  const n = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml')));
  assert.deepEqual(n.itens.map(i => i.sugestoes.length), [1, 0, 1, 0]);
  assert.deepEqual(n.itens.map(i => i.confirmado), [false, true, false, true]);
  assert.equal(n.itens[3].seletivo.grupo, 'Bebidas açucaradas');
  let t = calcularTudo([n], base, P);
  perto(t.hoje.valor, 4800); perto(t.hoje.tributo, 782.04); perto(t.anos[0].tributo, 782.04);
  perto(t.anos.at(-1).tributo, 4800 * 0.265); // tudo na regra geral
  // Confirmando arroz na cesta básica e sabonete no Anexo VIII:
  n.itens[0].classe = '200003'; n.itens[2].classe = '200035';
  t = calcularTudo([n], base, P);
  perto(t.anos.at(-1).tributo, (1000 + 600) * 0.265 + 800 * 0.265 * 0.4);
  perto(t.anos.at(-1).credito, t.anos.at(-1).tributo);
  const g = calcularTudo([n], base, P, 'mesmaSobra');
  for (const a of g.anos) perto(a.sobra, t.hoje.sobra, 0.02);
  // Duas notas somam.
  const s = classificarNota(base, lerNota(ler('exemplos/nfse-advocacia-ficticia.xml')));
  const dois = calcularTudo([n, s], base, P);
  perto(dois.hoje.valor, 16800); perto(dois.hoje.tributo, t.hoje.tributo + 1038);
});

test('nota digitada à mão', () => {
  const n = notaManual({ emitente: 'X', itens: [{ descricao: 'Serviço', tipo: 'servico', valor: 1000, aliqIss: 5, aliqPisCofins: 3.65 }, { descricao: 'Produto', ncm: '1006.30.21', valor: 500, aliqIcms: 18, aliqPisCofins: 9.25 }] });
  assert.equal(n.valorNota, 1500);
  assert.equal(n.itens[0].iss, 50); perto(n.itens[0].pis + n.itens[0].cofins, 36.5);
  assert.equal(n.itens[1].ncm, '10063021'); assert.equal(n.itens[1].icms, 90); perto(n.itens[1].pis + n.itens[1].cofins, 37.93);
});

// ---------- melhorias ----------
test('insumo agropecuário fica em segundo plano quando há outro tratamento', () => {
  const dip = sugerir(base, { tipo: 'bem', ncm: '30049069' });
  assert.deepEqual(dip.filter(x => !x.secundaria).map(x => x.classe).sort(), ['200009', '200032']);
  assert.deepEqual(dip.filter(x => x.secundaria).map(x => x.classe), ['200038']);
  assert.equal(dip.at(-1).classe, '200038');
  // Fertilizante: o Anexo IX é o único caminho, então não é secundário e pede confirmação.
  const ureia = sugerir(base, { tipo: 'bem', ncm: '31021010' });
  assert.equal(ureia[0].classe, '200038'); assert.equal(ureia[0].secundaria, false);
  const n = classificarNota(base, { itens: [{ tipo: 'bem', ncm: '31021010' }, { tipo: 'bem', ncm: '34025000' }] });
  assert.deepEqual(n.itens.map(i => i.confirmado), [false, true]);
});

test('decisões lembradas por NCM e por serviço', () => {
  assert.equal(chaveDecisao({ tipo: 'bem', ncm: '10063021' }), 'n:10063021');
  assert.equal(chaveDecisao({ tipo: 'servico', nbs: '113011000', cTribNac: '171401' }), 's:113011000');
  assert.equal(chaveDecisao({ tipo: 'servico', cTribNac: '171401' }), 't:171401');
  const dec = { 'n:10063021': '200003', 'n:34011190': '000001', 'n:99999999': '999999' };
  const n = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml')), dec);
  assert.deepEqual(n.itens.map(i => i.classe), ['200003', '000001', '000001', '000001']);
  assert.deepEqual(n.itens.map(i => i.origemClasse), ['lembrada', 'regra geral', 'lembrada', 'regra geral']);
  assert.ok(n.itens.every(i => i.confirmado));
});

test('consolidado por produto, cliente e tratamento', () => {
  const a = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml')));
  const b = classificarNota(base, lerNota(ler('exemplos/nfe-supermercado-ficticia.xml')));
  assert.equal(b.itens.length, 10); assert.equal(b.valorNota, 13156);
  const porTrat = consolidar([a, b], base, P, 2033, 'mesmaNota', {}, x => ({ chave: x.classe.c, rotulo: x.classe.c }));
  assert.equal(porTrat.length, 1); assert.equal(porTrat[0].itens, 14); assert.equal(porTrat[0].notas, 2);
  perto(porTrat[0].valor, 4800 + 13092); perto(porTrat[0].futuro, (4800 + 13092) * 0.265, 0.05);
  const porCli = consolidar([a, b], base, P, 2033, 'mesmaNota', {}, x => ({ chave: x.nota.destinatario.doc, rotulo: x.nota.destinatario.nome }));
  assert.equal(porCli.length, 2); assert.match(porCli[0].rotulo, /Boa Praça/);
  const porProd = consolidar([a, b], base, P, 2033, 'mesmaNota', {}, x => ({ chave: x.item.ncm, rotulo: x.item.descricao }));
  assert.equal(porProd.find(g => g.rotulo.startsWith('Detergente')).itens, 2); // mesmo NCM nas duas notas
  perto(porProd.reduce((s2, g) => s2 + g.dif, 0), porTrat[0].dif, 0.1);
});

test('nota de teste do supermercado: sugestões, ST, IPI e seletivo', () => {
  const n = classificarNota(base, lerNota(ler('exemplos/nfe-supermercado-ficticia.xml')));
  const sug = n.itens.map(i => i.sugestoes.filter(s => !s.secundaria).map(s => s.classe).sort().join('+'));
  assert.deepEqual(sug, ['200003', '200014', '200034', '200034', '200035', '200013+200035', '200009+200032', '', '', '']);
  assert.equal(n.itens[7].seletivo.grupo, 'Bebidas alcoólicas');
  assert.equal(n.itens[9].ipi, 64); assert.equal(n.itens[8].valor, 860);
  assert.ok(n.avisos.some(a => /substituição tributária/.test(a)));
});

test('conferência do IBS/CBS já destacado na nota', () => {
  const xml = (ncm, cst, cls, vbc, vcbs, vibs) => `<NFe><infNFe Id="NFe3"><ide><mod>55</mod><dhEmi>2026-08-10T10:00:00-03:00</dhEmi></ide><det nItem="1"><prod><xProd>P</xProd><NCM>${ncm}</NCM><vProd>1000.00</vProd></prod>
  <imposto><ICMS><ICMS00><CST>00</CST><vICMS>180.00</vICMS></ICMS00></ICMS><PIS><PISAliq><vPIS>13.53</vPIS></PISAliq></PIS><COFINS><COFINSAliq><vCOFINS>62.32</vCOFINS></COFINSAliq></COFINS>
  <IBSCBS><CST>${cst}</CST><cClassTrib>${cls}</cClassTrib><gIBSCBS><vBC>${vbc}</vBC><gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>${vibs}</vIBSUF></gIBSUF><vIBS>${vibs}</vIBS><gCBS><pCBS>0.90</pCBS><vCBS>${vcbs}</vCBS></gCBS></gIBSCBS></IBSCBS></imposto></det></infNFe></NFe>`;
  const conf = (...a) => { const n = classificarNota(base, lerNota(xml(...a))); return conferirDestaque(base, n.itens[0], P); };
  // Detergente na regra geral, tudo certo.
  let r = conf('34025000', '000', '000001', '744.15', '6.70', '0.74');
  assert.equal(r.length, 1); assert.equal(r[0].nivel, 'ok');
  // Detergente classificado como cesta básica: NCM fora da lista.
  r = conf('34025000', '200', '200003', '744.15', '0.00', '0.00');
  assert.ok(r.some(x => /não está na lista/.test(x.texto)));
  // Arroz na regra geral: há tratamento possível.
  r = conf('10063021', '000', '000001', '744.15', '6.70', '0.74');
  assert.ok(r.some(x => /tratamento possível/.test(x.texto)));
  // Base sem tirar o ICMS e CST que não bate.
  r = conf('34025000', '200', '000001', '1000.00', '9.00', '1.00');
  assert.ok(r.some(x => /Base do IBS\/CBS informada/.test(x.texto)));
  assert.ok(r.some(x => /CST 200 não corresponde/.test(x.texto)));
  // CBS destacada a maior.
  r = conf('34025000', '000', '000001', '744.15', '9.00', '0.74');
  assert.ok(r.some(x => /CBS destacada/.test(x.texto)));
  // Nota sem o grupo não gera achado.
  assert.deepEqual(conferirDestaque(base, { ncm: '34025000' }, P), []);
});

test('serviços: sugestão pela NBS da tabela oficial e pelo código nacional', () => {
  const s = sugerir(base, { tipo: 'servico', nbs: '122012000' }); // ensino fundamental
  assert.equal(s[0].classe, '200028'); assert.match(s[0].origem, /NBS 122012000/);
  assert.equal(sugerir(base, { tipo: 'servico', nbs: '123011100' })[0].classe, '200029'); // serviços cirúrgicos
  const adv = sugerir(base, { tipo: 'servico', nbs: '113011000', cTribNac: '171401' });
  assert.deepEqual(adv.map(x => x.classe), ['200052']);
  assert.deepEqual(sugerir(base, { tipo: 'servico', nbs: '999999999' }), []);
});

// ---------- sem aproximações ----------
test('tabelas do Simples: toda linha de partilha soma 100%', () => {
  for (const [k, a] of Object.entries(SN.anexos)) {
    assert.deepEqual(Object.keys(a.periodos).sort(), ['2026', '2027', '2029', '2030', '2031', '2032', '2033']);
    for (const [per, linhas] of Object.entries(a.periodos)) {
      assert.equal(linhas.length, 6);
      linhas.forEach((l, i) => perto(Object.values(l).reduce((x, y) => x + y, 0), 100, 0.011), `${k} ${per}`);
      // O que era ICMS/ISS mais IBS não muda de 2029 a 2033; PIS/Cofins de 2026 vira a CBS de 2029.
      if (+per >= 2029) linhas.slice(0, 5).forEach((l, i) => perto(l.DENTRO + l.IBS, a.periodos['2033'][i].IBS, 0.011));
    }
    a.periodos['2026'].forEach((l, i) => { assert.equal(l.PC, a.periodos['2029'][i].CBS); assert.equal(l.CBS + l.IBS, 0); });
  }
});

test('Simples: alíquota efetiva e partilha conferidas à mão', () => {
  assert.equal(faixaDe(SN, 180000), 0); assert.equal(faixaDe(SN, 180000.01), 1); assert.equal(faixaDe(SN, 4800000), 5);
  assert.throws(() => faixaDe(SN, 4800000.01), /limite/);
  // Anexo I, RBT12 de R$ 900 mil: 4ª faixa, (900.000 x 10,7% - 22.500) / 900.000 = 8,2%.
  perto(aliquotaEfetiva(SN, 'I', 900000), 8.2, 1e-9);
  let p = partilha(SN, 'I', 900000, 2026);
  perto(p.dentro, 2.747, 1e-9); perto(p.pisCofins, 1.271, 1e-9); assert.equal(p.cbs + p.ibs, 0); assert.equal(p.faixa, 4);
  p = partilha(SN, 'I', 900000, 2028);
  perto(p.cbs, 8.2 * 0.1533, 1e-9); perto(p.ibs, 8.2 * 0.0017, 1e-9); perto(p.dentro, 2.747, 1e-9);
  p = partilha(SN, 'I', 900000, 2031);
  perto(p.dentro, 8.2 * 0.2345, 1e-9); perto(p.ibs, 8.2 * 0.1005, 1e-9); perto(p.cbs, 1.271, 1e-9);
  p = partilha(SN, 'I', 900000, 2033);
  assert.equal(p.dentro, 0); perto(p.ibs, 2.747, 1e-9); perto(p.cbs, 1.271, 1e-9);
  // 6ª faixa: a alíquota nominal muda só em 2027 e 2028 (18,9% no Anexo I).
  perto(aliquotaEfetiva(SN, 'I', 4000000, 2026), 9.55, 1e-9); perto(aliquotaEfetiva(SN, 'I', 4000000, 2027), 9.45, 1e-9); perto(aliquotaEfetiva(SN, 'I', 4000000, 2029), 9.55, 1e-9);
  assert.equal(partilha(SN, 'I', 4000000, 2033).ibs, 0); // ICMS/IBS fora do DAS acima do sublimite
  // Anexo II tem IPI na partilha.
  perto(partilha(SN, 'II', 100000, 2030).ipi, 4.5 * 0.075, 1e-9);
});

test('Simples: teto de 5% do ISS na 5ª faixa dos Anexos III e IV', () => {
  // Anexo III, RBT12 de R$ 3,5 milhões: (3.500.000 x 21% - 125.640) / 3.500.000 = 17,4103%.
  const ef = (3500000 * 0.21 - 125640) / 3500000 * 100;
  let p = partilha(SN, 'III', 3500000, 2026);
  assert.equal(p.teto, true); perto(p.efetiva, ef, 1e-9); assert.equal(p.dentro, 5); perto(p.pisCofins, (ef - 5) * 0.2346, 1e-9);
  p = partilha(SN, 'III', 3500000, 2027);
  assert.equal(p.dentro, 5); perto(p.cbs, (ef - 5) * 0.232, 1e-9); perto(p.ibs, (ef - 5) * 0.0026, 1e-9);
  p = partilha(SN, 'III', 3500000, 2030);
  assert.equal(p.dentro, 4); assert.equal(p.ibs, 1); perto(p.cbs, (ef - 5) * 0.2346, 1e-9);
  p = partilha(SN, 'III', 3500000, 2033);
  assert.equal(p.teto, false); perto(p.ibs, ef * 0.335, 1e-9);
  // Abaixo do limite (14,92537%) vale a tabela normal.
  p = partilha(SN, 'III', 2000000, 2026);
  assert.equal(p.teto, false); perto(p.dentro, p.efetiva * 0.335, 1e-9);
  // Anexo IV: limite de 12,5%.
  const e4 = (3000000 * 0.22 - 183780) / 3000000 * 100;
  p = partilha(SN, 'IV', 3000000, 2032);
  assert.equal(p.teto, true); assert.equal(p.dentro, 3); assert.equal(p.ibs, 2); perto(p.cbs, (e4 - 5) * 0.3667, 1e-9);
});

test('nota de emitente do Simples: tudo dentro do DAS, preço igual, crédito = IBS + CBS pagos', () => {
  const n = classificarNota(base, notaManual({ itens: [{ descricao: 'Produto', ncm: '10063021', valor: 1000 }] }));
  n.itens[0].classe = '200003'; // a redução por produto não se aplica dentro do DAS
  aplicarSimples(n, SN, 'I', 900000);
  assert.equal(n.itens[0].icms, 27.47); assert.equal(n.itens[0].pis + n.itens[0].cofins, 12.71);
  const t = calcularTudo([n], base, P);
  perto(t.hoje.tributo, 40.18);
  for (const a of t.anos) { perto(a.tributo, 40.18, 0.02); assert.equal(a.total, 1000); assert.equal(a.preco, 1000); }
  const a27 = t.anos[1], a33 = t.anos.at(-1);
  perto(a27.cbs, 12.57); perto(a27.ibs, 0.14); perto(a27.icmsIss, 27.47); perto(a27.credito, 12.71);
  perto(a33.cbs, 12.71); perto(a33.ibs, 27.47); assert.equal(a33.icmsIss, 0); perto(a33.credito, 40.18);
  // Desfazer volta ao que a nota trazia.
  aplicarSimples(n, SN, '', 0);
  assert.equal(n.simples, null); assert.equal(n.itens[0].icms + n.itens[0].cofins, 0);
  assert.equal(calcularTudo([n], base, P).anos.at(-1).novos, 0); // volta ao regime regular: alíquota zero
});

test('arredondamento por item igual ao da calculadora da Receita', () => {
  // Base de R$ 333,33 em 2027: CBS 11,2% = 37,33; IBS estadual e municipal de 0,05% cada = 0,17 + 0,17.
  const r = calcularItem({ valor: 333.33, icms: 0, iss: 0, pis: 0, cofins: 0 }, base.classes.get('000001'), P, 2027);
  assert.equal(r.cbs, 37.33); assert.equal(r.ibsUf, 0.17); assert.equal(r.ibsMun, 0.17); assert.equal(r.ibs, 0.34);
  const r26 = calcularItem({ valor: 333.33, icms: 0, iss: 0, pis: 0, cofins: 0 }, base.classes.get('000001'), P, 2026);
  assert.equal(r26.cbs, 3); assert.equal(r26.ibsUf, 0.33); assert.equal(r26.ibsMun, 0);
});

test('IBS/CBS a recolher: débito das vendas menos crédito das notas de compra', () => {
  const venda = classificarNota(base, notaManual({ itens: [{ descricao: 'Detergente', ncm: '34025000', valor: 1000 }] }));
  const compra = classificarNota(base, notaManual({ itens: [{ descricao: 'Insumo', ncm: '34025000', valor: 600 }, { descricao: 'Arroz', ncm: '10063021', valor: 200 }] }));
  compra.itens[1].classe = '200003'; // alíquota zero: não gera crédito
  const rec = apurar(calcularTudo([venda], base, P), calcularTudo([compra], base, P));
  assert.equal(rec[0].debito + rec[0].credito, 0); // 2026 é teste
  const r33 = rec.at(-1);
  assert.equal(r33.debito, 265); assert.equal(r33.credito, 159); assert.equal(r33.aRecolher, 106); assert.equal(r33.saldoCredor, 0);
  assert.equal(rec[1].aRecolher, 45.2); // 2027: (1000 - 600) x 11,3%
  // Mais compra do que venda: saldo credor.
  const inv = apurar(calcularTudo([compra], base, P), calcularTudo([venda], base, P)).at(-1);
  assert.equal(inv.aRecolher, 0); assert.equal(inv.saldoCredor, 106);
  // Compra de fornecedor do Simples: o crédito é só o IBS e a CBS pagos no DAS dele.
  const cs = classificarNota(base, notaManual({ itens: [{ descricao: 'Insumo', ncm: '34025000', valor: 600 }] }));
  aplicarSimples(cs, SN, 'I', 900000);
  perto(apurar(calcularTudo([venda], base, P), calcularTudo([cs], base, P)).at(-1).credito, 600 * 0.082 * 0.49, 0.011);
});

test('motor confere com as respostas gravadas da calculadora oficial da Receita', () => {
  // Arquivo gerado por: node scripts/conferir-com-receita.mjs --gravar
  const reg = JSON.parse(ler('testes/receita-conferencia.json'));
  let n = 0;
  for (const caso of reg.casos) for (const it of caso.itens) {
    const r = calcularItem({ valor: it.valor, icms: it.icms, iss: it.iss, pis: it.pis, cofins: it.cofins }, base.classes.get(it.classe), P, caso.ano);
    assert.equal(r.cbs, it.receita.cbs, `${caso.nota} ${caso.ano} item ${it.n} CBS`);
    assert.equal(r.ibs, it.receita.ibs, `${caso.nota} ${caso.ano} item ${it.n} IBS`);
    assert.equal(r.base, it.receita.base, `${caso.nota} ${caso.ano} item ${it.n} base`);
    n++;
  }
  assert.ok(n >= 100, 'poucos casos gravados');
  for (const b of reg.bases) {
    const esperado = Math.round((b.valor - b.icms - b.pis - b.cofins) * 100) / 100;
    assert.equal(b.receita, esperado);
  }
});

// ---------- segunda leva ----------
test('Simples com IBS e CBS pelo regime regular (art. 41, § 3º)', () => {
  const n = classificarNota(base, notaManual({ itens: [{ descricao: 'Detergente', ncm: '34025000', valor: 1000 }] }));
  aplicarSimples(n, SN, 'I', 900000, true);
  assert.equal(n.simples.regular, true);
  const t = calcularTudo([n], base, P);
  // 2026: ainda tudo no DAS.
  perto(t.anos[0].tributo, 40.18); assert.equal(t.anos[0].total, 1000);
  // 2027: ICMS segue no DAS (27,47); base = 972,53; CBS 11,2% = 108,92; IBS 0,49 + 0,49.
  const a27 = t.anos[1];
  assert.equal(a27.icmsIss, 27.47); assert.equal(a27.base, 972.53); assert.equal(a27.cbs, 108.92); assert.equal(a27.ibs, 0.98);
  assert.equal(a27.novos, 109.9); assert.equal(a27.total, 1109.9); assert.equal(a27.credito, 109.9); assert.equal(a27.sobra, 972.53);
  // 2031: ICMS no DAS pela tabela do ano (8,2% x 23,45%).
  perto(t.anos[5].icmsIss, 1000 * 0.082 * 0.2345);
  // 2033: nada de consumo no DAS; alíquota cheia por fora.
  const a33 = t.anos.at(-1);
  assert.equal(a33.icmsIss, 0); assert.equal(a33.novos, 265); assert.equal(a33.credito, 265);
  // No regime regular as reduções por produto valem.
  n.itens[0].classe = '200003';
  assert.equal(calcularTudo([n], base, P).anos.at(-1).novos, 0);
  // Mesma sobra: o preço cai para manter o líquido de hoje (1000 - 40,18).
  n.itens[0].classe = '000001';
  const g = calcularTudo([n], base, P, 'mesmaSobra').anos.at(-1);
  assert.equal(g.sobra, 959.82); assert.equal(g.preco, 959.82); perto(g.novos, 959.82 * 0.265);
});

test('comparação DAS x regime regular para nota do Simples', () => {
  const n = classificarNota(base, notaManual({ itens: [{ descricao: 'Detergente', ncm: '34025000', valor: 1000 }] }));
  const fora = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml')));
  assert.equal(compararSimples([fora], base, P), null);
  aplicarSimples(n, SN, 'I', 900000);
  const c = compararSimples([n, fora], base, P, 'mesmaNota', {});
  assert.equal(c.das.hoje.valor, 1000); // só a nota do Simples entra
  perto(c.das.anos.at(-1).credito, 40.18); assert.equal(c.das.anos.at(-1).total, 1000);
  assert.equal(c.regular.anos.at(-1).credito, 265); assert.equal(c.regular.anos.at(-1).total, 1265);
  assert.equal(n.simples.regular, false); // a comparação não altera a nota
});

test('nota de devolução abate do total', () => {
  const venda = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml')));
  const dev = classificarNota(base, lerNota(ler('exemplos/nfe-atacado-ficticia.xml').replace('<finNFe>1</finNFe>', '<finNFe>4</finNFe>').replace('NFe3526', 'NFe9926')));
  assert.equal(dev.devolucao, true); assert.equal(venda.devolucao, false);
  assert.ok(dev.avisos.some(a => /devolução/.test(a)));
  const t = calcularTudo([venda, dev], base, P);
  assert.equal(t.hoje.valor, 0); assert.equal(t.hoje.tributo, 0);
  for (const a of t.anos) { assert.equal(a.tributo, 0); assert.equal(a.total, 0); }
  const so = calcularTudo([dev], base, P);
  assert.equal(so.hoje.valor, -4800); perto(so.anos.at(-1).novos, -1272);
  const g = consolidar([venda, dev], base, P, 2033, 'mesmaNota', {}, x => ({ chave: x.item.ncm, rotulo: x.item.descricao }));
  assert.ok(g.every(x => x.valor === 0 && x.dif === 0 && x.itens === 2));
  const comp = lerNota(ler('exemplos/nfe-atacado-ficticia.xml').replace('<finNFe>1</finNFe>', '<finNFe>2</finNFe>'));
  assert.equal(comp.devolucao, false); assert.ok(comp.avisos.some(a => /complementar/.test(a)));
});
