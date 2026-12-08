# Guia de inclusão de um módulo de sistema

Este documento é um checklist para preparar um módulo de sistema em uma atividade futura. Ele descreve o contrato que existe hoje no repositório e usa somente `add2e` e `shadowlords3e` como referências. Não crie módulo piloto nem copie exemplos deste guia como schema ou fixture executável.

O limite arquitetural é manter a mudança no diretório `systems/<code>/`, em seus testes e nos artefatos gerados pelos comandos existentes. Não edite o núcleo, o host, os dispatchers globais, o schema comum, SQL ou migrations para acomodar um módulo. Se o sistema depender de uma capacidade que as interfaces atuais não oferecem, interrompa a implementação e proponha uma alteração arquitetural separada, com seu próprio escopo e validação.

## Checklist de preparação e inclusão

### 1. Definir o código, o manifest, os caminhos e as capacidades

- [ ] Escolher um código estável, único, com 2 a 32 caracteres, iniciado por letra minúscula e contendo somente letras minúsculas, números, `_` ou `-`. O diretório precisa ter o mesmo nome: `systems/<code>/`.
- [ ] Criar `systems/<code>/system.json` com `manifestVersion: 1`, `code`, `displayName`, `moduleVersion` semver e a seção `monster` (`schemaKey`, versões atual e suportadas, contratos por versão).
- [ ] Declarar `portable.readFormatVersions`, `portable.writeFormatVersion` e os contratos das versões que o módulo implementa. A versão de escrita também precisa estar entre as versões de leitura.
- [ ] Declarar `fixtures.validMonster` apontando para um JSON válido do módulo.
- [ ] Usar caminhos relativos no manifest. Os geradores resolvem os caminhos dentro da raiz do repositório e rejeitam caminhos absolutos ou que escapem dela. Não use links simbólicos para contornar esse limite.
- [ ] Tratar como capacidades disponíveis as versões de schema e formatos portátil declarados, as facetas fornecidas ao módulo web e as operações definidas pelas interfaces existentes. O manifest atual não tem uma propriedade genérica `capabilities`; não invente uma propriedade sem suporte nos geradores/contratos.

Referências: `systems/add2e/system.json`, `systems/shadowlords3e/system.json`, `scripts/generate-system-registry.mjs` e `src/core/systems/system-module.ts`.

### 2. Definir e versionar o schema do documento de domínio

- [ ] Atribuir um `schemaKey` exclusivo ao sistema e registrar uma versão para cada schema que continuará suportada. `currentSchemaVersion` deve estar na lista `supportedSchemaVersions`.
- [ ] Declarar exatamente um contrato em `monster.contracts` para cada versão suportada. Não reutilize a mesma chave de schema de outro módulo.
- [ ] Para schemas legados v1 nos caminhos canônicos existentes, preserve os caminhos compartilhados publicados. Para uma nova versão, mantenha o schema junto ao módulo que a publica, conforme a decisão de arquitetura vigente.
- [ ] Descrever no schema o documento completo do sistema, incluindo campos comuns exigidos pelo contrato. Dados específicos ficam no documento e não devem depender de tabelas de perfil legadas.
- [ ] Conferir a evolução de versão e compatibilidade em `docs/adr/ADR-MULTI-004-evolucao-schema-monstros.md` antes de alterar um schema já publicado.

`monsters.document_json` é a fonte canônica do documento persistido. `monster_index` e `monster_facets` são projeções genéricas. As tabelas `monster_profiles`, `profile_climates`, `profile_terrains` e `profile_activity_periods` são legado congelado e write-frozen; o módulo novo não deve gravar nem ler seu conteúdo como fonte de verdade. Veja `docs/adr/ADR-MULTI-003-persistencia-projecoes-genericas.md`.

### 3. Declarar contratos de portabilidade por formato e versão de domínio

- [ ] Decidir explicitamente quais versões portáteis o módulo lê e qual escreve. Os módulos atuais leem v1 e v2, e escrevem v2; preserve compatibilidade quando houver conteúdo publicado.
- [ ] Manter o contrato portátil separado do schema do documento persistido. A mudança de schema de domínio não implica, por si só, uma nova versão do formato portátil.
- [ ] Para cada combinação de formato portátil v2 e `schemaVersion` suportada, declarar em `portable.contracts` o schema correspondente. O caminho atual de referência é `systems/<code>/contracts/portable/v2/monster-data-v<schemaVersion>.schema.json`.
- [ ] Tratar os schemas comuns e o envelope v2 como contrato compartilhado: o codec do módulo fornece os dados do sistema, enquanto os campos comuns do pacote são validados pelas interfaces portáteis existentes.
- [ ] Se o módulo importar formato v1, declarar o contrato v1 aplicável e implementar o mapeamento de compatibilidade. Não anuncie leitura ou escrita que o codec não execute.
- [ ] Não altere `schemas/portable/v1/` ou `schemas/portable/v2/` para contornar incompatibilidade específica do módulo; primeiro determine se a necessidade pertence ao contrato comum ou ao mapper do sistema.

