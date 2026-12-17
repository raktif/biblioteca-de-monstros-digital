# COR-05 — regressão dos sistemas e portabilidade

## Evidências automatizadas

Inventário inicial: `systems/add2e/tests/monsters.test.ts` já exercitava o ciclo AD&D, busca e status arquivado; `systems/shadowlords3e/tests/monsters.test.ts` cobria criação, leitura, edição, lixeira, restauração e exclusão, mas não arquivamento. `tests/unit/package-import-files.test.mjs` importa os quatro ZIPs v1 publicados, exporta v2 e compara conteúdo semântico/imagens. As suites `portable-v2-fixtures`, `portable-mappers` e `package-security` cobrem schemas, inventário, hashes declarados, caminhos e pacotes inválidos. Não foram editados os ZIPs ou fixtures canônicos.

Lacunas complementadas nesta atividade:

- Shadowlords: round-trip persistido de `terrains[].code = lakes`, `size = immense`, `profiles[].kind` e nota narrativa de porte; o teste também associa os códigos aos rótulos Lagos/Imenso. O ciclo agora verifica arquivar e reativar antes da lixeira.
- AD&D: round-trip de texto livre em organização, porte, alinhamento e demais dados já cobertos pelo fixture, sem restringir esses valores aos vocabulários de picklists.
- Portabilidade v1: validação automatizada de SHA-256 dos quatro ZIPs contra `SHA256SUMS.txt`, além dos testes já existentes de importação, exportação v2, reimportação, semântica e imagens.

Comando focado executado antes das alterações, como inventário de baseline:

```powershell
pnpm exec vitest run systems/add2e/tests/monsters.test.ts systems/shadowlords3e/tests/monsters.test.ts tests/unit/package-import-files.test.mjs tests/unit/portable-v2-fixtures.test.ts tests/unit/portable-mappers.test.ts tests/unit/package-security.test.ts
```

Resultado baseline: 6 arquivos e 34 testes passaram. Após as alterações, as mesmas 6 suites passaram com 36 testes. Também passaram as suites focadas `tests/unit/favorites.test.ts`, `tests/unit/monster-browser.test.ts` e `tests/unit/monster-components.test.tsx` (3 arquivos, 20 testes), cobrindo favoritos, busca/filtros e componentes de fichas.

A execução no sandbox falhou ao iniciar o processo do Vite (`spawn EPERM`); ambas as execuções pós-alteração passaram com elevação aprovada. O Vitest emitiu aviso de `localStorage` indisponível sem `--localstorage-file`; não afetou essas suites.

## Checklist Windows isolado — pendente de execução

`src-tauri/tauri.test.conf.json` desativa o bundle e não define um diretório de dados separado. Portanto, essa configuração não comprova isolamento do banco. Nenhuma GUI foi aberta, nenhum banco real foi acessado ou migrado e nenhuma evidência manual de Windows foi produzida nesta atividade.

Para a verificação manual, usar uma VM ou Windows Sandbox descartável com perfil novo e cópia da build do aplicativo. Não apontar o processo para o perfil habitual nem copiar o banco real. Na sessão isolada:

1. Confirmar que a pasta de dados do aplicativo está vazia antes da primeira execução e registrar o caminho resolvido pelo aplicativo.
2. Abrir cada sistema, criar ficha e biblioteca, consultar, editar, alternar favorito, adicionar/remover imagem e variante/perfil de liderança.
3. Exercitar busca e filtros, arquivar/reativar, mover à lixeira, restaurar e excluir permanentemente.
4. Importar cópias dos pacotes v1 publicados de AD&D e Shadowlords; confirmar prévia, contagem e imagens.
5. Exportar pacote v2, reimportar em biblioteca limpa e comparar campos, perfis, variantes, favoritos quando aplicável e bytes/conteúdo das imagens.
6. Testar cópias sintéticas de pacotes inválidos: caminho de travessia, arquivo extra ou ausente, hash divergente, ZIP malformado, imagem inválida, caminho duplicado, limite excedido, schema/sistema não suportado e picklist inválida.
7. Confirmar no Shadowlords os códigos `lakes`/`immense`, `profiles[].kind`, nota narrativa de porte e rótulo renderizado; em AD&D, confirmar texto livre nos campos sem picklist.
8. Fechar e reabrir o aplicativo; conferir persistência e ausência de arquivos fora da pasta de dados isolada. Descartar a VM/Sandbox ao terminar.

O checklist depende de uma build Windows executável e de um ambiente isolado descartável; permanece como evidência pendente até ser executado por uma pessoa com acesso à GUI.

## Proteção da branch UAT — preparação repo-local

O workflow `.github/workflows/ci.yml` agora dispara em pull requests direcionados a `main` e `UAT`; o evento de `push` continua abrangendo todas as branches. Os jobs disponíveis para bloqueio são `CI / security`, que audita dependências JavaScript e Rust, e `CI / windows`, que executa verificações, testes, build e empacotamento. Esta alteração habilita os sinais de CI em PRs para UAT, mas não aplica regras de proteção no GitHub.

Configuração remota pretendida para `UAT`:

1. Exigir que alterações cheguem por pull request.
2. Exigir que os checks `CI / security` e `CI / windows` passem antes de permitir merge.
3. Desabilitar bypass normal das regras, sem atores autorizados a ignorar os requisitos; aplicar a opção de não permitir bypass também a administradores.

Estado informado nesta atividade: a branch remota `UAT` estava sem proteção (`protected: false`) e sem rulesets. A aplicação dessas regras requer acesso administrativo à configuração do repositório via GitHub API ou UI, indisponível durante esta atividade. Portanto, a branch permanece sem proteção até que uma pessoa administradora aplique e confirme as regras acima. Nenhuma configuração remota foi alterada.
