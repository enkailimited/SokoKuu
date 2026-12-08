import './test-env.setup';
import { ConfigService } from '@nestjs/config';
import { IdentityController } from '@modules/01-identity/identity.controller';
import { IdentityService } from '@modules/01-identity/identity.service';

describe('IdentityController logout', () => {
  it('revokes only the current access-token JTI, not every newly issued user token', async () => {
    const identityService = {
      revokeAccessToken: jest.fn(),
      logout: jest.fn().mockResolvedValue({ revoked: true }),
    } as unknown as IdentityService;
    const controller = new IdentityController(identityService, new ConfigService());
    const response = { clearCookie: jest.fn() } as any;

    await controller.logout(
      { sub: 'user-1', jti: 'access-jti-1' } as any,
      {},
      { headers: {} } as any,
      response,
    );

    expect(identityService.revokeAccessToken).toHaveBeenCalledWith('access-jti-1', undefined);
  });
});