Valide a combinação de schema de domínio, contrato portátil e manifesto com `pnpm systems:check`, `pnpm schemas:check` e `pnpm portable:check`.

### 4. Implementar a interface web dentro do módulo

- [ ] Implementar `systems/<code>/web/index.ts` e exportar o `systemModule` compatível com `RpgSystemModule`.
- [ ] Fornecer `descriptor`, `createDraft`, `validateDocument`, `migrateDocument`, `project`, `facets`, `portable`, `Editor` e `Viewer`, conforme `src/core/systems/system-module.ts`.
- [ ] Importar o descriptor gerado localmente, pelo caminho `./system-descriptor.generated`. Não importar `systemDescriptors` nem criar lista manual/global para o módulo descobrir seu próprio descriptor.
- [ ] Implementar projeção determinística de `secondaryLabel`, `searchText` e `facets`, sem persistir informações próprias do sistema em estruturas globais.
- [ ] Declarar facetas com valores técnicos estáveis e rótulos de apresentação no módulo. Não exigir alterações no navegador genérico para renderizar facetas existentes na interface.
- [ ] Implementar o codec portátil em funções do módulo; não espalhar `systemCode` em switches centrais nem colocar lógica específica de domínio no host.

O gerador encontra os módulos pelo manifest e cria os imports estáticos do registry em `src/generated/system-registry.ts`. Não edite esse arquivo nem os descriptors gerados manualmente.

### 5. Implementar o contrato nativo Rust e registrar pelo gerador

- [ ] Implementar `systems/<code>/native/mod.rs` e os arquivos nativos locais necessários.
- [ ] Exportar a instância que o registry gerado referencia: `pub static MODULE: <TipoDoModulo> = <TipoDoModulo>;` (seguindo os módulos atuais). O `build.rs` gera `&native_module_{index}::MODULE` para cada manifest descoberto.
- [ ] Implementar `MonsterSystemModule`: `descriptor`, `schema_json`, `validate_semantics`, `migrate_document` e `project`, seguindo `src-tauri/src/systems/mod.rs`.
- [ ] Manter validação semântica e projeção nativa alinhadas com os resultados web. A validação estrutural usa o JSON Schema declarado no manifest.
- [ ] Não editar `src-tauri/src/system_registry.rs` nem `src-tauri/build.rs` para registrar o módulo. Em produção, `system_registry.rs` inclui o artefato criado em `OUT_DIR`; o mesmo arquivo também contém testes em `#[cfg(test)]` para o registry.
- [ ] Confirmar que o gerador nativo descobre o `native/mod.rs`, valida os caminhos/schemas/fixture e inclui o módulo no registry gerado durante o build.

O registry de produção é criado no composition root e injetado nos serviços. Testes devem poder fornecer um `SystemRegistry` isolado. Não torne uma nova inclusão dependente de cardinalidade fixa ou de uma lista manual nos serviços.

### 6. Criar e declarar uma fixture válida

- [ ] Criar uma fixture fictícia, mínima mas representativa, com identidade, `systemCode`, `schemaKey`, `schemaVersion`, status, campos específicos e dados suficientes para projeção.
- [ ] Declarar a fixture em `fixtures.validMonster` no manifest.
- [ ] Validar a fixture em cada schema listado em `supportedSchemaVersions`. O gerador web e o `build.rs` nativo verificam a fixture declarada contra todos os schemas de domínio suportados.
- [ ] Garantir que a fixture não dependa de banco, caminhos locais, dados pessoais ou imagens externas.
- [ ] Se a evolução de schemas tornar impossível uma única fixture válida para todos os schemas suportados, não enfraqueça o verificador: proponha separadamente uma mudança de contrato para suportar fixtures versionadas.

Fixtures são dados de teste versionados, não um mecanismo para migrar ou corrigir documentos reais já persistidos.

### 7. Cobrir casos inválidos, migração, imagens e variantes

- [ ] Adicionar casos inválidos em testes para campos ausentes, tipos/enum inválidos, relações entre campos inconsistentes e limites do schema. Inclua falhas semânticas que o JSON Schema não expressa.
- [ ] Testar `migrateDocument` para a versão atual, para cada versão anterior suportada e para versão desconhecida. Verificar que erro não deixa uma versão parcialmente migrada.
- [ ] Testar o ciclo de imagem: documento sem imagem, referência válida, bytes ausentes/corrompidos e round-trip de exportação/importação, usando o pipeline comum sem acrescentar acesso direto a arquivos pelo módulo.
- [ ] Se o domínio tiver variantes, múltiplos perfis ou extensões opcionais, cobrir zero/mínimo/máximo e a associação correta da variante principal. O núcleo não deve assumir que o documento contém uma coleção chamada `profiles`.
- [ ] Manter imagens, envelopes portáteis e fixtures de teste nos caminhos de teste já existentes; não gravar dados de exemplo em bibliotecas do usuário.

