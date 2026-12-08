# COR-10 — Sistema temporariamente indisponível

Quando uma build não contém o módulo de uma biblioteca, o catálogo mantém o sistema e a biblioteca identificáveis, marcando o sistema como desabilitado. A aplicação permite continuar usando bibliotecas de sistemas instalados; a biblioteca indisponível fica em modo somente leitura, sem listar fichas como se estivessem vazias nem oferecer importação, edição, exportação ou remoção.

Os documentos canônicos e as imagens continuam armazenados. A reconstrução das projeções não reescreve `document_json`. Enquanto o módulo está ausente, registros JSON válidos ficam sem projeção e não bloqueiam as demais bibliotecas. Documentos JSON inválidos e falhas de validação/projeção de módulos instalados continuam colocando a aplicação em `RECOVERY_REQUIRED`; um módulo ausente não é usado como justificativa para ignorar uma falha conhecida.

O backfill recomeça a varredura de registros sem índice a cada inicialização e usa paginação por ID para não ficar preso em um lote de sistemas ausentes. Quando o módulo volta a estar disponível, seus registros sem projeção são validados e seus índices e facetas são reconstruídos. Registros de bibliotecas desabilitadas também ficam fora da limpeza automática de itens expirados até que o módulo volte, preservando dados e imagens.

## Verificações

- Banco misto com 205 fichas de um sistema ausente antes de uma ficha de sistema instalado: o backfill termina, projeta a ficha disponível, deixa as ausentes identificáveis e permite operações nas bibliotecas disponíveis.
- Ao incluir o módulo ausente no registry e executar novamente o backfill, as projeções e facetas faltantes são criadas.
- Em ambas as etapas, os bytes de `document_json` permanecem iguais.
- Uma ficha inválida de sistema instalado continua falhando com `RECOVERY_REQUIRED` e exige reparo/retry explícito.
- A interface informa que a biblioteca requer o módulo compatível e desativa ações que poderiam alterá-la ou removê-la.

- Backend commands for edit, archive, trash, restore, and permanent delete verify document identity, the authoritative library system_code, and systems.enabled before writing or deleting. A regression test removes the trigger only in its fixture to simulate inconsistent legacy data with an installed system header.
