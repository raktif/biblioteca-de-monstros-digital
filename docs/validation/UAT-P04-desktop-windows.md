# UAT-P04 — Regressão manual do desktop Windows

## Resultado

**Bloqueada antes de iniciar o aplicativo.** A build atual foi gerada, mas não foi instalado nem iniciado o app. Não foi possível provar um ambiente Windows descartável acessível nesta sessão, e o caminho de persistência da aplicação depende de `app.path().app_data_dir()` (`src-tauri/src/lib.rs:131`). A checklist manual da COR-05 continua pendente; a build, por si só, não conclui UAT-P04.

## Build preparada

- Branch/commit: `fase_1` / `edceead2ef9c21e1b3f1b6cf3361f5a12cf808f3`.
- Comando: `pnpm tauri:build` (concluído com sucesso em 08/12/2026).
- Instalador: `src-tauri/target/release/bundle/nsis/Biblioteca de Monstros Digital_1.0.0_x64-setup.exe`.
- Instalador: 5.595.901 bytes; SHA-256 `E8CA1B02C5DB867207585BDE5296C40D9B999C1A8FDA4B037AE776AC545CA75C`.
- Executável compilado: `src-tauri/target/release/biblioteca-de-monstros-digital.exe`.
- Executável: 22.286.336 bytes; SHA-256 `8A8D808FE58E232AAF5E102459BD5C0CF775A2D090C8832480AA90A359A38E19`.

O instalador preexistente tinha data de 28/11/2026; o build acima o substituiu no diretório `target` e produziu os hashes registrados. Nenhuma fonte foi alterada pelo build.

## Evidências de bloqueio de isolamento

- `WindowsSandbox.exe` não está disponível no PATH/ambiente.
- Os comandos/módulos Hyper-V e serviço `vmms` não estão disponíveis; a consulta CIM de `Win32_ComputerSystem` foi negada.
- `wsl.exe --list --verbose` informou que o Subsistema do Windows para Linux não está instalado.
- Docker, Podman, VirtualBox, VMware e QEMU não estão disponíveis.
- `dism /Online /Get-FeatureInfo /FeatureName:Containers-DisposableClientVM` retornou erro 740: requer privilégios elevados. A sessão atual pertence ao grupo padrão `BUILTIN\Usuários` e tem nível de integridade médio, sem grupo de administradores.

Não foi encontrado outro perfil Windows ou VM descartável que possa ser usado sem provisionamento privilegiado. O schema de configuração do Tauri também oferece `app.appDirectoriesOverride`, que permite redirecionar diretórios de dados em uma build customizada. Essa alternativa não cria uma VM/Sandbox nem outro SID descartável, e exigiria alterar a configuração da aplicação; portanto, não testa o instalador de produção gerado acima sem modificá-lo e não atende ao aceite da COR-04. Não usar essa alternativa como substituta, a menos que o aceite seja redefinido explicitamente. Sobrescrever `APPDATA` ou usar a configuração `tauri.test.conf.json` também não foi aceito como prova de isolamento: a configuração de teste não define um diretório de dados separado.

## Segurança e continuação

O instalador e o executável não foram abertos; nenhum banco, perfil habitual, registro de instalação ou dado persistido foi acessado ou modificado pela execução do app. O checkout permaneceu sem alterações de código e sem commit.

Para concluir a regressão, disponibilizar Windows Sandbox habilitado por administrador ou uma VM/SID descartável e verificar, antes da primeira inicialização, que o `app_data_dir` resolvido aponta para uma pasta nova e vazia dentro desse ambiente. Depois, executar os passos da checklist em `docs/validation/COR-05-regressao-portabilidade.md` e descartar o ambiente ao final.
