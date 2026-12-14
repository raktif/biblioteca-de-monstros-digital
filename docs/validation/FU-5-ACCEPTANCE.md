# FU-5 — Homologação, desempenho e direitos

**Status desta revisão:** homologação técnica **PASSOU**; distribuição externa **NO-GO** até fechamento dos itens de direitos abaixo. Este documento registra verificações técnicas e não é parecer jurídico.

## Escopo e decisão

FU-5 verifica os critérios de aceitação da seção 13 da `DIRETRIZES_BMD_PILOTO_FABULA_ULTIMA.md`, mede operações SQLite em 100, 1.000 e 10.000 fichas e registra os requisitos de atribuição/licenciamento da seção 15. Os tempos medidos são evidência de referência desta máquina; a diretriz não define limites numéricos de desempenho.

O produto continua com título geral **Biblioteca de Monstros Digital**. O módulo usa “Fábula Última” como referência de compatibilidade. O instalador NSIS foi gerado localmente para homologação; não houve publicação ou distribuição.

## Verificações automatizadas

| Verificação | Resultado | Evidência |
| --- | --- | --- |
| Tipos TypeScript | PASSOU | `pnpm check` |
| Schemas e artefatos gerados | PASSOU | `pnpm schemas:check` |
| Registro de sistemas | PASSOU | `pnpm systems:check` |
| Portabilidade | PASSOU | `pnpm portable:check` |
| Fronteiras arquiteturais | PASSOU | `pnpm architecture:check` |
| Testes web | PASSOU | `pnpm exec vitest run --maxWorkers=1` — 40 arquivos, 235 testes |
| Lint | PASSOU | `pnpm lint` |
| Build frontend | PASSOU após correção | `pnpm build` fora do sandbox; 92 módulos, build final concluído em 613 ms |
| Rust format | PASSOU | `cargo fmt --check` |
| Rust Clippy | PASSOU | `cargo clippy -- -D warnings` |
| Rust check | PASSOU | `cargo check` |
| Testes Rust completos | PASSOU | `cargo test` — 41 passaram, 0 falharam, 1 benchmark manual ignorado |
| Instalador Windows NSIS | PASSOU | `pnpm tauri:build`; artefato local `src-tauri/target/release/bundle/nsis/Biblioteca de Monstros Digital_1.0.0_x64-setup.exe`, 5.652.243 bytes. SHA-256 `B74F66F15065B24782C0382F5A7E574A60A28FF5111C3D08E24D8E06BD7F23EE`. Não publicado nem distribuído. |

Os testes de aceitação existentes cobrem cálculos FU, contratos, editor, importação Fultimator, persistência SQLite (incluindo CRUD e ausência de `monster_profiles`), round-trip ZIP BMD v2, busca/facetas/favoritos/paginação e regressões dos outros módulos. A suíte web passou com 40 arquivos e 235 testes; os gates estáticos e Rust listados acima passaram após a integração das amostras.

### Correção de homologação

O primeiro build encontrou uma frase em `systems/fabula_ultima/importers/fultimator-json-v1.ts` gravada parcialmente em Windows-1252 (`inválido; valor não importado`, bytes `E1` e `E3`), enquanto o restante do arquivo usava UTF-8. Corrigimos somente a codificação dessa frase, preservando o texto. O build frontend passou após a correção. O defeito impedia o bundler de ler o importador; não alterava a lógica de importação.

Os sete exemplos fornecidos para FU-5 validaram uma incompatibilidade: Fultimator codifica campeões como `champion1`/`champion2`/`champion3`, não apenas `champion` com `soldiersEquivalent` separado. O importador agora normaliza o sufixo para `rank.kind = champion` e a contagem, rejeita sufixo fora da faixa de entrada e recusa conflito com `soldiersEquivalent`. Os níveis 5 e 60, seis espécies, caso sem arma e mapa de afinidades vazio foram incluídos na matriz.

As amostras também incluem feitiços. Como a gramática e semântica não estão documentadas na diretriz, o importador preserva `/spells` como JSON externo bounded em `sourceMetadata.unmapped`, emite `FULTIMATOR_SPELLS_UNRESOLVED` e não converte nem usa esses valores em cálculos. A retenção tem prioridade antes do limite de quantidade de campos para evitar descarte por ordem de leitura. O teste valida o payload original exato em todas as sete amostras.

## Medição de desempenho SQLite

