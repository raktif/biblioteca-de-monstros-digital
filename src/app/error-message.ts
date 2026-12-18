const genericError = 'Não foi possível concluir a operação. Tente novamente.';

/** Converts unexpected browser and WebView errors into user-facing Portuguese. */
const packageMessages: Record<string, string> = {
  PACKAGE_READ_FAILED: 'Não foi possível abrir o pacote.', PACKAGE_ZIP_INVALID: 'O arquivo ZIP está inválido ou corrompido.',
  PACKAGE_TOO_LARGE: 'O pacote excede o tamanho permitido.', PACKAGE_ENTRY_LIMIT_EXCEEDED: 'O pacote contém entradas demais.',
  PACKAGE_UNCOMPRESSED_LIMIT_EXCEEDED: 'O conteúdo descompactado excede o limite permitido.', PACKAGE_COMPRESSION_UNSUPPORTED: 'O pacote usa um método de compressão não permitido.',
  PACKAGE_COMPRESSION_RATIO_EXCEEDED: 'A compressão do pacote excede o limite de segurança.', PACKAGE_PATH_UNSAFE: 'O pacote contém um caminho inseguro.',
  PACKAGE_PATH_NONCANONICAL: 'O pacote contém um caminho fora do formato permitido.', PACKAGE_DUPLICATE_PATH: 'O pacote contém caminhos duplicados.',
  PACKAGE_ENTRY_UNSAFE: 'O pacote contém uma entrada de arquivo não permitida.', PACKAGE_ENCRYPTED: 'Pacotes criptografados não são aceitos.',
  PACKAGE_LINK_UNSAFE: 'O pacote contém um link não permitido.', PACKAGE_FILE_TOO_LARGE: 'Um arquivo do pacote excede o tamanho permitido.',
  PACKAGE_MANIFEST_MISSING: 'O pacote não contém o manifesto obrigatório.', PACKAGE_MANIFEST_DUPLICATE: 'O pacote contém mais de um manifesto.',
  PACKAGE_MANIFEST_INVALID: 'O manifesto do pacote é inválido.', PACKAGE_FORMAT_UNSUPPORTED: 'A versão do formato do pacote não é compatível.',
  PACKAGE_KIND_INVALID: 'O tipo de pacote é inválido.', PACKAGE_FILE_UNLISTED: 'O pacote contém um arquivo não declarado no manifesto.',
  PACKAGE_FILE_MISSING: 'Um arquivo declarado no manifesto está ausente.', PACKAGE_SIZE_MISMATCH: 'O tamanho de um arquivo diverge do manifesto.',
  PACKAGE_HASH_MISMATCH: 'A integridade de um arquivo do pacote não confere.', PACKAGE_COUNTS_INVALID: 'As contagens do pacote não conferem.',
  PACKAGE_JSON_INVALID: 'Um arquivo JSON do pacote é inválido.', PACKAGE_JSON_TOO_DEEP: 'Um JSON do pacote excede a profundidade permitida.',
  PACKAGE_JSON_DUPLICATE_KEY: 'Um JSON do pacote contém chaves duplicadas.', PACKAGE_LIBRARY_INVALID: 'Os dados da biblioteca no pacote são inválidos.',
  PACKAGE_MONSTER_INVALID: 'Os dados do monstro no pacote são inválidos.', PACKAGE_SYSTEM_UNAVAILABLE: 'O sistema deste pacote não está instalado.',
  PACKAGE_SCHEMA_KEY_UNSUPPORTED: 'A chave do schema deste pacote não é compatível.', PACKAGE_SCHEMA_VERSION_UNSUPPORTED: 'A versão dos dados deste pacote não é compatível.',
  PACKAGE_CODEC_VALIDATION_FAILED: 'Os dados do pacote não passaram pela validação do sistema.', PACKAGE_CROSS_REFERENCE_INVALID: 'As referências entre arquivos do pacote são inválidas.',
  PACKAGE_IMAGE_MISSING: 'Uma imagem declarada no pacote está ausente.', PACKAGE_IMAGE_INVALID: 'Uma imagem do pacote é inválida ou não corresponde ao formato declarado.',
  PACKAGE_IMAGE_UNREFERENCED: 'O pacote contém uma imagem sem referência.', PACKAGE_IMAGE_REFERENCE_CONFLICT: 'Uma imagem está associada a mais de um registro.',
  PACKAGE_TARGET_SYSTEM_MISMATCH: 'A biblioteca de destino pertence a outro sistema.', PACKAGE_NAME_RESOLUTION_FAILED: 'Não foi possível gerar um nome único para o registro importado.',
  PACKAGE_STATUS_NOT_EXPORTABLE: 'Registros na lixeira não podem ser exportados.', PACKAGE_IMPORT_FAILED: 'A importação do pacote não foi concluída.',
  PACKAGE_IMPORT_ROLLBACK_FAILED: 'A importação falhou e a reversão ficou incompleta.', PACKAGE_EXPORT_FAILED: 'A exportação do pacote não foi concluída.',
  PACKAGE_EXPORT_VALIDATION_FAILED: 'O pacote produzido falhou na validação final.',
};

export function errorMessage(error: unknown, fallback = genericError): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    const message = error.message.trim();
    const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
    const correlationId = 'correlationId' in error && typeof error.correlationId === 'string' ? error.correlationId : null;
    const packageError = /^(PACKAGE_[A-Z_]+)(?::\s*(.*))?$/.exec(message);
    if (packageError) {
      const translated = packageMessages[packageError[1]];
      if (translated) return packageError[2] ? `${translated} (${packageError[2]})` : translated;
    }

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
