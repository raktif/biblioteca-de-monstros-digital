# ADR-MULTI-003: Persistência e projeções genéricas

## Status

Aceito e implementado na Fase 9.

## Contexto

A prova da Fase 9 revelou que create, update e importação escreviam dados em tabelas de perfil legadas e que operações de domínio consultavam o registry global. Isso impedia persistir um documento válido de sistema sem profiles.

## Decisão

- monsters.document_json é a fonte canônica de verdade para o documento completo do sistema.
- monster_index e monster_facets são as únicas projeções genéricas obrigatórias do monstro.
- A aplicação persiste somente metadados comuns e a projeção contratual secondary_label, search_text e facets; campos específicos permanecem no documento e são interpretados pelo módulo.
- monster_profiles, profile_climates, profile_terrains e profile_activity_periods são legado congelado e write-frozen. As tabelas permanecem fisicamente no banco nesta fase; não há migration destrutiva. Linhas antigas podem permanecer e a exclusão definitiva do monstro continua respeitando ON DELETE CASCADE.
- O núcleo não exige nem persiste profiles.
- SystemRegistry é dependência injetada em AppState. O registry global gerado de produção é resolvido somente em AppState::new() no composition root.
- Inicialização, validação, operações de domínio, persistência, importação portátil, backfill e retry usam o registry do estado.
- A Fase 9 é o teste de prova dessa decisão: um módulo de teste sem profiles deve atravessar os mesmos serviços e tabelas SQLite usados em produção.

## Consequências

- Sistemas podem fornecer documentos com estruturas específicas distintas sem mudanças no núcleo.
- Novos dados de sistemas são recuperáveis a partir de monsters.document_json e podem alimentar projeções genéricas implementadas pelo módulo.
- As tabelas legadas não recebem novos dados e só poderão ser removidas por migration explicitamente aprovada.
- Testes podem injetar um registry isolado sem alterar o registry distribuído.