O teste manual `fu5_database_performance_at_100_1000_and_10000_monsters` semeia uma biblioteca temporária com documentos válidos Fábula Última e mede: p50 de busca por nome+facetas, busca por Traços+facetas (9 consultas cada), criação, edição, arquivamento, lixeira e restauração. A semente usa nomes e projeções determinísticos; as operações são executadas pelo caminho de domínio real. O teste não impõe um limite de tempo porque a diretriz não define SLO.

Reprodução:

```powershell
$env:CARGO_TARGET_DIR = Join-Path $env:TEMP 'bmd-fu5-target'
cargo test fu5_database_performance_at_100_1000_and_10000_monsters -- --ignored --nocapture
```

| Fichas na biblioteca | Nome+facetas p50 | Traços+facetas p50 | Criar | Editar | Arquivar | Lixeira | Restaurar |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.230 us | 4.501 us | 5.150 us | 5.427 us | 4.340 us | 3.473 us | 3.612 us |
| 1.000 | 16.047 us | 12.467 us | 5.654 us | 6.371 us | 4.134 us | 3.800 us | 4.355 us |
| 10.000 | 234.598 us | 129.818 us | 8.319 us | 8.321 us | 6.003 us | 5.380 us | 5.027 us |

Valores são p50 em microssegundos (us), mediana de 9 consultas de cada busca e 5 ciclos por operação CRUD, em execução local de referência. A rodada final isolada passou em 21,91 s (`1 passed; 0 failed`).

## Direitos e condições para distribuição

A diretriz local aponta a Licença Aberta de Fábula Última TTRPG v1.0 e condiciona a distribuição a avisos de produção independente, referência ao Livro Básico, cópia/link funcional da licença, aviso de conteúdo gerado por IA quando aplicável, título sem “Fabula”/“Fabula Ultima” e direitos demonstráveis sobre arte e conteúdo. A licença oficial também reserva marcas, arte, textos e identidade visual, com permissões específicas para certas referências de regras; ela não concede automaticamente direitos sobre fichas ou imagens de usuários do Fultimator.

Fontes consultadas:

- Cópia local: `C:\Users\lsilfern\OneDrive - NTT DATA EMEAL\Documentos\RPG\Fabula Ultima\FU-Licenca_Aberta.pdf` — 616.323 bytes, SHA-256 `4611C56C0209F2393DC0B5F993D705E59B6B4F5F1DBB707578F9F3A2B14D5EAA`. O conteúdo binário local não foi comparado com a cópia oficial.
- [Fabula Ultima Third-Party Tabletop License 1.0 — Need Games](https://need.games/wp-content/uploads/2024/06/Fabula-Ultima-Third-Party-Tabletop-License-1.0.pdf).

| Requisito | Estado observado |
| --- | --- |
| Título geral não usa “Fabula”/“Fabula Ultima” | Atendido em `index.html` e `src-tauri/tauri.conf.json`: “Biblioteca de Monstros Digital”. |
| Aviso de produção independente/não afiliação | Não localizado no produto. |
| Indicação de que o Livro Básico oficial é requisito | Não localizada no produto. |
| Cópia ou link funcional da licença junto à obra distribuída | Não localizado no bundle ou no produto. |
| Aviso de conteúdo gerado por IA | Não localizado; a proveniência do ícone `src-tauri/icons/icon-source.png` não está documentada. O histórico só registra sua adição em commit antigo, sem fonte/crédito. |
| Autorização para arte/conteúdo | Não comprovada para o ícone do aplicativo nem para redistribuição da ficha de usuário Orc Hero incluída como fixture de teste. A imagem remota do JSON original é vazia e o importador não a busca. |
| Estilo/logotipo oficial | Não identifiquei arquivo de logotipo oficial entre os recursos versionados; o ícone do aplicativo parece arte própria, mas sua autoria/licença continua sem evidência. |

**Decisão:** NO-GO para distribuição externa enquanto os avisos exigidos, a proveniência/aviso do ícone e a autorização para redistribuir dados do usuário não forem documentados e revisados. A presença do módulo no repositório local não constitui autorização para publicar esses materiais. A avaliação técnica não substitui revisão jurídica/editorial.

## Resultado técnico

Homologação técnica **PASSOU**: suíte web (40 arquivos/235 testes), build frontend, benchmark 100/1.000/10.000, `cargo fmt --check`, Clippy, `cargo check`, testes Rust (41 passaram/1 benchmark ignorado na suíte) e bundle NSIS passaram. O instalador foi criado somente como artefato local de validação. A distribuição externa continua **NO-GO** por direitos e avisos ainda não comprovados.
