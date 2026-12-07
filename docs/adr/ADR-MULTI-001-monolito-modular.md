# ADR-MULTI-001: Monólito modular com módulos de sistema confiáveis

## Status

Aceito e implementado na Fase 1.

## Contexto

A Biblioteca de Monstros Digital precisa incorporar sistemas de RPG sem criar plugins executáveis de usuário e sem transformar o núcleo em uma lista crescente de regras específicas.

## Decisão

O aplicativo permanece um monólito local. Cada sistema é um módulo de código confiável, versionado no repositório e compilado junto com o aplicativo. O núcleo usa contratos de SDK e resolve módulos por um registro gerado durante o build.

O banco continua privado à aplicação; pacotes portáteis não transportam código executável. Os schemas v1 publicados de AD&D e Shadowlords permanecem nos caminhos canônicos existentes. `rowVersion` continua opcional no documento de domínio e obrigatório no registro relacional.

## Consequências

- A inclusão de sistema futuro adiciona um módulo ao código confiável do projeto.
- Esta decisão não habilita instalação de plugins, carregamento de código externo ou marketplace.
- O documento de monstro comum contém apenas metadados administrativos; o conteúdo de regras permanece opaco ao núcleo.
- Interfaces específicas são carregadas por importação dinâmica gerada.

## Referências

- Especificação arquitetural multi-sistemas v1.1, seções 1, 2, 5 e 8.
- Resposta oficial às dúvidas, decisões 1 e 3.
