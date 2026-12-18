import { describe, expect, it } from 'vitest';

import { errorMessage } from '../../src/app/error-message';

describe('errorMessage', () => {
  it('keeps the tailored Shadowlords dragon-module guidance for native rule errors', () => {
    const message = '/profiles: perfis etários e dados dracônicos exigem o módulo dracônico habilitado.';

    expect(errorMessage({ code: 'MONSTER_SYSTEM_RULE_INVALID', message })).toContain(
      'O pacote contém um perfil marcado como etário',
    );
  });
});
