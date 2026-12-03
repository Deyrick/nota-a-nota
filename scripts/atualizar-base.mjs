#!/usr/bin/env node
// Atualiza dados/cclasstrib.json e as alíquotas oficiais em dados/parametros.json
// a partir dos dados abertos da Calculadora da Reforma Tributária do Consumo
// (Receita Federal). Uso:
//   node scripts/atualizar-base.mjs              -> baixa da API oficial
//   node scripts/atualizar-base.mjs --de pasta   -> usa JSONs já baixados
// São só 4 requisições. Não rode em laço: o serviço bloqueia rajadas.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora/dados-abertos';
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const iDe = process.argv.indexOf('--de');
const pasta = iDe > -1 ? process.argv[iDe + 1] : null;
const dataRef = process.env.DATA_REF || '2027-01-01';

async function obter(caminho, arquivoLocal) {
  if (pasta) return JSON.parse(await readFile(join(pasta, arquivoLocal), 'utf8'));
  const r = await fetch(`${API}/${caminho}`);
  if (!r.ok) throw new Error(`${caminho}: HTTP ${r.status}`);
  return r.json();
}

const [classes, fundamentos, versao, uniao] = await Promise.all([
  obter(`classificacoes-tributarias/cbs-ibs?data=${dataRef}`, 'classificacoes.json'),
  obter(`fundamentacoes-legais?data=${dataRef}`, 'fundamentacoes.json'),
  obter('versao', 'versao.json'),
  obter(`aliquota-uniao?data=${dataRef}`, 'aliquota-uniao.json'),
]);

const artigo = Object.fromEntries(fundamentos.map(f => [f.codigoClassificacaoTributaria, f.textoCurto]));
const tem = (c, sigla) => c.tiposDfeClassificacao.some(t => t.sigla === sigla);

const saida = {
  fonte: 'Calculadora da Reforma Tributária do Consumo — dados abertos (Receita Federal)',
  url: API,
  versaoBase: versao.versaoDb,
  dataBase: versao.dataVersaoDb,
  dataReferencia: dataRef,
  classes: classes
    .map(c => ({
      c: c.codigo,
      cst: c.codigo.slice(0, 3),
      d: c.descricao.trim().replace(/\s+/g, ' '),
      t: c.descricaoTratamentoTributario.trim(),
      tipo: c.tipoAliquota,
      rc: c.percentualReducaoCbs,
      ri: c.percentualReducaoIbsUf,
      cr: !!(c.indicaApropriacaoCreditoAdquirenteCbs && c.indicaApropriacaoCreditoAdquirenteIbs),
      art: artigo[c.codigo] || 'LC 214/2025',
      nom: c.nomenclatura,
      nfe: tem(c, 'NF-e') || tem(c, 'NFC-e'),
      nfse: tem(c, 'NFS-e'),
    }))
    .sort((a, b) => a.c.localeCompare(b.c)),
};
// Só regrava quando as classificações mudaram, para a rotina semanal não gerar diferença à toa.
const cPath = join(raiz, 'dados/cclasstrib.json');
const anterior = JSON.parse(await readFile(cPath, 'utf8').catch(() => '{}'));
const mudouTabela = JSON.stringify(anterior.classes) !== JSON.stringify(saida.classes);
if (mudouTabela) await writeFile(cPath, JSON.stringify(saida, null, 1) + '\n');

const pPath = join(raiz, 'dados/parametros.json');
const p = JSON.parse(await readFile(pPath, 'utf8'));
const mudouCbs = uniao.aliquotaReferencia && uniao.aliquotaReferencia !== p.cbsReferencia.valor;
if (mudouCbs) {
  console.log(`CBS de referência mudou: ${p.cbsReferencia.valor}% -> ${uniao.aliquotaReferencia}%`);
  p.cbsReferencia.valor = uniao.aliquotaReferencia;
  p.cbsReferencia.conferidoEm = new Date().toISOString().slice(0, 10);
  await writeFile(pPath, JSON.stringify(p, null, 1) + '\n');
}
console.log(mudouTabela || mudouCbs ? 'Base atualizada.' : 'Nada mudou.');
console.log(`${saida.classes.length} classificações gravadas (base ${saida.versaoBase} de ${saida.dataBase}); CBS de referência: ${p.cbsReferencia.valor}%`);
