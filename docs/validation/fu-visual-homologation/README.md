# Homologação visual Fábula Ultima

## Referência de zoom responsivo anterior

As capturas `1366x768-zoom-200-*.png` são simulação responsiva com viewport CSS reduzida e DPR 2. Elas não comprovam zoom nativo do navegador.

## Zoom nativo a 200% no app Tauri

A evidência abaixo foi produzida no app Tauri de desenvolvimento, no perfil real do WebView2/Edge e no mesmo identificador de app usado normalmente. O harness aplica o fator nativo `ZoomFactor=2` pela API `plugin:webview|set_webview_zoom`; não usa viewport emulada, DPR configurado artificialmente nem CSS `zoom`.

- Viewer: [captura PNG](./1366x768-native-zoom-200-viewer.png)
- Editor: [captura PNG](./1366x768-native-zoom-200-editor.png)
- Lightbox com a imagem ampliada: [captura PNG](./1366x768-native-zoom-200-lightbox.png)
- Métricas verificáveis: [JSON](./native-zoom-200-metrics.json)
- Imagem local usada no teste: [fixture de retrato](./native-zoom-test-portrait.png)
- Harness reproduzível: [`scripts/fu-native-zoom-homologation.mjs`](../../../scripts/fu-native-zoom-homologation.mjs)

A janela lógica foi configurada em 1366×768. Viewer, Editor e lightbox mediram `innerWidth=683`, `innerHeight=384`, `devicePixelRatio=2`, `visualViewport.scale=1`, `scrollWidth=683` e nenhum overflow horizontal. O título terminou em x=657,5 e o formulário em x=648,19. Há rolagem vertical esperada. O lightbox apresentou imagem natural de 165×185 CSS px, totalmente contida no viewport (`left=259`, `right=424`, `top=78,5`, `bottom=305,5`).

A primeira medição com imagem em proporção paisagem mostrou a imagem do lightbox estendendo 8,8 px além da borda inferior a 200%. A folha de estilo específica de Fábula Ultima agora limita a altura da imagem à área visível; a nova captura e as métricas confirmam que imagem e diálogo cabem no viewport. Nesta captura final, a imagem ficou em `left=259`, `right=424`, `top=99,5`, `bottom=284,5`. Antes da captura do Editor, o harness verifica `monster_get` com imagem persistida e aguarda o formulário estar estável, com `Salvar ficha` habilitado e sem estado `Salvando…`; esses resultados constam em `native-zoom-200-metrics.json`. Também exclui a prévia embutida do Editor ao localizar o Viewer e restaura ZoomFactor 1 em `finally`, inclusive quando a validação falha.

### Dados e isolamento

A biblioteca `Teste dev` (ID `72a7e5ab-5cfe-44bd-b681-2d02156aa9a6`) e o monstro `Teste visual nativo 200%` (ID `ad9f398f-7bf0-48a3-a7f4-72d5451d73f0`, `schemaVersion=2`) foram criados pela interface normal do app, após confirmar que não existiam. O harness substitui a imagem deste monstro de teste pela fixture local usando o seletor normal de arquivo e o botão Salvar ficha. Os testes reutilizam esses registros sem duplicar ou removê-los. Nenhuma das três bibliotecas preexistentes foi alterada. Perfil utilizado: `%APPDATA%\br.com.bibliotecademonstros.digital\data`.

Para habilitar a chamada nativa de zoom durante esta homologação, foi usado um overlay temporário de configuração/capability em `%TEMP%`, limitado à janela `main` e à permissão `core:webview:allow-set-webview-zoom` junto de `core:default`. Nenhum arquivo permanente de configuração/capability foi editado. Ao final da captura o harness restaura ZoomFactor 1; o runtime Tauri de homologação deve ser fechado e o overlay temporário removido.

### Reprodução

1. Defina `$env:CARGO_TARGET_DIR = Join-Path $env:TEMP 'biblioteca-de-monstros-digital-target'` e `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9343'`.
2. Crie `%TEMP%\fu-native-zoom-webview-permission.json` como overlay Tauri com `app.security.capabilities` igual a `['default', { identifier: 'fu-native-zoom-homologation', windows: ['main'], permissions: ['core:default', 'core:webview:allow-set-webview-zoom'] }]`.
3. Execute `pnpm tauri dev --config $overlayPath` e, em outro terminal, `node scripts/fu-native-zoom-homologation.mjs`.
4. O harness confirma a biblioteca/monstro v2 existentes, atualiza a imagem pela UI, abre Viewer, Editor e lightbox, guarda PNGs e métricas e restaura o zoom nativo para 100% em `finally`. Não cria nem apaga dados.

Execução concluída com exit status 0. Métricas completas, IDs e diretório de dados estão no JSON vinculado acima.
