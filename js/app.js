// Interface do Nota a Nota. Sem framework: estado em memória + render por etapa.
import { lerNota, notaManual } from './nota.js';
import { prepararBase, classificarNota, modoCalculo, REGRA_GERAL } from './classificacao.js';
import { calcularTudo, detalharItens, aliquotasDoAno } from './calculo.js';

const $app = document.getElementById('app');
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = v => brl.format(v || 0);
const pct = (v, casas = 2) => (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }) + '%';
const aliq = v => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ncmFmt = n => (n && n.length === 8 ? `${n.slice(0, 4)}.${n.slice(4, 6)}.${n.slice(6)}` : n || '');
const dataFmt = d => (d ? d.split('-').reverse().join('/') : '');
const docFmt = d => (d?.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d?.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d || '');

const CST = { '000': 'Tributação integral', '010': 'Alíquotas uniformes', '011': 'Alíquotas uniformes reduzidas', '200': 'Alíquota reduzida', '220': 'Alíquota fixa', '221': 'Alíquota fixa proporcional', '222': 'Redução de base de cálculo', '400': 'Isenção', '410': 'Imunidade e não incidência', '510': 'Diferimento', '515': 'Diferimento com redução de alíquota', '550': 'Suspensão', '620': 'Tributação monofásica', '800': 'Transferência de crédito', '810': 'Ajustes de IBS na ZFM', '811': 'Ajustes', '820': 'Tributação em documento específico', '830': 'Exclusão de base de cálculo' };

const S = {
  passo: 1, notas: [], erros: [], soPendentes: false,
  modo: 'mesmaNota', aba: 'anos', anoSel: 2033, anoItens: 2033, cenario: {},
};
let base, P;

// ---------- utilidades ----------
function avisar(msg) {
  const el = document.getElementById('aviso');
  el.textContent = msg; el.hidden = false;
  clearTimeout(avisar.t); avisar.t = setTimeout(() => (el.hidden = true), 3200);
}
const todosItens = () => S.notas.flatMap(n => n.itens.map(it => ({ n, it })));
const pendentes = () => todosItens().filter(x => !x.it.confirmado).length;
const tribHoje = n => n.itens.reduce((s, i) => s + i.icms + i.iss + i.pis + i.cofins, 0);
const valorItens = n => n.itens.reduce((s, i) => s + i.valor, 0);

function rotuloClasse(c) {
  if (c.c === REGRA_GERAL) return 'Regra geral: alíquota cheia, sem desconto';
  let pre = c.t;
  if (c.cst === '200') pre = c.rc === 100 && c.ri === 100 ? 'Alíquota zero' : `Redução de ${c.rc}%`;
  const d = c.d.length > 92 ? c.d.slice(0, 90) + '…' : c.d;
  return `${pre}: ${d}`;
}

function adicionarNota(nota, exemplo = false) {
  if (S.notas.some(n => n.id === nota.id)) return false;
  if (!exemplo) S.notas = S.notas.filter(n => !n.exemplo);
  nota.exemplo = exemplo;
  classificarNota(base, nota);
  S.notas.push(nota);
  return true;
}

async function lerArquivos(arquivos) {
  S.erros = [];
  let novas = 0;
  for (const f of arquivos) {
    try {
      const nota = lerNota(await f.text());
      if (!nota.itens.length) throw new Error('A nota não tem itens.');
      if (adicionarNota(nota)) novas++;
      else S.erros.push(`${f.name}: esta nota já estava na lista.`);
    } catch (e) {
      S.erros.push(`${f.name}: ${e.message}`);
    }
  }
  render();
  if (novas) avisar(novas === 1 ? '1 nota lida.' : `${novas} notas lidas.`);
}

async function carregarExemplo(arquivo) {
  try {
    const r = await fetch(arquivo);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const nota = lerNota(await r.text());
    S.notas = S.notas.filter(n => !n.exemplo);
    adicionarNota(nota, true);
  } catch (e) {
    S.erros = ['Não consegui abrir o exemplo: ' + e.message];
  }
  render();
}

// ---------- etapa 1: notas ----------
function htmlNota(n) {
  const t = tribHoje(n), v = valorItens(n);
  const pend = n.itens.filter(i => !i.confirmado).length;
  return `<article class="folha">
    <div class="cab">
      <strong>${esc(n.modelo)}${n.numero ? ' nº ' + esc(n.numero) : ''}${n.serie ? ' · série ' + esc(n.serie) : ''}</strong>
      <span class="acoes">${n.exemplo ? '<span class="tag exemplo">Exemplo fictício</span>' : ''}
        <button type="button" class="btn pequeno" data-acao="remover" data-id="${esc(n.id)}">Remover</button></span>
    </div>
    <div class="corpo">
      <div class="campos">
        <div class="campo"><span class="rotulo">Quem vende</span><strong>${esc(n.emitente.nome)}</strong><span class="suave">${esc([docFmt(n.emitente.doc), [n.emitente.cidade, n.emitente.uf].filter(Boolean).join('/'), n.emitente.regime].filter(Boolean).join(' · '))}</span></div>
        <div class="campo"><span class="rotulo">Quem compra</span><strong>${esc(n.destinatario.nome || 'Não identificado')}</strong><span class="suave">${esc([docFmt(n.destinatario.doc), [n.destinatario.cidade, n.destinatario.uf].filter(Boolean).join('/')].filter(Boolean).join(' · '))}</span></div>
      </div>
      <div class="campos">
        <div class="campo"><span class="rotulo">Emissão</span><span class="num">${esc(dataFmt(n.emissao)) || '—'}</span></div>
        <div class="campo"><span class="rotulo">Valor</span><span class="num"><strong>${R(v)}</strong> em ${n.itens.length} ${n.itens.length === 1 ? 'item' : 'itens'}</span></div>
        <div class="campo"><span class="rotulo">Tributo hoje</span><span class="num">${R(t)} (${pct(v ? t / v : 0)})</span><span class="suave">ICMS, ISS, PIS e Cofins destacados</span></div>
        <div class="campo"><span class="rotulo">Conferência</span><span>${pend ? `<span class="tag atencao">${pend} ${pend === 1 ? 'item pede' : 'itens pedem'} confirmação</span>` : '<span class="tag ok">Sem pendências</span>'}</span></div>
      </div>
      ${n.avisos.map(a => `<p class="alerta">${esc(a)}</p>`).join('')}
    </div>
  </article>`;
}

