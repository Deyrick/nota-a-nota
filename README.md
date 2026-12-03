# Nota a Nota

Leitura de notas fiscais na reforma tributária do consumo. Você envia o XML de uma ou de várias notas e o app mostra, item a item, como cada produto ou serviço é tratado pelo IBS e pela CBS e quanto de tributo a mesma nota carrega de 2026 a 2033.

Feito para a Letícia. Roda inteiro no navegador: nenhuma nota sai do computador de quem usa.

## O que ele faz

1. **Notas.** Lê XML de NF-e, NFC-e e NFS-e de padrão nacional (vários arquivos de uma vez). Também aceita nota digitada à mão e traz dois exemplos fictícios.
2. **Conferência.** Para cada item, procura o NCM nos anexos da LC 214/2025 e indica o tratamento possível (alíquota zero, redução de 60%, 30%...), com o cClassTrib, o CST e o artigo da lei. Quem confirma é a pessoa: a base indica o caminho, as condições da lei são conferidas por quem assina. Se a nota já traz o grupo `IBSCBS`, o cClassTrib informado é respeitado.
3. **Resultado.** Tributo ano a ano (2026 a 2033), preço e sobra da empresa, comparação por item e os fundamentos usados. Duas leituras: mantendo o preço da nota ou mantendo a sobra da empresa (gross-up). Dá para copiar o resumo, baixar CSV e imprimir.

### Recursos

- **Sugestões em dois níveis.** Tratamentos que dependem do uso do produto (insumo agropecuário, Anexo IX) ficam recolhidos quando o item tem outro caminho mais provável.
- **Decisões lembradas.** O que você confirma para um NCM ou serviço fica guardado no navegador e é reaplicado nas próximas notas. Dá para esquecer tudo na tela de conferência.
- **Conferência do destaque.** Se a nota já traz IBS e CBS (grupo `IBSCBS`), o app confere se o cClassTrib bate com o NCM, se o CST corresponde e se base e valores fecham.
- **Simples Nacional pela tabela da lei.** Para emitente do Simples, informe o anexo e a receita bruta dos últimos 12 meses (RBT12). A alíquota efetiva e a parte de cada tributo saem dos Anexos I a V da LC 123, na redação dos Anexos XVIII a XXII da LC 214, que trazem a partilha de cada ano até 2033.
- **Crédito pelas notas de compra.** Marque as notas de entrada como "Compra" e veja, na aba Preço e sobra, o IBS/CBS a recolher: débito das vendas menos crédito das compras, item a item.
- **Consolidado.** Envie as notas de um período e veja o total por produto, cliente, tratamento ou nota.
- **Relatório em PDF.** O botão "Salvar relatório em PDF", no topo do resultado, abre a janela de impressão do navegador; em Destino, escolha "Salvar como PDF".
- **Salvar e reabrir a análise.** "Salvar análise para continuar depois" baixa um arquivo `.json` com as notas, as classificações e o cenário. Para retomar, envie esse arquivo na primeira etapa.
- **Simples: DAS ou regime regular.** No cartão da nota, escolha se o IBS e a CBS ficam dentro do DAS ou são apurados pelo regime regular (art. 41, § 3º, da LC 214/2025). A aba Preço e sobra compara os dois caminhos.
- **Devoluções.** Nota de devolução (finalidade 4) entra abatendo do total.
- **Atualização automática.** Toda segunda-feira uma rotina do GitHub baixa a tabela oficial e a alíquota da CBS; se algo mudar, refaz a conferência com a calculadora da Receita, roda os testes e publica.
- **Serviços pela NBS.** Usa as listas de NBS da base oficial.

## Como rodar

Não tem etapa de build nem dependências.

```bash
npm run servir      # abre em http://localhost:8080
npm test            # testes do leitor de notas e do motor de cálculo
```

O app precisa ser aberto por um servidor web (os dados são carregados com `fetch`); abrir o `index.html` direto do disco não funciona.

## Publicar no GitHub Pages

1. Crie o repositório no GitHub e envie estes arquivos (`git init`, `git add .`, `git commit`, `git push`).
2. No repositório: **Settings → Pages → Deploy from a branch → main / (root)**.
3. Em um ou dois minutos o app fica em `https://SEU-USUARIO.github.io/NOME-DO-REPO/`.

## De onde vêm os dados

| Arquivo | Conteúdo | Fonte |
| --- | --- | --- |
| `dados/cclasstrib.json` | As 170 classificações tributárias (cClassTrib), com redução, crédito e artigo | Dados abertos da Calculadora da Reforma Tributária do Consumo, da Receita Federal (base V0074, de 26/11/2026) |
| `dados/ncm-tratamentos.json` | NCM por tratamento: Anexos I, IV a IX, XII, XIII, XV e XVII, e arts. 133, 146 e 147 | LC 214/2025, texto consolidado com a LC 227/2026, conferido em 03/12/2026 |
| `dados/nbs-tratamentos.json` | NBS aceitas pelas 6 classificações com lista fechada (educação, saúde, insumos agropecuários, cultura, soberania e segurança cibernética) | Dados abertos da Calculadora da Receita, consultados em 03/12/2026 |
| `dados/simples.json` | Tabelas do Simples Nacional (alíquotas, parcela a deduzir e partilha por faixa) de 2026 a 2033 | Anexos XVIII a XXII da LC 214/2025, páginas do Senado Federal |
| `dados/parametros.json` | Alíquotas e cronograma da transição | LC 214/2025, EC 132/2023 e alíquota de referência da CBS publicada na calculadora da Receita |

