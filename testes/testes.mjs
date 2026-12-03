// Testes do leitor de notas, das sugestões e do motor de cálculo.
// Rodar: node --test testes/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lerNota, notaManual } from '../js/nota.js';
import { prepararBase, classificarNota, sugerir, seletivo, modoCalculo } from '../js/classificacao.js';
import { aliquotasDoAno, calcularItem, calcularTudo } from '../js/calculo.js';

const ler = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const base = prepararBase(JSON.parse(ler('dados/cclasstrib.json')), JSON.parse(ler('dados/ncm-tratamentos.json')));
const P = JSON.parse(ler('dados/parametros.json'));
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
  perto(r30.icmsIss, 144); perto(r30.base, 856); perto(r30.cbs, 96.728, 0.001); perto(r30.ibs, 856 * 0.0304, 0.001);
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