const linhaManual = () => `<div class="linha-item">
  <label class="larga">Descrição<input name="descricao" placeholder="Ex.: Arroz tipo 1, fardo 6x5kg"></label>
  <label>Tipo<select name="tipo"><option value="bem">Mercadoria</option><option value="servico">Serviço</option></select></label>
  <label>NCM (mercadoria)<input name="ncm" inputmode="numeric" placeholder="1006.30.21"></label>
  <label>Valor (R$)<input name="valor" inputmode="decimal" placeholder="1.000,00" required></label>
  <label>ICMS %<input name="aliqIcms" inputmode="decimal" placeholder="18"></label>
  <label>ISS %<input name="aliqIss" inputmode="decimal" placeholder="5"></label>
  <label>PIS + Cofins %<input name="aliqPisCofins" inputmode="decimal" placeholder="9,25"></label>
</div>`;

function viewNotas() {
  const temExemplo = S.notas.some(n => n.exemplo);
  return `<section class="titulo">
    <h2>Quais notas você quer analisar?</h2>
    <p>Envie o XML de uma ou de várias notas. O app lê os itens, encontra o tratamento de cada um na reforma e calcula o tributo de 2026 a 2033.</p>
  </section>
  <label class="soltar" id="soltar">
    <strong>Enviar XML das notas</strong>
    <span class="suave">Toque para escolher ou arraste os arquivos aqui. NF-e, NFC-e e NFS-e de padrão nacional. Pode enviar vários de uma vez.</span>
    <input type="file" id="arquivos" accept=".xml,text/xml,application/xml" multiple>
  </label>
  <div class="acoes">
    <span class="suave">Sem o XML à mão?</span>
    <button type="button" class="btn pequeno" data-acao="exemplo" data-arquivo="exemplos/nfe-atacado-ficticia.xml">Exemplo: atacado</button>
    <button type="button" class="btn pequeno" data-acao="exemplo" data-arquivo="exemplos/nfse-advocacia-ficticia.xml">Exemplo: advocacia</button>
  </div>
  <details class="folha" id="manual">
    <summary>Preencher uma nota à mão</summary>
    <form class="corpo form" id="form-manual">
      <div class="campos">
        <label>Quem vende<input name="emitente" placeholder="Nome da empresa"></label>
        <label>Quem compra<input name="destinatario" placeholder="Nome do cliente"></label>
      </div>
      <div id="linhas" class="form">${linhaManual()}</div>
      <div class="acoes">
        <button type="button" class="btn pequeno" data-acao="mais-linha">Adicionar outro item</button>
        <button type="submit" class="btn principal">Adicionar esta nota</button>
      </div>
      <p class="suave" style="font-size:13px">Informe as alíquotas de hoje. O PIS/Cofins é calculado sobre o valor sem ICMS.</p>
    </form>
  </details>
  ${S.erros.map(e => `<p class="alerta erro">${esc(e)}</p>`).join('')}
  <section class="lista">
    <div class="acoes fim">
      <h3>${S.notas.length === 1 ? '1 nota na análise' : S.notas.length + ' notas na análise'}</h3>
      ${temExemplo ? '<span class="suave" style="font-size:13px">A nota de exemplo sai da lista quando você envia as suas.</span>' : ''}
    </div>
    ${S.notas.map(htmlNota).join('') || '<p class="suave">Nenhuma nota ainda.</p>'}
  </section>
  <div class="acoes fim">
    <span></span>
    <button type="button" class="btn principal" data-acao="ir" data-passo="2" ${S.notas.length ? '' : 'disabled'}>Conferir os itens</button>
  </div>`;
}

