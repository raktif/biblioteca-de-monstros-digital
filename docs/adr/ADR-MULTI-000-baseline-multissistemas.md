# ADR-MULTI-000: Baseline de regressão e escopo multi-sistemas

## Status

Aceito para a Fase 0.

## Contexto

A refatoração multi-sistemas precisa preservar o comportamento funcional existente de AD&D 2ª Edição (`add2e`) e Shadowlords Mini System 3E (`shadowlords3e`). A revisão arquitetural v1.1 identifica como baseline a árvore que contém favoritos, filtro de favoritos, detalhe de variantes Shadowlords e preferência persistida de tema.

## Decisão

O baseline canônico para comparação e regressão é `main` no commit `594916bf44cb9845788f370d8ab7459e1aa9b2dd`, com árvore `57da5eacae1f8a69d9ab5635815a85df093133be`.

Para rastreabilidade, a implementação funcional de `new_features` está no commit `1f6275b551e0173b5002ab031eb76b9e3d2e1375`; ela foi incorporada ao baseline canônico.

Antes de qualquer mudança arquitetural, a Fase 0 estabelece testes de regressão para:

- criação, edição e listagem de monstros dos dois sistemas;
- importação e exportação dos quatro pacotes portáteis v1 de referência;
- filtros de terreno, período de atividade e favoritos;
- favoritos em lista, grade e ficha, incluindo remoção e persistência;
- preferência persistida de tema e visualização lista/grade;
- detalhe de variante Shadowlords e omissão de campos comuns;
- acessibilidade básica e ciclo dos diálogos;
- migração SQLite `0001`–`0003` com dados de AD&D e Shadowlords.

Os schemas v1 publicados e os pacotes ZIP de referência permanecem fixtures contratuais imutáveis.

## Consequências

- Testes existentes que não passam no baseline devem ser diagnosticados antes de iniciar a Fase 1.
- Divergências entre teste e comportamento são registradas; ajustes de expectativas não podem ocultar regressões funcionais.
- Esta decisão registra o baseline e o escopo; não antecipa decisões das fases seguintes.

## Referências

- `Especificacao_Arquitetural_Multi_Sistemas_BMD_v1.1.md`, seções 22, 24 e 25.
- `Resposta_Agente_Duvidas_Arquitetura_Multissistemas_BMD.md`, decisões 4 e 10.
