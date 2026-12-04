const genericError = 'Não foi possível concluir a operação. Tente novamente.';

/** Converts unexpected browser and WebView errors into user-facing Portuguese. */
export function errorMessage(error: unknown, fallback = genericError): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const message = error.message.trim();
    const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
    const correlationId = 'correlationId' in error && typeof error.correlationId === 'string' ? error.correlationId : null;

    if ((code === 'MONSTER_SCHEMA_INVALID' || code === 'MONSTER_SYSTEM_RULE_INVALID') && /\/profiles: perfis etários e dados dracônicos exigem o módulo dracônico habilitado\./i.test(message)) {
      return 'O pacote contém um perfil marcado como etário, mas o módulo dracônico está desativado. Se a criatura não for um dragão, altere o tipo desse perfil para “variante” e gere o pacote novamente. Se for um dragão, habilite o módulo dracônico e inclua os cinco perfis etários exigidos.';
    }

    if (/^(failed to fetch|load failed|networkerror|network request failed)/i.test(message)) {
      return correlationId ? `${fallback} (código ${correlationId})` : fallback;
    }

    // Native Rust and application errors already carry Portuguese messages.
    // Hide browser/OS diagnostics that may be in the user's system language.
    if (/^(?:Não |A |O |Este |Um |Selecione |A imagem|A biblioteca|O pacote|Pacote |Falha )/.test(message) && !/\b(?:PACKAGE_[A-Z_]+|NAME_RESOLUTION_FAILED)\b/.test(message)) {
      return correlationId ? `${message} (código ${correlationId})` : message;
    }
  }

  return fallback;
}