// ---------- etapa 2: conferência ----------
function opcoesClasse(it) {
  const atual = base.classes.get(it.classe);
  const sug = it.sugestoes.map(s => base.classes.get(s.classe));
  const op = (c, extra = '') => `<option value="${c.c}" ${c.c === it.classe ? 'selected' : ''}>${esc(rotuloClasse(c))}${extra}</option>`;
  if (it.mostrarTodas) {
    const doTipo = base.tabela.classes.filter(c => (it.tipo === 'servico' ? c.nfse : c.nfe));
    const grupos = {};
    for (const c of doTipo) (grupos[c.cst] ||= []).push(c);
    return Object.entries(grupos).map(([cst, cs]) => `<optgroup label="CST ${cst} · ${esc(CST[cst] || '')}">${cs.map(c => op(c)).join('')}</optgroup>`).join('');
  }
  const vistos = new Set([REGRA_GERAL, ...sug.map(c => c.c)]);
  return op(base.classes.get(REGRA_GERAL))
    + (sug.length ? `<optgroup label="Indicadas pela base para este item">${sug.map(c => op(c)).join('')}</optgroup>` : '')
    + (atual && !vistos.has(atual.c) ? op(atual) : '')
    + '<option value="__todas__">Escolher outra classificação da tabela oficial…</option>';
}

function htmlItem(n, it) {
  const c = base.classes.get(it.classe);
  const modo = modoCalculo(c);
  const sugAtiva = it.sugestoes.find(s => s.classe === it.classe);
  let tag;
  if (!it.confirmado) tag = '<span class="tag atencao">Há tratamento com desconto possível</span>';
  else if (it.origemClasse === 'nota') tag = '<span class="tag ok">Classificação veio na nota</span>';
  else if (it.classe !== REGRA_GERAL) tag = '<span class="tag ok">Confirmado por você</span>';
  else tag = '<span class="tag">Regra geral</span>';
  const cod = it.tipo === 'servico'
    ? [it.cTribNac && 'Cód. serviço ' + it.cTribNac, it.nbs && 'NBS ' + it.nbs].filter(Boolean).join(' · ') || 'Serviço'
    : [it.ncm ? 'NCM ' + ncmFmt(it.ncm) : 'Sem NCM', it.cfop && 'CFOP ' + it.cfop].filter(Boolean).join(' · ');
  const chave = `data-nota="${esc(n.id)}" data-item="${it.n}"`;
  const sugestoes = !it.confirmado ? it.sugestoes.map(s => {
    const sc = base.classes.get(s.classe);
    return `<div class="sugestao">
      <span><strong>${esc(s.origem)}</strong>: ${esc(s.produto)}. ${sc.rc === 100 ? 'Alíquota zero' : 'Redução de ' + sc.rc + '%'} (${esc(sc.art)}).</span>
      ${s.condicao ? `<span class="suave">${esc(s.condicao)}</span>` : ''}
      <div class="acoes"><button type="button" class="btn pequeno principal" data-acao="aplicar" data-classe="${s.classe}" ${chave}>Aplicar este tratamento</button></div>
    </div>`;
  }).join('') + `<div class="acoes"><button type="button" class="btn link" data-acao="manter" ${chave}>Manter na regra geral</button></div>` : '';
  return `<div class="item ${it.confirmado ? '' : 'pede'}">
    <div class="l1"><strong>${esc(it.descricao)}</strong><span class="num">${R(it.valor)}</span></div>
    <div class="meta"><span class="mono">${esc(cod)}</span><span>Tributo hoje: <span class="num">${R(it.icms + it.iss + it.pis + it.cofins)}</span></span></div>
    <div>${tag}</div>
    <label class="campo"><span class="rotulo">Como a reforma trata</span>
      <select class="classe" id="cls-${esc(n.id)}-${it.n}" data-acao="classe" ${chave}>${opcoesClasse(it)}</select></label>
    <div class="meta"><span class="mono">cClassTrib ${c.c} · CST ${c.cst}</span><span>${esc(c.art)}${c.art.startsWith('Art') ? ' da LC 214/2025' : ''}</span><span>crédito a quem compra: ${c.cr ? 'sim' : 'não'}</span><span>origem: ${esc(it.origemClasse === 'nota' ? 'informada na nota' : sugAtiva ? sugAtiva.origem : it.classe === REGRA_GERAL ? 'regra geral' : 'escolha manual')}</span></div>
    ${sugAtiva?.condicao && it.confirmado ? `<p class="suave" style="font-size:13.5px">Condição a conferir: ${esc(sugAtiva.condicao)}</p>` : ''}
    ${modo === 'fora' ? '<p class="alerta">Este regime tem alíquota própria (fixa, uniforme ou monofásica). O app não calcula o valor: o item entra com a alíquota padrão só como referência.</p>' : ''}
    ${it.seletivo ? `<p class="alerta">Produto do grupo "${esc(it.seletivo.grupo)}" no Anexo XVII: sujeito ao Imposto Seletivo, que fica fora deste cálculo.${it.seletivo.nota ? ' ' + esc(it.seletivo.nota) : ''}</p>` : ''}
    ${sugestoes}
  </div>`;
}

