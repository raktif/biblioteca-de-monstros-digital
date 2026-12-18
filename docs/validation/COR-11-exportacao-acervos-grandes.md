# COR-11: exportação de acervos grandes

## Comportamento

O acervo local não tem o limite de 10.000 fichas do formato de pacote. A exportação consulta referências de fichas em páginas e lê cada ficha individualmente, descartando os dados de imagem temporários após estimar/buildar cada item.

Bibliotecas exportadas em mais de um ZIP geram partes independentes no formato Portable v2. Cada parte contém `library.json`, manifesto, imagens necessárias e suas fichas; o nome da biblioteca em `library.json` recebe ` (Parte i de N)`. Os nomes de arquivo são determinísticos (`.parte-00001-de-00010.library.zip`), permitindo repetir a exportação e substituir/recriar uma parte.

O importador valida cada ZIP como biblioteca independente. Para acervos particionados, importe uma parte por operação e mantenha cada biblioteca criada; se uma operação falhar, recomece pelas partes ainda não importadas. As partes já importadas continuam válidas e não dependem das demais. A seleção em lote do wizard continua disponível para conjuntos menores. Não selecione todas as partes de um acervo grande de uma só vez, pois cada arquivo é preparado em memória pelo fluxo atual do wizard.

Exportação grava uma parte por vez. Cancelar interrompe entre partes ou durante a preparação da parte corrente; arquivos concluídos permanecem válidos e o relatório lista o que foi salvo. Em falha posterior, `LibraryExportError` informa as partes salvas e recomenda reexportar para recriar os nomes determinísticos.

O sinal de cancelamento também chega à coleta de referências: o adapter Tauri o checa antes e depois de cada chamada paginada, e o adapter browser antes/depois da leitura do armazenamento e ao concluir o percurso. Cancelar uma página Tauri impede a chamada da página seguinte.

## Limites e uso de memória

Os limites de segurança do importador/exportador permanecem: 10.000 fichas, 2 GiB comprimidos e 4 GiB descompactados por ZIP de biblioteca. Também continuam aplicáveis limites menores de manifesto, entrada individual, quantidade de entradas, imagens e razão de compressão.

O exportador limita cada parte a 64 MiB descompactados estimados e usa orçamento de manifesto de 75% do limite de 1 MiB para absorver diferenças de serialização. O manifesto é frequentemente o primeiro limite atingido: por isso um acervo sem imagens pode ser dividido antes de chegar a 10.000 fichas por parte. O tamanho real de cada ZIP é validado contra os limites rígidos; estimativa excedida ou ZIP inválido impede que aquela parte seja salva.

O planejamento usa uma consulta própria de referências. No Tauri, `monster_export_reference_page` seleciona e pagina diretamente no SQLite somente ID, nome, status, datas e rowVersion, sem imagem, facetas, favorito ou projeção de busca. No adapter browser, o JSON de armazenamento é lido uma vez e cada registro elegível gera uma referência curta; não são criados summaries nem projeções e o resultado não inclui a imagem. Como a persistência browser guarda imagens junto dos documentos em um JSON único, esse parse inicial ainda precisa ler a string de armazenamento local; ele não envia thumbnails pela ponte Tauri nem repete a leitura por página.

O formato Portable v2 exige verificar o ZIP produzido, incluindo reabertura e comparação de arquivos. Isso cria cópias temporárias de buffers durante a compactação e validação. A instrumentação reporta tempo decorrido, bytes estimados/salvos e heap máximo observado quando o runtime expõe `performance.memory`; o valor de heap pode ser indisponível e não equivale à memória RSS do processo. A referência operacional é manter partes muito abaixo dos limites de esquema, sem alegar garantia para dispositivos com pouca memória.

## Benchmark sintético

Medição em 08/12/2026, Windows, Node v26.13.1, Vitest, registros sem imagens e payload pequeno sintético. O tempo soma as chamadas `generator.next()` (preflight, ZIP, validação de saída e reabertura) e exclui a inspeção do importador. Cada parte é inspecionada sequencialmente e seu plano é descartado antes de pedir a próxima parte. RSS/heap são amostras do processo antes da exportação e depois das inspeções, não picos; os casos rodam no mesmo processo, portanto os valores depois carregam alocação/GC das execuções anteriores. Os valores servem como referência observada, sem limiar de desempenho.

| Fichas | Partes | ZIPs por parte | Total ZIP | Geração | RSS antes → depois | Heap antes → depois |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 100 | 1 | 39.412 B | 39.412 B | 106 ms | 67,6 → 94,0 MB | 14,2 → 19,4 MB |
| 1.000 | 1 | 386.642 B | 386.642 B | 681 ms | 94,7 → 111,3 MB | 20,0 → 26,9 MB |
| 10.000 | 10 | 395.942; 396.178; 396.158; 396.543; 396.477; 396.594; 396.586; 396.651; 396.498; 303.876 B | 3.871.503 B | 6.937 ms | 111,6 → 226,3 MB | 31,1 → 47,2 MB |
| 10.001 | 10 | 395.943; 396.178; 396.158; 396.542; 396.475; 396.592; 396.584; 396.651; 396.496; 304.258 B | 3.871.877 B | 5.275 ms | 226,3 → 232,1 MB | 51,5 → 47,6 MB |

Cada arquivo foi inspecionado pelo importador e reconhecido como pacote de biblioteca com a quantidade esperada de fichas. O benchmark sintético está em `tests/unit/package-export-parts.test.ts`; execute com `pnpm exec vitest run tests/unit/package-export-parts.test.ts` para medir novamente. Os testes não impõem tempo ou RSS mínimos/máximos.

## Custo da consulta de referências no browser

Medição sintética em 08/12/2026, no mesmo ambiente. Cada caso alimenta o adapter browser real por `localStorage`, incluindo um campo de imagem em cada registro; mede somente `listMonsterExportReferences`. A asserção verifica uma leitura da coleção para qualquer escala, zero chamadas a `module.project`, seleção correta e saída de metadados sem `imageDataUrl`.

| Registros | Referências | Leituras do armazenamento | Tempo observado |
| ---: | ---: | ---: | ---: |
| 100 | 100 | 1 | 1 ms |
| 1.000 | 1.000 | 1 | 5 ms |
| 10.000 | 10.000 | 1 | 43 ms |
| 10.001 | 10.001 | 1 | 44 ms |

O teste fica em `tests/unit/monster-export-references.test.ts`. Também confirma que o adapter Tauri solicita páginas de 100 referências e preserva somente os campos de metadados. O teste Rust exercita a consulta SQLite real em duas páginas e valida o contrato serializado somente com metadados.
