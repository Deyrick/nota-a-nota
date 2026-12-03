#!/usr/bin/env node
// Confere o motor do app contra a Calculadora da Reforma Tributária do Consumo (Receita Federal).
// Para cada nota e cada ano de 2026 a 2033, envia os itens ao serviço oficial "regime-geral"
// e compara CBS e IBS item a item, em centavos. Também confere a base de cálculo no serviço
// oficial "base-calculo/cbs-ibs-mercadorias".
// Uso:  node scripts/conferir-com-receita.mjs [nota.xml ...] [--gravar]
// Sem arquivos, usa as notas de exemplos/. Faz uma requisição a cada 2 segundos: o serviço bloqueia rajadas.
// O navegador não consegue chamar a calculadora (ela não libera CORS); por isso a conferência é feita aqui.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerNota } from '../js/nota.js';
import { prepararBase, classificarNota } from '../js/classificacao.js';
import { calcularItem, aliquotasDoAno } from '../js/calculo.js';

const API = 'https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora';
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const j = async f => JSON.parse(await readFile(join(raiz, 'dados', f), 'utf8'));
const base = prepararBase(await j('cclasstrib.json'), await j('ncm-tratamentos.json'), await j('nbs-tratamentos.json'));
const P = await j('parametros.json');
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const gravar = process.argv.includes('--gravar');
const arquivos = args.length ? args : (await readdir(join(raiz, 'exemplos'))).filter(f => f.endsWith('.xml')).map(f => join(raiz, 'exemplos', f));
const espera = ms => new Promise(r => setTimeout(r, ms));
async function post(caminho, corpo) {
  await espera(2000);
  const r = await fetch(`${API}/${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const t = await r.text();
  if (!r.ok || !t.trim().startsWith('{')) throw new Error(`${caminho}: HTTP ${r.status} ${t.slice(0, 200)}`);
  return JSON.parse(t);
}

const registro = { fonte: API, conferidoEm: new Date().toISOString().slice(0, 10), casos: [] };
let total = 0, divergentes = 0;
for (const arq of arquivos) {
  const nota = classificarNota(base, lerNota(await readFile(arq, 'utf8')));
  // Aplica a primeira sugestão direta de cada item, para exercitar as reduções.
  for (const it of nota.itens) { const s = it.sugestoes.find(x => !x.secundaria); if (s) it.classe = s.classe; }
  const comIS = nota.itens.filter(it => it.seletivo).length;
  console.log(`\n${basename(arq)} (${nota.itens.length} itens${comIS ? ', ' + comIS + ' com Imposto Seletivo fora da conferência' : ''})`);
  for (const ano of P.anos) {
    const a = aliquotasDoAno(P, ano);
    // Itens sujeitos ao Imposto Seletivo exigem dados do IS, que o app não calcula: ficam fora.
    const calc = nota.itens.filter(it => !it.seletivo).map(it => ({ it, c: base.classes.get(it.classe), r: calcularItem(it, base.classes.get(it.classe), P, ano) }));
    const corpo = {
      id: `${basename(arq)}-${ano}`, versao: '1.0.0', dhFatoGerador: `${ano}-03-10T10:00:00-03:00`, municipio: 3550308, uf: 'SP',
      itens: calc.map(({ it, c, r }) => ({
        numero: it.n, ...(it.tipo === 'servico' ? { nbs: it.nbs } : { ncm: it.ncm }), cst: c.cst, cClassTrib: c.c, quantidade: 1, unidade: 'UN', baseCalculo: r.base,
        ...(ano >= 2027 ? { aliquotasNominais: { cbs: a.cbs, ibsEstadual: ano <= 2028 ? a.ibs / 2 : a.ibs, ibsMunicipal: ano <= 2028 ? a.ibs / 2 : 0 } } : {}),
      })),
    };
    let resp;
    try { resp = await post('regime-geral', corpo); } catch (e) { console.log(`  ${ano}: ERRO ${e.message}`); divergentes++; continue; }
    let erros = 0;
    const itens = resp.objetos.map((o, i) => {
      const g = o.tribCalc.IBSCBS.gIBSCBS || {};
      const of = { cbs: +(g.gCBS?.vCBS ?? 0), ibs: +(g.vIBS ?? 0), base: +(g.vBC ?? 0) };
      const { it, c, r } = calc[i];
      const ok = Math.abs(of.cbs - r.cbs) < 0.005 && Math.abs(of.ibs - r.ibs) < 0.005;
      total++; if (!ok) { erros++; divergentes++; console.log(`    item ${it.n} (${c.c}): Receita CBS ${of.cbs} IBS ${of.ibs} | app CBS ${r.cbs} IBS ${r.ibs}`); }
      return { n: it.n, valor: it.valor, icms: it.icms, iss: it.iss, pis: it.pis, cofins: it.cofins, classe: c.c, base: r.base, receita: of };
    });
    const tot = resp.total.tribCalc.IBSCBSTot;
    console.log(`  ${ano}: ${erros ? erros + ' DIVERGENTE(S)' : 'confere'} | Receita: CBS ${tot.gCBS.vCBS}, IBS ${tot.gIBS.vIBS}, base ${tot.vBCIBSCBS}`);
    registro.casos.push({ nota: basename(arq), ano, itens });
  }
}

// Base de cálculo: confere a regra de exclusão de ICMS, PIS e Cofins em anos-chave.
console.log('\nBase de cálculo (serviço oficial de base):');
const notaBase = classificarNota(base, lerNota(await readFile(arquivos.find(f => /supermercado|atacado/.test(f)) || arquivos[0], 'utf8')));
registro.bases = [];
for (const ano of [2026, 2027, 2030, 2033]) {
  let ok = 0, ruim = 0;
  for (const it of notaBase.itens.filter(i => i.tipo !== 'servico').slice(0, 10)) {
    const r = calcularItem(it, base.classes.get(it.classe), P, ano);
    const corpo = { anoFatoGerador: ano, valorBem: it.valor, ...(ano <= 2032 ? { icms: r.icmsIss } : {}), ...(ano <= 2026 ? { pis: it.pis, cofins: it.cofins } : {}) };
    try {
      const resp = await post('base-calculo/cbs-ibs-mercadorias', corpo);
      const of = +(resp.baseCalculo ?? resp.valorBaseCalculo ?? Object.values(resp)[0]);
      total++;
      if (Math.abs(of - r.base) < 0.005) ok++; else { ruim++; divergentes++; console.log(`    ${ano} item ${it.n}: Receita ${of} | app ${r.base}`); }
      registro.bases.push({ ano, valor: it.valor, icms: r.icmsIss, pis: ano <= 2026 ? it.pis : 0, cofins: ano <= 2026 ? it.cofins : 0, receita: of });
    } catch (e) { ruim++; divergentes++; console.log(`    ${ano} item ${it.n}: ERRO ${e.message}`); }
  }
  console.log(`  ${ano}: ${ok} conferem${ruim ? ', ' + ruim + ' divergem' : ''}`);
}
console.log(`\n${total} comparações, ${divergentes} divergência(s).`);
if (gravar) { await writeFile(join(raiz, 'testes/receita-conferencia.json'), JSON.stringify(registro) + '\n'); console.log('Respostas oficiais gravadas em testes/receita-conferencia.json'); }
process.exit(divergentes ? 1 : 0);