function viewConferencia() {
  const total = todosItens().length, pend = pendentes();
  return `<section class="titulo">
    <h2>Confira o que a base encontrou</h2>
    <p>${total} ${total === 1 ? 'item' : 'itens'} em ${S.notas.length} ${S.notas.length === 1 ? 'nota' : 'notas'}. ${pend ? `<strong>${pend} ${pend === 1 ? 'pede' : 'pedem'} a sua confirmação.</strong> A base indica o caminho; as condições da lei, só você confere.` : 'Nenhum item pendente.'}</p>
  </section>
  ${pend ? `<label class="filtro"><input type="checkbox" id="so-pendentes" ${S.soPendentes ? 'checked' : ''}> Mostrar só os itens que pedem confirmação</label>` : ''}
  ${S.notas.map(n => {
    const itens = n.itens.filter(it => !S.soPendentes || !pend || !it.confirmado);
    if (!itens.length) return '';
    return `<article class="folha">
      <div class="cab"><strong>${esc(n.emitente.nome)}</strong><span class="suave">${esc(n.modelo)}${n.numero ? ' nº ' + esc(n.numero) : ''} · ${R(valorItens(n))}${n.exemplo ? ' · exemplo fictício' : ''}</span></div>
      ${itens.map(it => htmlItem(n, it)).join('')}
    </article>`;
  }).join('')}
  <div class="acoes fim">
    <button type="button" class="btn" data-acao="ir" data-passo="1">Voltar às notas</button>
    <button type="button" class="btn principal" data-acao="ir" data-passo="3">Ver o resultado</button>
  </div>`;
}

// ---------- etapa 3: resultado ----------
function abaAnos(t) {
  const max = Math.max(t.hoje.tributo, ...t.anos.map(a => a.tributo), 1);
  const w = v => (v / max * 100).toFixed(2) + '%';
  const linha = (rot, a, sel) => `<button type="button" class="ano" data-acao="ano" data-ano="${a.ano ?? ''}" aria-pressed="${sel}" ${a.ano ? '' : 'disabled style="cursor:default"'}>
      <span class="l"><b>${rot}</b><span class="num"><strong>${R(a.tributo)}</strong> <span class="suave">${pct(a.pct, 1)}</span></span></span>
      <span class="barra"><span class="c-ant" style="width:${w(a.antigos ?? a.tributo)}"></span><span class="c-cbs" style="width:${w(a.teste ? 0 : a.cbs ?? 0)}"></span><span class="c-ibs" style="width:${w(a.teste ? 0 : a.ibs ?? 0)}"></span></span>
    </button>`;
  const sel = t.anos.find(a => a.ano === S.anoSel) || t.anos.at(-1);
  const al = sel.aliq;
  return `<div class="legenda"><span><i class="c-ant"></i>Tributos atuais (ICMS, ISS, PIS, Cofins)</span><span><i class="c-cbs"></i>CBS</span><span><i class="c-ibs"></i>IBS</span></div>
  <div class="folha">
    ${linha('Hoje', { tributo: t.hoje.tributo, pct: t.hoje.pct })}
    ${t.anos.map(a => linha(a.ano, a, a.ano === sel.ano)).join('')}
  </div>
  <p class="suave" style="font-size:13.5px">Toque em um ano para ver a conta. O percentual é o tributo sobre o preço sem IBS e CBS. De 2027 em diante, CBS e IBS são cobrados por fora e somam ao valor da nota.</p>
  <div class="conta">
    <span class="rotulo">A conta de ${sel.ano}</span>
    <dl>
      <dt>Preço sem IBS e CBS</dt><dd>${R(sel.preco)}</dd>
      <dt>ICMS e ISS embutidos${al.fator < 1 && al.fator > 0 ? ` (reduzidos a ${Math.round(al.fator * 100)}% do que são hoje)` : al.fator === 0 ? ' (extintos)' : ''}</dt><dd>${R(sel.icmsIss)}</dd>
      <dt>PIS e Cofins embutidos${al.pisCofins ? '' : ' (extintos)'}</dt><dd>${R(sel.pisCofins)}</dd>
      <dt>Base do IBS e da CBS (preço menos os tributos embutidos)</dt><dd>${R(sel.base)}</dd>
      <dt>CBS, alíquota padrão de ${aliq(al.cbs)}${al.teste ? ' (teste)' : ''}</dt><dd>${R(sel.cbs)}</dd>
      <dt>IBS, alíquota padrão de ${aliq(al.ibs)}${al.teste ? ' (teste)' : ''}</dt><dd>${R(sel.ibs)}</dd>
      <dt class="total">Tributo total no ano</dt><dd class="total">${R(sel.tributo)}</dd>
      ${al.teste ? '' : `<dt>O comprador paga (preço + CBS + IBS)</dt><dd>${R(sel.total)}</dd><dt>Crédito que um comprador contribuinte recupera</dt><dd>${R(sel.credito)}</dd>`}
    </dl>
    ${al.teste ? '<span class="suave">Em 2026 a CBS e o IBS são destacados na nota em caráter de teste e compensados com o PIS/Cofins: não aumentam o que se paga.</span>' : '<span class="suave">Os valores de CBS e IBS já consideram a redução de cada item (alíquota zero, 60%, 30%...).</span>'}
  </div>`;
}

