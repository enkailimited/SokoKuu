import './test-env.setup';
import { ROLES_KEY } from '@common/security/decorators';
import { Role } from '@common/security/roles.enum';
import { SalesLeadsController } from '@modules/16-platform-admin/sales-leads.controller';

describe('Sales leads authorization', () => {
  const platformSalesRoles = [Role.SUPER_ADMIN, Role.SALES_STAFF];

  it.each([
    'listLeads',
    'captureLead',
    'updateLeadLocation',
    'convertLead',
  ] as const)('allows only the platform sales team to %s', (method) => {
    const roles = Reflect.getMetadata(ROLES_KEY, SalesLeadsController.prototype[method]);

    expect(roles).toEqual(platformSalesRoles);
    expect(roles).not.toContain(Role.RETAILER);
    expect(roles).not.toContain(Role.WHOLESALER);
  });
});
