# Homologação visual Fábula Ultima

Capturas geradas pelo harness `scripts/fu-visual-homologation.mjs` com Edge headless e o app Vite real. Os dados são fixtures locais de teste: Guardião de Latão com retrato, descrição longa e metadados Fultimator contendo `/spells` não mapeado; e Guardião sem imagem com descrição longa. O registro de origem permanece em `sourceMetadata.unmapped`, separado de `document.spells` normalizado, e ativa o aviso de revisão mecânica.

## Evidência

As imagens são capturas de viewport, e `metrics.json` registra largura do documento, colunas de estatísticas e grade do Editor.

- Viewer: [1366×768](./1366x768-viewer.png), [1920×1080](./1920x1080-viewer.png), [1024×768](./1024x768-viewer.png), [768×1024](./768x1024-viewer.png), [390×844](./390x844-viewer.png).
- Editor: [1366×768](./1366x768-editor.png), [1920×1080](./1920x1080-editor.png), [1024×768](./1024x768-editor.png), [768×1024](./768x1024-editor.png), [390×844](./390x844-editor.png).
- Casos adicionais: [Viewer equivalente a 200%](./1366x768-zoom-200-viewer.png), [Editor equivalente a 200%](./1366x768-zoom-200-editor.png), [sem imagem e descrição longa](./390x844-viewer-no-image-long-description.png), [aviso do feitiço importado para revisão](./1366x768-imported-spell-review-notice.png), [lightbox aberto em desktop](./1366x768-lightbox-open.png), [lightbox aberto em celular](./390x844-lightbox-open.png).

## Achado e correção

Na primeira inspeção, o ribbon principal mantinha 10 colunas em 390 px, comprimindo os rótulos e valores até ficarem sobrepostos. A regra de 4 colunas para celular estava perdendo para um seletor base mais específico. A folha local de Fábula Ultima agora aplica a mesma especificidade e reflow em quatro colunas no celular e cinco entre 600–1199 px; desktop mantém dez. As capturas atualizadas mostram células legíveis e nenhum overflow horizontal em qualquer viewport, incluindo 683 CSS px (equivalente responsivo a 200% em 1366 px).

O retrato e o lightbox foram capturados abertos em desktop e celular; sem retrato, o resumo e a descrição longa mantêm leitura e largura. O aviso para spell importado está visível na captura dedicada. No Editor, cabeçalho, campos e prévia ficam em duas colunas em desktop e uma coluna em larguras menores; a prévia preserva rolagem interna.

A revisão encontrou o texto do seletor nativo de arquivo cortado em 1024×768, apesar de não haver overflow da página. O campo “Imagem da ficha” agora ocupa a largura completa da seção de identidade; no viewport 1024×768, label e controle medem 889 px. A captura [1024×768 do Editor](./1024x768-editor.png) foi regenerada e inspecionada visualmente.

## Limitação

O caso de 200% usa viewport de 683×384 CSS px com DPR 2 para verificar o mesmo espaço responsivo efetivo de um monitor de 1366×768 a 200%; não altera o nível de zoom nativo do Edge. O retrato é um placeholder vetorial local, destinado a validar enquadramento, ampliação e reflow. O feitiço segue o formato importado preservado na fixture, sem importar uma biblioteca externa durante a homologação.

## Validação

`node scripts/fu-visual-homologation.mjs`: exit status 0; 16 capturas registradas em `metrics.json`, overflow horizontal falso em todos os casos. O Viewer usa 10 colunas em desktop, 5 entre 600–1199 px e 4 em 390 px. O Editor registra o campo de arquivo ocupando duas colunas no breakpoint 1024 px. Os registros de estado confirmam o aviso `/spells` e lightbox aberto em 1366×768 e 390×844. `vitest run systems/fabula_ultima/tests/ui-baseline.test.tsx`: exit status 0, 1 arquivo e 9 testes aprovados, incluindo interação de lightbox, foco e teclado.