function abaPreco(t) {
  const col = (a, hoje) => `<tr class="${!hoje && a.ano === 2033 ? 'destaque' : ''}"><td>${hoje ? 'Hoje' : a.ano}</td>
    <td>${R(a.preco)}</td><td>${R(a.antigos)}</td><td>${R(a.novos)}</td><td>${R(a.total)}</td><td>${R(a.credito)}</td><td>${R(a.total - a.credito)}</td><td>${R(a.sobra)}</td></tr>`;
  const h = { preco: t.hoje.valor, antigos: t.hoje.tributo, novos: 0, total: t.hoje.valor, credito: 0, sobra: t.hoje.sobra };
  return `<p class="suave" style="max-width:65ch">${S.modo === 'mesmaSobra'
    ? 'Aqui o preço é recalculado ano a ano para a empresa ficar com o mesmo valor líquido de hoje (gross-up): sai o tributo embutido que foi extinto, entra o IBS e a CBS por fora.'
    : 'Aqui o preço cobrado antes de IBS e CBS fica igual ao da nota de hoje. À medida que os tributos embutidos caem, a sobra da empresa cresce e o comprador paga o IBS e a CBS por cima.'}</p>
  <div class="rolagem folha"><table>
    <thead><tr><th>Ano</th><th>Preço sem IBS/CBS</th><th>Tributos embutidos</th><th>CBS + IBS por fora</th><th>Comprador paga</th><th>Crédito do comprador</th><th>Custo do comprador contribuinte</th><th>Sobra da empresa</th></tr></thead>
    <tbody>${col(h, true)}${t.anos.map(a => col(a)).join('')}</tbody>
  </table></div>
  <p class="suave" style="font-size:13.5px">O crédito vale para comprador contribuinte no regime regular. Consumidor final, e em regra quem está no Simples sem optar pelo regime regular, arca com o valor da coluna "Comprador paga". Os créditos que o comprador já aproveita hoje (ICMS, PIS/Cofins) não estão descontados da linha "Hoje".</p>`;
}

function abaItens() {
  const linhas = detalharItens(S.notas, base, P, S.anoItens, S.modo, S.cenario);
  return `<div class="acoes"><label class="filtro">Comparar hoje com
    <select id="ano-itens" class="classe" style="width:auto">${P.anos.filter(a => a > 2026).map(a => `<option ${a === S.anoItens ? 'selected' : ''}>${a}</option>`).join('')}</select></label></div>
  <div class="rolagem folha"><table>
    <thead><tr><th>Item</th><th>Valor</th><th>Tributo hoje</th><th>Tributo em ${S.anoItens}</th><th>Diferença</th><th>CBS + IBS efetivos</th></tr></thead>
    <tbody>${linhas.map(({ item, classe, hoje, r }) => {
      const d = r.tributo - hoje;
      return `<tr><td><strong>${esc(item.descricao)}</strong><br><span class="suave" style="font-size:12.5px">${esc(classe.cst === '200' ? (classe.rc === 100 ? 'Alíquota zero' : 'Redução de ' + classe.rc + '%') : classe.t)} · <span class="mono">${classe.c}</span> · ${esc(classe.art)}</span></td>
      <td>${R(item.valor)}</td><td>${R(hoje)}</td><td>${R(r.tributo)}</td><td class="${d > 0.005 ? 'sobe' : d < -0.005 ? 'desce' : ''}">${d > 0 ? '+' : ''}${R(d)}</td><td>${aliq(r.pCbs + r.pIbs)}</td></tr>`;
    }).join('')}</tbody>
  </table></div>`;
}

function abaFundamentos(t) {
  const usadas = new Map();
  for (const { it } of todosItens()) {
    const u = usadas.get(it.classe) || { n: 0, valor: 0 };
    u.n++; u.valor += it.valor; usadas.set(it.classe, u);
  }
  const a27 = aliquotasDoAno(P, 2027, S.cenario), a33 = aliquotasDoAno(P, 2033, S.cenario);
  return `<div class="folha"><div class="corpo">
    <span class="rotulo">Classificações usadas nesta análise</span>
    <div>${[...usadas].map(([cod, u]) => {
      const c = base.classes.get(cod);
      return `<div class="fundamento"><strong>${esc(rotuloClasse(c))}</strong>
        <span class="meta suave" style="font-size:13.5px"><span class="mono">cClassTrib ${c.c} · CST ${c.cst}</span> · ${esc(c.art)}${c.art.startsWith('Art') ? ' da LC 214/2025' : ''} · redução CBS ${c.rc}% e IBS ${c.ri}% · crédito a quem compra: ${c.cr ? 'sim' : 'não'}</span>
        <span class="suave" style="font-size:13.5px">${u.n} ${u.n === 1 ? 'item' : 'itens'}, ${R(u.valor)}</span></div>`;
    }).join('')}</div>
  </div></div>
  <div class="folha"><div class="corpo">
    <span class="rotulo">Cenário de alíquotas</span>
    <div class="cenario">
      <label>CBS de referência (%)<input id="cen-cbs" inputmode="decimal" value="${String(S.cenario.cbsRef ?? P.cbsReferencia.valor).replace('.', ',')}"></label>
      <label>IBS cheio em 2033 (%)<input id="cen-ibs" inputmode="decimal" value="${String(S.cenario.ibsCheio ?? P.ibsCheio.valor).replace('.', ',')}"></label>
      <button type="button" class="btn pequeno" data-acao="cenario-padrao">Voltar ao padrão</button>
    </div>
    <p class="suave" style="font-size:13.5px">Com este cenário: CBS de ${aliq(a27.cbs)} e IBS de ${aliq(a27.ibs)} em 2027 e 2028; ${aliq(a33.cbs + a33.ibs)} somados em 2033.</p>
    <ul class="premissas">
      <li><strong>CBS:</strong> ${esc(P.cbsReferencia.situacao)}</li>
      <li><strong>IBS:</strong> ${esc(P.ibsCheio.situacao)}</li>
      <li>Base de cálculo: o IBS e a CBS não entram na própria base, e ICMS, ISS, PIS e Cofins ficam fora dela enquanto existirem (art. 12, § 2º, da LC 214/2025).</li>
      <li>2026: CBS de 0,9% e IBS de 0,1% em teste, compensados com PIS/Cofins. 2027 e 2028: PIS/Cofins extintos, CBS pela referência menos 0,1 ponto e IBS de 0,1%. 2029 a 2032: ICMS e ISS em 90%, 80%, 70% e 60% do que são hoje, com o IBS subindo na mesma proporção. 2033: ICMS e ISS extintos.</li>
      <li>"Tributo hoje" é o que a nota destaca de ICMS, ISS, PIS e Cofins. IPI, ICMS-ST e Imposto Seletivo ficam fora da comparação${t.hoje.ipi + t.hoje.st > 0 ? ` (nesta análise: ${R(t.hoje.ipi)} de IPI e ${R(t.hoje.st)} de ICMS-ST)` : ''}.</li>
      <li>A correspondência entre NCM e tratamento vem dos anexos da LC 214/2025 (texto consolidado com a LC 227/2026) e é feita pelo início do código. Descrição do produto, exceções e condições precisam ser conferidas.</li>
    </ul>
  </div></div>
  <div class="acoes">
    <button type="button" class="btn" data-acao="copiar">Copiar o resumo</button>
    <button type="button" class="btn" data-acao="csv">Baixar planilha (CSV)</button>
    <button type="button" class="btn" data-acao="imprimir">Imprimir ou salvar em PDF</button>
  </div>`;
}