Para atualizar a tabela oficial e a alíquota da CBS:

```bash
npm run atualizar-base
```

São quatro requisições à API da Receita. Não rode em laço: o serviço bloqueia rajadas de consultas.

## Conferido com a calculadora da Receita

O motor foi comparado com a Calculadora da Reforma Tributária do Consumo (serviço oficial `regime-geral`), item a item e em centavos, para as três notas de exemplo e os oito anos: 120 comparações, nenhuma divergência (03/12/2026). As respostas oficiais ficam gravadas em `testes/receita-conferencia.json` e os testes automatizados refazem a comparação.

```bash
node scripts/conferir-com-receita.mjs minha-nota.xml   # confere qualquer XML
```

O arredondamento segue o da calculadora: CBS, IBS estadual e IBS municipal arredondados por item.

Três coisas a saber:

- **O app não chama a calculadora ao vivo.** O serviço da Receita não libera chamadas vindas de páginas da web (CORS), então a conferência é feita por este script, fora do navegador.
- **De 2027 em diante a própria calculadora pede as alíquotas.** Ela exige que quem consulta informe CBS, IBS estadual e IBS municipal, porque cada ente fixa a sua. Para 2027 e 2028 os números são os oficiais de referência; de 2029 em diante não existe alíquota oficial de IBS, e o app usa o cenário informado na aba Fundamentos.
- **Itens com Imposto Seletivo ficam fora da conferência**, porque a calculadora exige os dados do IS, que o app não calcula.

As regras de NCM também foram testadas no validador oficial (`ncm-aplicavel`): um NCM por prefixo de cada regra e de cada exceção. O resultado está em `dados/ncm-tratamentos.json`, no campo `validacaoReceita`.

## Como a conta é feita

- IBS e CBS são cobrados por fora e não entram na própria base. ICMS, ISS, PIS e Cofins ficam fora da base enquanto existirem (art. 12, § 2º, da LC 214/2025).
- **2026:** CBS de 0,9% e IBS de 0,1% em teste, compensados com PIS/Cofins. Não aumentam o que se paga.
- **2027 e 2028:** PIS e Cofins extintos. CBS pela alíquota de referência menos 0,1 ponto; IBS de 0,1%.
- **2029 a 2032:** ICMS e ISS em 90%, 80%, 70% e 60% do que são hoje; o IBS sobe na mesma proporção.
- **2033:** ICMS e ISS extintos; IBS e CBS cheios.

"Tributo hoje" é o ICMS, o ISS, o PIS e a Cofins destacados na nota.

## Limites que você precisa conhecer

- **É estimativa, não cálculo oficial nem parecer.**
- A alíquota de referência da CBS (11,3%) foi calculada pelo TCU e está na calculadora da Receita, mas o Senado ainda precisa fixá-la por resolução (prazo: 15/12/2026). Depois disso, rode `npm run atualizar-base`.
- **Não existe ainda alíquota de referência do IBS para 2029 em diante.** O padrão do app fecha CBS + IBS em 26,5% em 2033 (IBS de 15,2%). É uma hipótese, ajustável na aba Fundamentos.
- A correspondência NCM → tratamento é feita pelo início do código, como no texto da lei. Vários tratamentos dependem do produto exato ou de condições (registro na Anvisa, destinação, tipo de comprador). Por isso o app nunca aplica desconto sozinho.
- Os anexos de dispositivos médicos e de acessibilidade listam produtos específicos dentro de NCMs genéricos: o app só avisa que pode haver tratamento.
- Fora do cálculo: Imposto Seletivo (o app só sinaliza o produto), IPI, ICMS-ST, regimes com alíquota própria (combustíveis, serviços financeiros, planos de saúde, imóveis...) e a apuração do Simples Nacional. Para emitente do Simples, a simulação mostra como ficaria no regime regular.
- Serviços: na base oficial, só 6 classificações com redução têm lista fechada de NBS. As outras (profissões regulamentadas, hotelaria, transporte, imóveis...) aceitam qualquer NBS e dependem de quem presta o serviço, então o app as oferece na lista para escolha, sem sugerir sozinho. Para advocacia, contabilidade, engenharia, administração e economia há sugestão pelo código de tributação nacional.
- Simples Nacional: a opção pelo regime regular é simulada para todos os anos de 2027 em diante (na prática ela é semestral). O cálculo não trata receitas segregadas (substituição tributária, monofásicos, exportação) nem o fator R.
- Devolução: o app abate os valores da própria nota de devolução; não procura a nota original.
- Crédito das compras: vale o que estiver nas notas de compra enviadas e na classificação conferida de cada item. Compra de fornecedor do Simples só entra com o anexo e a receita dele informados.
- `npm run atualizar-base` não atualiza as listas de NBS nem as de NCM.
- NFS-e fora do padrão nacional (layouts municipais antigos) não são lidas: use a nota digitada.

## Estrutura

```
index.html            página única
css/estilo.css        estilos
js/xml.js             leitor de XML sem dependências
js/nota.js            NF-e, NFC-e, NFS-e nacional e nota digitada
js/classificacao.js   sugestão de tratamento por NCM
js/calculo.js         motor da transição 2026-2033
js/app.js             telas
dados/                base oficial e parâmetros
exemplos/             três notas fictícias
scripts/              atualização da base
testes/               testes automatizados
```
