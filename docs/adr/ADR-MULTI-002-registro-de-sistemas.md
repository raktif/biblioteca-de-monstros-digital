# ADR-MULTI-002: Registro gerado a partir dos manifests

## Status

Aceito e implementado na Fase 1.

## Contexto

Uma lista manual de códigos em frontend, Rust, SQL ou scripts de geração faria a adição de sistemas depender de mudanças no núcleo.

## Decisão

`systems/<code>/system.json` é a fonte de verdade dos metadados dos módulos. O gerador web descobre e valida os manifests, verifica os módulos, schemas e fixtures declarados, ordena por código e produz descritores síncronos e loaders `import()` estáticos em `src/generated/system-registry.ts`.

O manifest declara explicitamente os caminhos de schemas suportados e a fixture válida. Schemas v1 legados continuam nos caminhos canônicos atuais; não são copiados para os módulos. Novos schemas ficam dentro do módulo que os publica.

O registry Rust é gerado por `build.rs` a partir dos mesmos manifests e disponibiliza descritores e schemas. Nesta fase, o trait nativo contém apenas essas capacidades; validação semântica, migração e projeção são implementadas na Fase 4.

O host deve criar e fornecer `initial` ao Editor quando inicia uma criação. O campo permanece opcional para módulos que suportem defaults próprios.

Enquanto a especificação normativa de portabilidade v2 não existir, os manifests declaram leitura e escrita no formato v1.

## Consequências

- `systems:generate` atualiza o artefato web e `systems:check` detecta saída ausente ou desatualizada.
- `schemas:check` inclui a verificação do registry.
- A build nativa refaz o registro quando manifests, schemas ou arquivos nativos mudam.
- A árvore de fixtures de teste pode ser fornecida a um gerador isolado; somente `systems/` é descoberta na build de produção.

## Complemento da Fase 3

Os geradores de tipos e validadores estruturais descobrem schemas pelos manifests e escrevem os artefatos em `systems/<code>/web/generated/`. Os schemas v1 publicados permanecem nos caminhos canônicos originais e passam por uma verificação estrutural dos campos comuns, sem alteração dos arquivos.

A Fase 3 não conclui a remoção de todas as referências globais a sistemas que ainda existem no código legado. A validação e os tipos administrativos remanescentes serão desacoplados na Fase 8, quando ocorrer a relocação física completa. Os dispatchers de leitura portátil v1 permanecem como allowlist temporária de compatibilidade até a migração de portabilidade definida na Fase 7.

## Referências

- Especificação arquitetural multi-sistemas v1.1, seções 6–9 e Fase 1.
- Resposta oficial às dúvidas, decisões 2 e 3.
- Respostas complementares às dúvidas, decisões 1 e 4.