function manchete(t) {
  const f = t.anos.at(-1);
  const p0 = t.hoje.pct, p33 = f.preco ? f.novos / f.preco : 0;
  const tudoCredito = f.novos > 0 && Math.abs(f.credito - f.novos) < 0.01;
  const ini = t.hoje.tributo > 0 ? `Hoje, <em>${pct(p0)}</em> de tributo embutido no preço.` : 'Hoje, esta nota não destaca tributo.';
  const fim = f.novos > 0
    ? ` Em 2033, <em>${pct(p33)}</em> cobrados por fora${tudoCredito ? ', que o comprador contribuinte recupera como crédito' : f.credito > 0 ? ', em parte recuperados como crédito pelo comprador contribuinte' : ''}.`
    : ' Em 2033, sem IBS nem CBS a pagar nestes itens.';
  return ini + fim;
}

function viewResultado() {
  const t = calcularTudo(S.notas, base, P, S.modo, S.cenario);
  const f = t.anos.at(-1), a27 = t.anos.find(a => a.ano === 2027);
  const pend = pendentes();
  const abas = [['anos', 'Ano a ano'], ['preco', 'Preço e sobra'], ['itens', 'Por item'], ['fund', 'Fundamentos']];
  const corpo = S.aba === 'anos' ? abaAnos(t) : S.aba === 'preco' ? abaPreco(t) : S.aba === 'itens' ? abaItens() : abaFundamentos(t);
  return `<section class="titulo">
    <span class="rotulo">O resultado de ${S.notas.length === 1 ? 'uma nota' : S.notas.length + ' notas'}${S.notas.some(n => n.exemplo) ? ' · exemplo fictício' : ''} · ${R(t.hoje.valor)}</span>
    <h2 class="manchete">${manchete(t)}</h2>
  </section>
  ${pend ? `<p class="alerta">${pend} ${pend === 1 ? 'item ainda pede' : 'itens ainda pedem'} confirmação e ${pend === 1 ? 'foi calculado' : 'foram calculados'} pela regra geral. <button type="button" class="btn link" data-acao="ir" data-passo="2">Conferir agora</button></p>` : ''}
  ${t.foraDoCalculo ? `<p class="alerta">${t.foraDoCalculo} ${t.foraDoCalculo === 1 ? 'item está' : 'itens estão'} em regime com alíquota própria e ${t.foraDoCalculo === 1 ? 'entra' : 'entram'} só como referência.</p>` : ''}
  <div class="folha tiles">
    <div class="tile"><span class="rotulo">Tributo na nota hoje</span><strong class="num">${R(t.hoje.tributo)}</strong><small>dentro dos ${R(t.hoje.valor)}</small></div>
    <div class="tile"><span class="rotulo">Tributo em 2033</span><strong class="num">${R(f.tributo)}</strong><small>somado ao preço; ${R(a27.tributo)} em 2027 e 2028</small></div>
    <div class="tile"><span class="rotulo">Sobra para a empresa em 2033</span><strong class="num">${R(f.sobra)}</strong><small>hoje: ${R(t.hoje.sobra)}</small></div>
  </div>
  <div class="acoes">
    <span class="rotulo">Base da conta</span>
    <div class="seg" role="group" aria-label="Base da conta">
      <button type="button" data-acao="modo" data-modo="mesmaNota" aria-pressed="${S.modo === 'mesmaNota'}">Mesmo preço da nota</button>
      <button type="button" data-acao="modo" data-modo="mesmaSobra" aria-pressed="${S.modo === 'mesmaSobra'}">Mesma sobra para a empresa</button>
    </div>
  </div>
  <div class="abas" role="tablist">${abas.map(([k, r]) => `<button type="button" role="tab" data-acao="aba" data-aba="${k}" aria-selected="${S.aba === k}">${r}</button>`).join('')}</div>
  ${corpo}
  <div class="acoes fim">
    <button type="button" class="btn" data-acao="ir" data-passo="2">Voltar à conferência</button>
    <button type="button" class="btn" data-acao="ir" data-passo="1">Trocar as notas</button>
  </div>`;
}

