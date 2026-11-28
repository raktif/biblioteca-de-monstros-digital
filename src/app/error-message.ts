const genericError = 'Não foi possível concluir a operação. Tente novamente.';

/** Converts unexpected browser and WebView errors into user-facing Portuguese. */
export function errorMessage(error: unknown, fallback = genericError): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const message = error.message.trim();
    const correlationId = 'correlationId' in error && typeof error.correlationId === 'string' ? error.correlationId : null;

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
