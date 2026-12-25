import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const prisma = new PrismaClient();

async function main() {
  const existing = await prisma.tenant.findUnique({ where: { slug: 'skyworld-demo' } });
  if (existing) { console.log('Demo tenant already exists.'); return; }
  const tenant = await prisma.tenant.create({ data: { name: 'SkyWorld Demo Hotel', slug: 'skyworld-demo', status: 'ACTIVE' } });
  const property = await prisma.property.create({ data: { tenantId: tenant.id, name: 'SkyWorld Demo Hotel', slug: 'main' } });
  const owner = await prisma.user.create({ data: { email: process.env.DEMO_EMAIL || 'owner@example.com', fullName: 'Hotel Owner', passwordHash: await bcrypt.hash(process.env.DEMO_PASSWORD || 'ChangeMe123!', 12) } });
  const role = await prisma.role.create({ data: { tenantId: tenant.id, code: 'OWNER', name: 'Hotel Owner', permissions: ['*'] } });
  await prisma.role.createMany({ data: [
    { tenantId: tenant.id, code: 'MANAGER', name: 'Manager', permissions: ['dashboard.read','room.read','room.manage','reservation.read','reservation.create','reservation.manage','reservation.cancel','frontdesk.checkin','frontdesk.checkout','guest.read','guest.create','guest.manage','folio.read','folio.post','invoice.read','invoice.create','payment.record','housekeeping.read','housekeeping.manage','housekeeping.update','maintenance.create','report.occupancy','report.finance','report.booking','website.manage'] },
    { tenantId: tenant.id, code: 'RECEPTIONIST', name: 'Receptionist', permissions: ['dashboard.read','room.read','reservation.read','reservation.create','reservation.cancel','frontdesk.checkin','frontdesk.checkout','guest.read','guest.create','folio.read','folio.post','payment.record'] },
    { tenantId: tenant.id, code: 'HOUSEKEEPING', name: 'Housekeeping', permissions: ['room.read','housekeeping.read','housekeeping.update','maintenance.create'] },
    { tenantId: tenant.id, code: 'ACCOUNTANT', name: 'Accountant', permissions: ['dashboard.read','reservation.read','folio.read','invoice.read','invoice.create','payment.record','payment.refund','billing.configure','report.finance'] }
  ] });
  await prisma.membership.create({ data: { tenantId: tenant.id, propertyId: property.id, userId: owner.id, roleId: role.id } });
  await prisma.hotelSettings.create({ data: { tenantId: tenant.id, propertyId: property.id } });
  await prisma.websiteSettings.create({ data: { tenantId: tenant.id, propertyId: property.id, subdomain: 'skyworld-demo' } });
  const standard = await prisma.roomType.create({ data: { tenantId: tenant.id, propertyId: property.id, name: 'Standard Queen', capacity: 2, baseRateMinor: 350000 } });
  const deluxe = await prisma.roomType.create({ data: { tenantId: tenant.id, propertyId: property.id, name: 'Deluxe King', capacity: 2, baseRateMinor: 520000 } });
  await prisma.room.createMany({ data: [
    ...['101', '102', '103', '104'].map(roomNumber => ({ tenantId: tenant.id, propertyId: property.id, roomTypeId: standard.id, roomNumber })),
    ...['201', '202', '203'].map(roomNumber => ({ tenantId: tenant.id, propertyId: property.id, roomTypeId: deluxe.id, roomNumber }))
  ] });
  console.log(`Seeded ${tenant.name}. Sign in with ${owner.email} and the DEMO_PASSWORD value (default: ChangeMe123!). Change it before shared use.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
