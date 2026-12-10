# Homologacao de impressao FU

O harness `scripts/fu-print-homologation.mjs` abre o Viewer no Edge headless, emula `@media print` e exporta a mesma ficha longa em papel A4 e Carta, ambos em retrato.

## Evidencias

- [Ficha longa A4](./fu-long-sheet-a4.pdf): 3 paginas; o PDF contem um objeto de imagem do retrato local.
- [Ficha longa Carta](./fu-long-sheet-letter.pdf): 3 paginas; o PDF contem um objeto de imagem do retrato local.
- `metrics.json` confirma 5.240 caracteres de descricao, ocorrencias do marcador contadas uma vez no texto impresso, resumo do cabecalho oculto e secao Descricao visivel. Confirma tambem o retrato carregado e renderizado, o disclosure tecnico aberto no evento `beforeprint`, referencias e dados preservados disponiveis, acoes administrativas ocultas e dialogo estatico para imprimir.

## Limites

O teste usa `Page.printToPDF` do Edge com papel e orientacao explicitos. A caixa nativa de impressao e a selecao de impressora fisica nao sao automatizadas; no uso normal, a pessoa escolhe Salvar como PDF ou uma impressora e o papel no dialogo.