// ---------- saída: resumo e CSV ----------
function textoResumo() {
  const t = calcularTudo(S.notas, base, P, S.modo, S.cenario);
  const L = [];
  L.push(`NOTA A NOTA: resumo da análise (${S.modo === 'mesmaSobra' ? 'mesma sobra para a empresa' : 'mesmo preço da nota'})`);
  for (const n of S.notas) L.push(`- ${n.modelo}${n.numero ? ' nº ' + n.numero : ''}, ${n.emitente.nome} para ${n.destinatario.nome || 'destinatário não identificado'}: ${R(valorItens(n))}`);
  L.push('', `Hoje: ${R(t.hoje.tributo)} de tributo (${pct(t.hoje.pct)}) embutido em ${R(t.hoje.valor)}.`);
  for (const a of t.anos) L.push(`${a.ano}: tributo ${R(a.tributo)} (embutidos ${R(a.antigos)}; CBS + IBS ${R(a.novos)}); comprador paga ${R(a.total)}; crédito ${R(a.credito)}; sobra da empresa ${R(a.sobra)}.`);
  L.push('', 'Itens e classificação:');
  for (const { it } of todosItens()) {
    const c = base.classes.get(it.classe);
    L.push(`- ${it.descricao} (${it.ncm ? 'NCM ' + ncmFmt(it.ncm) : 'serviço'}), ${R(it.valor)}: cClassTrib ${c.c}, ${rotuloClasse(c)}, ${c.art}${it.confirmado ? '' : ' [pendente de confirmação]'}`);
  }
  const a27 = aliquotasDoAno(P, 2027, S.cenario), a33 = aliquotasDoAno(P, 2033, S.cenario);
  L.push('', `Cenário: CBS ${aliq(a27.cbs)} e IBS ${aliq(a27.ibs)} em 2027-2028; ${aliq(a33.cbs + a33.ibs)} somados em 2033 (hipótese para o IBS).`);
  L.push('Estimativa, não cálculo oficial. Classificações e condições legais sujeitas à conferência do responsável.');
  return L.join('\n');
}

function textoCsv() {
  const n2 = v => v.toFixed(2).replace('.', ',');
  const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const L = [['nota', 'emitente', 'item', 'descricao', 'ncm', 'cClassTrib', 'tratamento', 'artigo', 'valor', 'tributo_hoje', ...P.anos.flatMap(a => [`tributo_${a}`, `cbs_ibs_${a}`])].join(';')];
  for (const { n, it } of todosItens()) {
    const c = base.classes.get(it.classe);
    const porAno = P.anos.flatMap(a => {
      const r = detalharItens([{ ...n, itens: [it] }], base, P, a, S.modo, S.cenario)[0].r;
      return [n2(r.tributo), n2(r.novos)];
    });
    L.push([q(n.numero || n.modelo), q(n.emitente.nome), it.n, q(it.descricao), q(it.ncm), q(c.c), q(rotuloClasse(c)), q(c.art), n2(it.valor), n2(it.icms + it.iss + it.pis + it.cofins), ...porAno].join(';'));
  }
  return '﻿' + L.join('\r\n');
}

async function copiar(texto, ok) {
  try { await navigator.clipboard.writeText(texto); avisar(ok); }
  catch { avisar('Não consegui copiar aqui. Tente pelo navegador, fora do app.'); }
}

