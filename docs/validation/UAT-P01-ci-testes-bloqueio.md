# UAT-P01 — Falha da suíte unitária no CI

## Resultado

A causa comum foi reproduzida e corrigida localmente; a alteração aguarda validação independente. O job falha na etapa `Executar testes unitários` do [CI run 48077882678](https://github.com/raktif/biblioteca-de-monstros-digital/actions/runs/48077882678). O log bruto do Vitest continua indisponível pelos canais acessíveis, então o diagnóstico foi fechado pela reprodução local no mesmo tree do CI.

## Evidências obtidas

- O endpoint GitHub `GET /repos/raktif/biblioteca-de-monstros-digital/actions/runs/48077882678/jobs` expôs o job `windows`, seu SHA `e4943cd7d0e90282ce05aa26090fc9bca9691a10` e a etapa que falhou, sem o conteúdo do teste.
- O endpoint `GET /repos/raktif/biblioteca-de-monstros-digital/actions/runs/48077882678/logs` foi aceito pelo conector, mas retornou corpo textual vazio; o endpoint fornece um arquivo ZIP de log e o conector não disponibiliza downloads binários. A tentativa de abrir a página HTML do job também não foi acessível. `gh` não está instalado e a conexão direta por `curl.exe` foi bloqueada pelo proxy de rede.
- O `tree` de `e4943cd7d0e90282ce05aa26090fc9bca9691a10` é `d7acf6002638edc238f8ae5977de2b63b6aa5119`, igual ao tree do HEAD local `2dfe5229765078763e161c1ec7419b30c55ce514`. A reprodução local, portanto, executou o mesmo conteúdo de código do CI.
- Ambiente local: Windows, Node `v26.13.1` (CI fixa `26.13.0`) e pnpm `11.29.0`. A versão de patch do Node não é idêntica à do CI.
- `pnpm test` terminou com 32 arquivos: 29 passaram e 3 falharam; 131 testes passaram e 10 falharam. Os 10 erros relatados foram `A biblioteca nao foi encontrada ou esta na lixeira.`
- Falhas observadas: os dois testes em `systems/add2e/tests/monsters.test.ts`, os dois em `systems/shadowlords3e/tests/monsters.test.ts` e seis testes em `tests/unit/package-import-files.test.mjs` (round-trip dos pacotes oficiais, importação de biblioteca, importação de monstro, colisão e exportação de ZIP). Cinco testes restantes dessa última suite passaram.
- Diagnóstico: `libraries.ts` usa `memoryLibraries` quando `localStorage` não está disponível, mas `getBrowserLibrary` em `monsters.ts` consultava somente `localStorage`. Assim, `createLibrary` criava a biblioteca no fallback em memória e `createMonster` não a encontrava.
- Correção: `libraries.ts` agora expõe `resolveActiveBrowserLibrary`, que consulta a mesma fonte de armazenamento do adapter e rejeita bibliotecas com `deletedAt`; `createMonster` usa esse helper. Testes cobrem fallback em memória, biblioteca na lixeira e incompatibilidade de sistema, verificando que as falhas não persistem monstros.
- Correção adicional após revisão adversarial: os adapters de bibliotecas e monstros agora usam as coleções em memória como fonte das próximas leituras após storage indisponível ou falha de leitura/escrita. Isso evita que snapshots antigos parseáveis ocultem escritas que ficaram na memória. Writes futuras continuam tentando persistir todo o snapshot; após uma escrita bem-sucedida, a leitura volta a usar storage.
- O teste sem `localStorage` usa `vi.stubGlobal('localStorage', undefined)` e restaura globals em `afterEach`, sem depender do patch de Node instalado.
- O teste de quota mocka `getItem` devolvendo `[]` para bibliotecas enquanto `setItem` falha para as chaves de bibliotecas e monstros. Confirma que `createLibrary`, `createMonster`, `listLibraries` e `listMonsters` permanecem coerentes; depois libera writes e verifica persistência/consulta dos dois snapshots completos.
- Após o ajuste adversarial, `pnpm test` passou com 34 arquivos e 145 testes; os dois arquivos focados passaram com 4 testes. Também passaram `pnpm check`, `pnpm schemas:check`, `pnpm systems:check`, `pnpm portable:check`, `pnpm architecture:check`, `pnpm lint` e `pnpm build`.
- A instalação disponível tem Node `26.13.1`; Node `26.13.0` não está instalado e não há gerenciador local de versões Node disponível. A correção foi validada em Windows com pnpm `11.29.0`, mas a reprodução exata do patch de Node do CI permanece pendente.

## Próximo passo

Submeter o diff para validação independente e, quando houver acesso ao Node `26.13.0` ou a outra execução CI, confirmar a suíte nessa versão exata. O bloqueio de leitura do ZIP de logs permanece registrado; não foi necessário baixar ou alterar dados do usuário.
