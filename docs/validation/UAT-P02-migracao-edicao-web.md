# UAT-P02 — Preparação de documentos na edição browser

## Política implementada

As operações browser de criação e edição passam pela rotina `prepareBrowserWriteDocument` em `src/infrastructure/monsters.ts`. Ela clona a entrada, confere sistema, `schemaKey` e versão de origem, valida o documento de origem, migra versões suportadas antigas e valida novamente o resultado no schema atual. A gravação só ocorre depois dessas etapas.

Na edição, o registro persistido define a autoridade para sistema e `schemaKey`. O payload submetido pode usar qualquer `schemaVersion` suportada pelo módulo, desde que passe pela validação de origem; versões antigas são migradas e gravadas na versão corrente. Isso acompanha a política Rust, que migra o documento submetido, em vez de exigir que sua versão seja igual à versão persistida. A interface não pode trocar sistema/schema. Versões não suportadas, futuras ou migradores que falham/produzem cabeçalhos ou conteúdo inválidos são rejeitados sem alterar o armazenamento.

Antes de gravar, a biblioteca pai também precisa existir e estar ativa, e seu sistema precisa corresponder ao sistema da ficha. O adapter verifica isso antes do load do módulo e novamente depois do `await`, junto com a revisão, para impedir gravação caso a biblioteca seja removida, movida à lixeira ou alterada durante o carregamento.

O adapter captura a ficha e verifica `expectedRowVersion` antes de carregar o módulo. Como o carregamento é assíncrono, ele relê a coleção e repete as verificações de existência e `rowVersion` imediatamente antes de preparar e gravar o resultado. Assim, uma edição concorrente que concluiu durante o carregamento prevalece e a primeira edição retorna `CONFLICT_ROW_VERSION`.

A edição preserva `id`, `libraryId`, `status`, `createdAt` e a imagem existente quando nenhuma imagem nova ou remoção foi solicitada; incrementa `rowVersion` e atualiza `updatedAt`/hash. Falhas de validação ou migração não chamam o gravador.

O browser também rejeita `removeImage=true` junto com um `imageDataUrl` não nulo, com `INVALID_IMAGE_OPERATION`, antes de qualquer leitura ou gravação de atualização, igual ao comando Rust.

## Relação com o caminho Rust

O caminho Tauri continua delegando `monster_create`/`monster_update` ao Rust. `SystemRegistry::migrate_to_current` em `src-tauri/src/systems/mod.rs` verifica cabeçalho e versão suportada, valida a origem, migra quando necessário, fixa a versão corrente e valida o resultado. `update_monster` em `src-tauri/src/monsters.rs` também confere `expected_row_version` e a autoridade do registro persistido, preserva os campos comuns, valida a ficha e realiza a atualização com staging de imagem/transação. O adapter browser aplica a mesma política de schema no limite de gravação, mas sua persistência continua sendo o armazenamento browser existente; não altera nem substitui as garantias transacionais do Rust.

## Cobertura adicionada

`tests/unit/browser-monster-schema.test.ts` cobre edição corrente e preservação de metadados/imagem/status, conflito entre escolher e remover imagem sem mudança de documento/status/imagem, migração de versão persistida antiga e payload submetido antigo suportado, versões não suportadas/futuras, mudança de sistema/schema, conflito de revisão, biblioteca ausente/na lixeira/com sistema divergente, exceção e retorno inválido do migrador, validação corrente após migração e corridas com `SystemRegistry.load` adiado para revisão e atividade da biblioteca. As rejeições verificam que o snapshot persistido não mudou.

## Validação

- `pnpm exec vitest run tests/unit/browser-monster-schema.test.ts`: 19 testes passaram.
- `pnpm test`: 34 arquivos e 158 testes passaram.
- Também passaram `pnpm check`, `pnpm lint`, `pnpm schemas:check`, `pnpm systems:check`, `pnpm portable:check`, `pnpm architecture:check`, `pnpm build` e `git diff --check`.
- Ambiente local: Node v26.13.1 e pnpm 11.29.0. UAT-P01 registra que o CI usou Node 26.13.0; essa versão exata não foi instalada/testada nesta atividade.

