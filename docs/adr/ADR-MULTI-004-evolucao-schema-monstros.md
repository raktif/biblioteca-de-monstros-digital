# ADR-MULTI-004: Evolução segura de schemas de monstro

## Status

Aceito e implementado.

## Contexto

Cada módulo declara uma versão corrente e as versões antigas que ainda consegue ler. Alterar o número salvo sem transformar e validar o documento pode rotular dados antigos como novos, causando perda semântica ou impedindo a abertura da ficha.

## Decisão

- A leitura e a reconstrução de projeções validam a versão declarada e preservam essa versão. Não migram nem reescrevem o documento.
- Arquivamento, envio à lixeira e restauração alteram somente campos administrativos; preservam a versão do schema.
- Criação nova usa a versão corrente do módulo. Documento versionado recebido por edição ou importação passa por `migrate_document` quando sua versão é antiga.
- A migração recebe somente versões suportadas, valida a origem, transforma o conteúdo, atualiza o cabeçalho para a versão corrente e valida o resultado. Sistema e `schemaKey` não podem mudar durante a transformação.
- O cabeçalho SQLite (`schema_key` e `schema_version`) e o `document_json` são gravados na mesma transação. Falha de migração, validação, projeção ou gravação deixa o documento e a versão anteriores intactos.
- Antes de persistir uma edição que migra uma ficha, a aplicação publica um snapshot versionado do banco junto com a árvore de imagens correspondente. A pasta só é publicada depois da cópia e da verificação dos hashes das imagens referenciadas. Arquivos são preservados por hard link quando disponível, com cópia sincronizada como fallback.

## Recuperação de snapshot

Snapshots ficam em `data/library.db.backup-before-migration-vX-to-vY-<uuid>/`. Cada pasta contém `library.db.sqlite` e `images/` na mesma estrutura relativa usada pelo aplicativo. Para restaurar manualmente, feche o aplicativo, preserve uma cópia do estado atual, restaure o banco e a árvore de imagens do mesmo snapshot e valide `PRAGMA foreign_key_check` e os hashes das imagens antes de reabrir o acervo. Os arquivos de backup SQLite produzidos por versões anteriores não incluem essa árvore de imagens e não devem ser tratados como snapshot completo do acervo.

## Consequências

- Versões antigas suportadas continuam consultáveis sem migração automática.
- A primeira edição explícita ou importação converte a ficha antes de gravar a nova versão.
- Falhas deixam evidência recuperável antes da atualização e não elevam silenciosamente o schema.
- A inclusão de uma versão de schema exige atualizar schemas, migrador e fixtures de transição do módulo.