// ---------- render e eventos ----------
function render() {
  document.querySelectorAll('.passo').forEach(b => {
    const p = +b.dataset.passo;
    b.toggleAttribute('disabled', p > 1 && !S.notas.length);
    if (p === S.passo) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  $app.innerHTML = S.passo === 1 ? viewNotas() : S.passo === 2 ? viewConferencia() : viewResultado();
}
function ir(passo) {
  if (passo > 1 && !S.notas.length) return;
  S.passo = passo; render(); window.scrollTo({ top: 0 });
}
const acharItem = el => {
  const n = S.notas.find(x => x.id === el.dataset.nota);
  return n?.itens.find(i => String(i.n) === el.dataset.item);
};
const lerNumero = s => parseFloat(String(s || '').replace(/\./g, '').replace(',', '.')) || 0;

document.querySelector('.passos').addEventListener('click', e => {
  const b = e.target.closest('.passo');
  if (b && !b.disabled) ir(+b.dataset.passo);
});

$app.addEventListener('click', e => {
  const el = e.target.closest('[data-acao]');
  if (!el || el.tagName === 'SELECT') return;
  const a = el.dataset.acao;
  if (a === 'ir') ir(+el.dataset.passo);
  else if (a === 'exemplo') carregarExemplo(el.dataset.arquivo);
  else if (a === 'remover') { S.notas = S.notas.filter(n => n.id !== el.dataset.id); render(); }
  else if (a === 'mais-linha') document.getElementById('linhas').insertAdjacentHTML('beforeend', linhaManual());
  else if (a === 'aplicar' || a === 'manter') {
    const it = acharItem(el);
    if (!it) return;
    if (a === 'aplicar') { it.classe = el.dataset.classe; it.origemClasse = 'confirmada'; }
    it.confirmado = true;
    // Mesmo NCM em outros itens ainda pendentes: aplica a mesma decisão.
    let iguais = 0;
    for (const { it: o } of todosItens()) {
      if (o !== it && !o.confirmado && o.ncm && o.ncm === it.ncm) { o.classe = it.classe; o.origemClasse = it.origemClasse; o.confirmado = true; iguais++; }
    }
    render();
    if (iguais) avisar(`Decisão repetida em mais ${iguais} ${iguais === 1 ? 'item' : 'itens'} com o mesmo NCM.`);
  }
  else if (a === 'modo') { S.modo = el.dataset.modo; render(); }
  else if (a === 'aba') { S.aba = el.dataset.aba; render(); }
  else if (a === 'ano' && el.dataset.ano) { S.anoSel = +el.dataset.ano; render(); }
  else if (a === 'cenario-padrao') { S.cenario = {}; render(); }
  else if (a === 'copiar') copiar(textoResumo(), 'Resumo copiado.');
  else if (a === 'csv') {
    try {
      const url = URL.createObjectURL(new Blob([textoCsv()], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: 'nota-a-nota.csv' });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      avisar('Se o download não começar, use "Copiar o resumo".');
    } catch { copiar(textoCsv(), 'Planilha copiada. Cole no Excel ou no Google Sheets.'); }
  }
  else if (a === 'imprimir') { try { window.print(); } catch { avisar('Use o menu do navegador para imprimir.'); } }
});

$app.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'arquivos') { lerArquivos([...el.files]); return; }
  if (el.id === 'so-pendentes') { S.soPendentes = el.checked; render(); return; }
  if (el.id === 'ano-itens') { S.anoItens = +el.value; render(); return; }
  if (el.id === 'cen-cbs' || el.id === 'cen-ibs') {
    const v = lerNumero(el.value);
    if (v > 0 && v < 60) S.cenario[el.id === 'cen-cbs' ? 'cbsRef' : 'ibsCheio'] = v;
    render(); return;
  }
  if (el.dataset.acao === 'classe') {
    const it = acharItem(el);
    if (!it) return;
    if (el.value === '__todas__') it.mostrarTodas = true;
    else { it.classe = el.value; it.origemClasse = el.value === REGRA_GERAL ? 'regra geral' : 'confirmada'; it.confirmado = true; }
    render();
    document.getElementById(el.id)?.focus();
  }
});

$app.addEventListener('submit', e => {
  if (e.target.id !== 'form-manual') return;
  e.preventDefault();
  const f = e.target;
  const itens = [...f.querySelectorAll('.linha-item')].map(l => {
    const g = n => l.querySelector(`[name="${n}"]`).value;
    return { descricao: g('descricao'), tipo: g('tipo'), ncm: g('ncm'), valor: lerNumero(g('valor')), aliqIcms: lerNumero(g('aliqIcms')), aliqIss: lerNumero(g('aliqIss')), aliqPisCofins: lerNumero(g('aliqPisCofins')) };
  }).filter(i => i.valor > 0);
  if (!itens.length) { avisar('Informe o valor de pelo menos um item.'); return; }
  adicionarNota(notaManual({ emitente: f.emitente.value, destinatario: f.destinatario.value, itens }));
  render(); avisar('Nota adicionada.');
});

// arrastar e soltar
for (const ev of ['dragenter', 'dragover']) $app.addEventListener(ev, e => { const z = e.target.closest('#soltar'); if (z) { e.preventDefault(); z.classList.add('sobre'); } });
$app.addEventListener('dragleave', e => e.target.closest('#soltar')?.classList.remove('sobre'));
$app.addEventListener('drop', e => { const z = e.target.closest('#soltar'); if (z) { e.preventDefault(); z.classList.remove('sobre'); lerArquivos([...e.dataTransfer.files]); } });

// ---------- início ----------
(async () => {
  try {
    const [tabela, regras, params] = await Promise.all(['dados/cclasstrib.json', 'dados/ncm-tratamentos.json', 'dados/parametros.json'].map(u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.json(); })));
    base = prepararBase(tabela, regras); P = params;
    document.getElementById('base-info').textContent = `Base: ${tabela.classes.length} classificações da tabela oficial (cClassTrib), versão ${tabela.versaoBase} de ${dataFmt(tabela.dataBase)}, dos dados abertos da Calculadora da Reforma Tributária (Receita Federal). NCM por tratamento: ${regras.fonte}, conferido em ${dataFmt(regras.conferidoEm)}.`;
    await carregarExemplo('exemplos/nfe-atacado-ficticia.xml');
  } catch (e) {
    $app.innerHTML = `<p class="alerta erro">Não consegui carregar a base de dados (${esc(e.message)}). Abra o app por um servidor web (GitHub Pages ou "npm run servir"), não direto do arquivo.</p>`;
  }
})();
