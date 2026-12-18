# Biblioteca de Monstros Digital

Aplicativo desktop local, em português do Brasil, para organizar fichas de monstros de AD&D 2ª Edição e Shadowlords Mini System 3E. O aplicativo funciona sem serviços remotos; `pnpm dev` oferece uma implementação local no navegador para desenvolvimento.

## Sistemas e arquitetura

Os módulos atualmente distribuídos são `systems/add2e` e `systems/shadowlords3e`. Cada módulo mantém seus contratos, adaptadores web e nativos, codecs portáteis, fixtures e testes. `system.json` é a declaração de cada sistema; `pnpm systems:generate` produz os descriptors locais e o registry usado pelo host. O núcleo injeta o registry, permitindo testes com registries isolados.

O frontend está em `src/`, organizado em `app`, `core`, `domain`, `infrastructure`, `portable`, `shared` e `styles`. `src-tauri/` contém o host desktop, comandos Rust, persistência SQLite e migrations. `schemas/` guarda os contratos JSON Schema; `src/generated/` contém tipos e validadores gerados. Decisões arquiteturais estão em [`docs/adr`](docs/adr/) e decisões de fluxo em [`docs/decisions`](docs/decisions/).

### Persistência

`monsters.document_json` é a fonte canônica do documento completo de cada monstro. `monster_index` e `monster_facets` são projeções genéricas usadas para consulta e filtragem; metadados comuns também são persistidos. Dados específicos de cada sistema permanecem no documento e são interpretados pelo respectivo módulo.

As tabelas `monster_profiles`, `profile_climates`, `profile_terrains` e `profile_activity_periods` são legado congelado e não recebem novas gravações. Permanecem no banco, sem migration destrutiva nesta fase; linhas existentes podem continuar lá. O núcleo não exige nem persiste dados de perfil nessas tabelas.

## Importação e exportação portáteis

Os sistemas aceitam leitura dos formatos portáteis v1 e v2 e escrevem v2. Os schemas ficam em `schemas/portable/v1/` e `schemas/portable/v2/`. Pacotes individuais transportam um monstro; pacotes de biblioteca transportam manifesto, metadados, monstros e arquivos de imagem. O formato v2 valida caminhos canônicos e hashes dos arquivos.

Limites de segurança aplicados na leitura e exportação:

- pacote de biblioteca: 10.000 monstros, 2 GiB comprimidos, 4 GiB descompactados e 25.000 entradas;
- pacote individual: 32 MiB comprimidos, 64 MiB descompactados e 10 entradas;
- arquivos JSON: 5 MiB; `manifest.json` e `library.json`: 1 MiB; imagem: 16 MiB;
- caminhos: até 512 bytes e profundidade máxima de 8 segmentos; para v2, razão máxima de compressão de 100:1.

O acervo local pode ter mais de 10.000 monstros. Nesse caso, a exportação cria ZIPs independentes em partes numeradas. Cada parte respeita os limites do pacote e tem alvo operacional estimado de 64 MiB descompactados para controlar o uso de memória no navegador. Importe essas partes uma por vez; cada ZIP cria sua própria biblioteca. Se uma operação falhar, as partes já importadas permanecem disponíveis e é possível retomar pelas restantes.

## Desenvolvimento

### Requisitos

- Windows 10/11 x64;
- Node.js 26.13.0 e pnpm 11.29.0;
- Rust 1.100.0 para `x86_64-pc-windows-msvc`;
- Microsoft C++ Build Tools com Windows SDK e WebView2 Runtime para executar/compilar o aplicativo desktop.

As versões do Node.js, pnpm e Rust estão fixadas em `.node-version`, `package.json`/`pnpm-lock.yaml` e `rust-toolchain.toml`.

### Instalação e execução

```powershell
pnpm install --frozen-lockfile
pnpm dev       # navegador com adaptador local
pnpm tauri dev # aplicativo desktop
```

### Verificações

```powershell
pnpm check
pnpm lint
pnpm build
pnpm test
pnpm schemas:check
pnpm systems:check
pnpm portable:check
pnpm architecture:check
```

Para atualizar tipos após mudar schemas, execute `pnpm schemas:generate`. Para regenerar validadores, execute `node scripts/generate-validators.mjs` (esse gerador também roda durante `pnpm build`). Para atualizar descriptors após mudar manifests, execute `pnpm systems:generate`. Os comandos de verificação confirmam que os artefatos gerados estão atualizados.

No diretório `src-tauri/`, execute as verificações Rust:

```powershell
cargo fmt --check
cargo clippy -- -D warnings
cargo check
cargo test
```

O workflow do GitHub Actions também compila e publica instaladores de teste como artefatos da execução.