### 8. Definir vocabulários e mapeamento de dados sem perda

- [ ] Para cada picklist, definir códigos técnicos estáveis e rótulos separados. Códigos são valores de persistência/portabilidade; traduções e ordenação pertencem ao módulo web.
- [ ] Mapear explicitamente cada campo entre documento de domínio, DTO/projeção, exportação e importação. Testar o round-trip sem converter código em rótulo ou descartar valores.
- [ ] Para opções `other`, preservar o código `other` junto ao texto complementar quando o contrato exigir ambos; não descartar texto livre nem substituí-lo por rótulo localizado.
- [ ] Preservar campos livres e fórmulas mecânicas como texto se essa for a semântica do sistema. Não impor normalização numérica ou um vocabulário global sem requisito do domínio.
- [ ] Definir como valores desconhecidos são tratados em leitura/migração: rejeitar, preservar ou mapear explicitamente. Não transformar silenciosamente conteúdo desconhecido em um valor padrão.
- [ ] Cobrir mapeamentos com testes para código, rótulo, `other`, texto livre, campos opcionais e variantes.

### 9. Executar a matriz de testes e seguir a ordem sem editar o núcleo

- [ ] **Manifest e contratos declarados:** `pnpm systems:check` valida manifests, caminhos declarados, schemas de domínio e schemas portáteis vinculados aos módulos; também valida a fixture declarada contra os schemas de domínio suportados. `pnpm schemas:check` verifica tipos/validadores/registry gerados; `pnpm systems:generate` regenera descriptors e registry web.
- [ ] **Schemas portáteis v1 comuns:** `pnpm portable:check` valida os schemas compartilhados de `schemas/portable/v1/` (common, manifest, library e os contratos v1 distribuídos). Não substitui a validação de schemas de domínio e fixtures feita por `pnpm systems:check`/build nativo.
- [ ] **Web e domínio:** teste validação, criação de draft, migração, projeção/facetas, edição e ciclo de estados; use registry injetado/isolation quando testar integração.
- [ ] **Portabilidade:** teste v2 de exportação e importação, hash/imagens, round-trip sem perda e cada formato legado declarado como leitura suportada.
- [ ] **Rust:** teste validação estrutural e semântica, migração e projeção com o registry gerado/injetado.
- [ ] **Qualidade do repositório:** execute `pnpm check`, `pnpm lint`, `pnpm test`, `pnpm build` e `pnpm architecture:check`.
- [ ] **Rust completo:** execute `cargo fmt --manifest-path src-tauri/Cargo.toml --check`, `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`, `cargo check --manifest-path src-tauri/Cargo.toml` e `cargo test --manifest-path src-tauri/Cargo.toml`.
- [ ] **Registro nativo/schema/fixture:** a compilação Cargo executa `src-tauri/build.rs`, que descobre manifests, valida schemas de domínio e a fixture declarada, confirma `native/mod.rs` e gera o registry Rust com o módulo.
- [ ] Siga a ordem: decidir schema/compatibilidade; preencher o manifest e schemas; gerar tipos/validadores/descriptors; implementar módulo web e nativo; adicionar fixtures e testes; executar checks focados; executar a matriz completa; revisar o diff e confirmar que não há mudanças no core, banco, migrations ou dados persistidos.
- [ ] Se qualquer passo exigir editar código fora do módulo, testes ou artefatos gerados pelos comandos oficiais, pare e documente a dependência. Não inclua a alteração de core implicitamente no trabalho do módulo.

Comandos disponíveis no `package.json`: `schemas:generate` gera tipos; `node scripts/generate-validators.mjs` gera validadores; `systems:generate` gera descriptors e registry web. `pnpm build` executa os três geradores antes da compilação. Nunca edite outputs gerados à mão.

## Estrutura esperada

Como referência de organização, compare `systems/add2e/` e `systems/shadowlords3e/`. Cada módulo publicado possui manifest, schema(s), fixture, implementação web, implementação nativa e testes. A lista exata de arquivos depende do sistema; não crie diretórios ou artefatos vazios para preencher um template.

Este guia é um procedimento, não uma especificação de um terceiro sistema. Exemplos de valores de domínio devem ser criados somente em uma atividade autorizada, como dados de teste isolados, e nunca tratados como migração ou conteúdo persistido.
