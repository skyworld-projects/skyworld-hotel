import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';

const app = express();
const prisma = new PrismaClient();
const port = Number(process.env.PORT || 4000);
const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters');
const rolePresets: Record<string, string[]> = {
  MANAGER: ['dashboard.read', 'room.read', 'room.manage', 'reservation.read', 'reservation.create', 'reservation.manage', 'reservation.cancel', 'frontdesk.checkin', 'frontdesk.checkout', 'guest.read', 'guest.create', 'guest.manage', 'folio.read', 'folio.post', 'invoice.read', 'invoice.create', 'payment.record', 'housekeeping.read', 'housekeeping.manage', 'housekeeping.update', 'maintenance.create', 'report.occupancy', 'report.finance', 'report.booking', 'website.manage'],
  RECEPTIONIST: ['dashboard.read', 'room.read', 'reservation.read', 'reservation.create', 'reservation.cancel', 'frontdesk.checkin', 'frontdesk.checkout', 'guest.read', 'guest.create', 'folio.read', 'folio.post', 'payment.record'],
  HOUSEKEEPING: ['room.read', 'housekeeping.read', 'housekeeping.update', 'maintenance.create'],
  ACCOUNTANT: ['dashboard.read', 'reservation.read', 'folio.read', 'invoice.read', 'invoice.create', 'payment.record', 'payment.refund', 'billing.configure', 'report.finance']
};
app.use(cors({ origin: process.env.WEB_ORIGIN || 'http://localhost:5173', credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/api/auth', rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));

type Auth = { userId: string; tenantId: string; propertyId: string; role: string; permissions: string[] };
type Req = Request & { auth?: Auth };
const asyncRoute = (fn: (req: Req, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req as Req, res)).catch(next);
const tokenFor = (auth: Auth) => jwt.sign(auth, secret, { expiresIn: '8h' });
const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 };
const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  const typedReq = req as Req;
  const token = req.cookies?.sw_session || req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
  try {
    const decoded = jwt.verify(token, secret) as Auth;
    const membership = await prisma.membership.findFirst({ where: { userId: decoded.userId, tenantId: decoded.tenantId, propertyId: decoded.propertyId, status: 'ACTIVE' }, include: { role: true } });
    if (!membership) return res.status(401).json({ error: { code: 'SESSION_REVOKED', message: 'Your access is no longer active.' } });
    typedReq.auth = { ...decoded, role: membership.role.code, permissions: membership.role.permissions };
    next();
  } catch (error) { if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) return res.status(401).json({ error: { code: 'INVALID_SESSION', message: 'Please sign in again.' } }); next(error); }
};
const allow = (...permissions: string[]) => (req: Req, res: Response, next: NextFunction) => {
  if (!req.auth || !permissions.some(p => req.auth!.permissions.includes(p)) && !req.auth.permissions.includes('*')) return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have permission to do that.' } });
  next();
};
const parse = <T>(schema: z.ZodType<T>, input: unknown): T => schema.parse(input);
const recordAudit = async (auth: Auth, action: string, entityType: string, entityId?: string, details = '') => prisma.auditLog.create({ data: { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType, entityId, details } });
const priceWithTax = (baseMinor: number, rateBasisPoints: number, included: boolean) => {
  const taxMinor = included ? Math.round(baseMinor * rateBasisPoints / (10_000 + rateBasisPoints)) : Math.round(baseMinor * rateBasisPoints / 10_000);
  return { taxMinor, totalMinor: included ? baseMinor : baseMinor + taxMinor, subtotalMinor: included ? baseMinor - taxMinor : baseMinor };
};

app.get('/api/health', (_req, res) => res.json({ data: { status: 'ok' } }));
app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const body = parse(z.object({ email: z.string().email(), password: z.string().min(10), fullName: z.string().min(2), hotelName: z.string().min(2) }), req.body);
  const slugBase = body.hotelName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 38) || 'hotel';
  const tenantSlug = `${slugBase}-${randomUUID().slice(0, 6)}`;
  const result = await prisma.$transaction(async tx => {
    const user = await tx.user.create({ data: { email: body.email.toLowerCase(), fullName: body.fullName, passwordHash: await bcrypt.hash(body.password, 12) } });
    const tenant = await tx.tenant.create({ data: { name: body.hotelName, slug: tenantSlug, status: 'TRIAL' } });
    const property = await tx.property.create({ data: { tenantId: tenant.id, name: body.hotelName, slug: 'main' } });
    const role = await tx.role.create({ data: { tenantId: tenant.id, code: 'OWNER', name: 'Hotel Owner', permissions: ['*'] } });
    await tx.role.createMany({ data: Object.entries(rolePresets).map(([code, permissions]) => ({ tenantId: tenant.id, code, name: code.charAt(0) + code.slice(1).toLowerCase(), permissions })) });
    await tx.membership.create({ data: { tenantId: tenant.id, propertyId: property.id, userId: user.id, roleId: role.id } });
    await tx.hotelSettings.create({ data: { tenantId: tenant.id, propertyId: property.id } });
    await tx.websiteSettings.create({ data: { tenantId: tenant.id, propertyId: property.id, subdomain: tenantSlug } });
    await tx.auditLog.create({ data: { tenantId: tenant.id, actorUserId: user.id, action: 'TENANT_REGISTERED', entityType: 'Tenant', entityId: tenant.id } });
    return { user, tenant, property, role };
  });
  const auth: Auth = { userId: result.user.id, tenantId: result.tenant.id, propertyId: result.property.id, role: result.role.code, permissions: result.role.permissions };
  res.cookie('sw_session', tokenFor(auth), cookieOpts).status(201).json({ data: { user: { id: result.user.id, email: result.user.email, fullName: result.user.fullName }, tenant: result.tenant, property: result.property } });
}));
app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const body = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
  if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
  const membership = await prisma.membership.findFirst({ where: { userId: user.id, status: 'ACTIVE' }, include: { role: true, property: true } });
  if (!membership?.property) return res.status(403).json({ error: { code: 'NO_PROPERTY', message: 'No active property access is configured.' } });
  const auth: Auth = { userId: user.id, tenantId: membership.tenantId, propertyId: membership.propertyId!, role: membership.role.code, permissions: membership.role.permissions };
  res.cookie('sw_session', tokenFor(auth), cookieOpts).json({ data: { user: { id: user.id, email: user.email, fullName: user.fullName }, property: membership.property, role: auth.role } });
}));
app.post('/api/auth/logout', (_req, res) => res.clearCookie('sw_session', cookieOpts).json({ data: { ok: true } }));
app.get('/api/auth/me', requireAuth, asyncRoute(async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { id: true, email: true, fullName: true } });
  const property = await prisma.property.findFirstOrThrow({ where: { id: req.auth!.propertyId, tenantId: req.auth!.tenantId } });
  res.json({ data: { user, property, role: req.auth!.role, permissions: req.auth!.permissions } });
}));

app.get('/api/dashboard', requireAuth, allow('dashboard.read'), asyncRoute(async (req, res) => {
  const a = req.auth!; const today = new Date(); today.setHours(0, 0, 0, 0); const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  const [rooms, arrivals, departures, checkedIn, occupiedAllocations, tasks, recent, payments] = await Promise.all([
    prisma.room.findMany({ where: { tenantId: a.tenantId, propertyId: a.propertyId, active: true }, select: { status: true } }),
    prisma.reservation.count({ where: { tenantId: a.tenantId, propertyId: a.propertyId, checkIn: { gte: today, lt: tomorrow }, status: 'CONFIRMED' } }),
    prisma.reservation.count({ where: { tenantId: a.tenantId, propertyId: a.propertyId, checkOut: { gte: today, lt: tomorrow }, status: 'CHECKED_IN' } }),
    prisma.reservation.count({ where: { tenantId: a.tenantId, propertyId: a.propertyId, status: 'CHECKED_IN' } }),
    prisma.roomAllocation.count({ where: { tenantId: a.tenantId, active: true, startsAt: { lt: tomorrow }, endsAt: { gt: today }, reservation: { propertyId: a.propertyId, status: 'CHECKED_IN' } } }),
    prisma.housekeepingTask.count({ where: { tenantId: a.tenantId, propertyId: a.propertyId, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } }),
    prisma.reservation.findMany({ where: { tenantId: a.tenantId, propertyId: a.propertyId }, orderBy: { createdAt: 'desc' }, take: 6, include: { guests: { include: { guest: true } }, allocations: { include: { room: true } } } }),
    prisma.payment.aggregate({ where: { tenantId: a.tenantId, folio: { propertyId: a.propertyId }, status: 'SUCCEEDED', createdAt: { gte: today } }, _sum: { amountMinor: true } })
  ]);
  const counts = rooms.reduce<Record<string, number>>((acc, room) => { acc[room.status.toLowerCase()] = (acc[room.status.toLowerCase()] || 0) + 1; return acc; }, {});
  const total = rooms.length; const occupied = occupiedAllocations;
  res.json({ data: { rooms: { total, available: Math.max(0, total - occupied - (counts.maintenance || 0) - (counts.inactive || 0)), occupied, dirty: counts.dirty || 0, maintenance: counts.maintenance || 0 }, arrivals, departures, occupancyPercent: total ? Math.round(occupied / total * 100) : 0, revenueTodayMinor: payments._sum.amountMinor || 0, openHousekeepingTasks: tasks, recentReservations: recent } });
}));

app.get('/api/rooms', requireAuth, allow('room.read'), asyncRoute(async (req, res) => {
  const rooms = await prisma.room.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId, active: true }, include: { roomType: true }, orderBy: { roomNumber: 'asc' } });
  res.json({ data: rooms });
}));
app.get('/api/availability/calendar', requireAuth, allow('reservation.read'), asyncRoute(async (req, res) => {
  const input = parse(z.object({ from: z.string(), to: z.string() }), req.query); const from = new Date(input.from); const to = new Date(input.to); const a = req.auth!;
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || to.getTime() - from.getTime() > 62 * 86_400_000) return res.status(422).json({ error: { code: 'INVALID_RANGE', message: 'Choose a valid range up to 62 days.' } });
  const rooms = await prisma.room.findMany({ where: { tenantId: a.tenantId, propertyId: a.propertyId, active: true }, orderBy: { roomNumber: 'asc' }, include: { roomType: true, allocations: { where: { active: true, startsAt: { lt: to }, endsAt: { gt: from }, reservation: { status: { in: ['CONFIRMED', 'CHECKED_IN'] } } }, include: { reservation: { include: { guests: { where: { isPrimary: true }, include: { guest: { select: { fullName: true } } } } } } } } } });
  res.json({ data: rooms.map(room => ({ id: room.id, roomNumber: room.roomNumber, roomType: room.roomType.name, status: room.status, allocations: room.allocations.map(allocation => ({ id: allocation.id, from: allocation.startsAt, to: allocation.endsAt, guestName: allocation.reservation.guests[0]?.guest.fullName || 'Guest', reservationStatus: allocation.reservation.status })) })) });
}));
app.post('/api/rooms', requireAuth, allow('room.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ roomNumber: z.string().min(1), typeName: z.string().min(2), capacity: z.number().int().min(1).max(12), rate: z.number().min(0), floor: z.string().optional() }), req.body);
  const a = req.auth!;
  const room = await prisma.$transaction(async tx => {
    let type = await tx.roomType.findFirst({ where: { tenantId: a.tenantId, propertyId: a.propertyId, name: body.typeName } });
    if (!type) type = await tx.roomType.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, name: body.typeName, capacity: body.capacity, baseRateMinor: Math.round(body.rate * 100) } });
    return tx.room.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, roomTypeId: type.id, roomNumber: body.roomNumber, floor: body.floor } });
  });
  await recordAudit(a, 'ROOM_CREATED', 'Room', room.id);
  res.status(201).json({ data: room });
}));
app.patch('/api/rooms/:id/status', requireAuth, allow('room.manage', 'housekeeping.update'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ status: z.enum(['CLEAN', 'DIRTY', 'INSPECTED', 'MAINTENANCE']) }), req.body); const a = req.auth!; const id = String(req.params.id);
  const room = await prisma.room.updateMany({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId }, data: { status: body.status } });
  if (!room.count) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Room not found.' } });
  await recordAudit(a, 'ROOM_STATUS_CHANGED', 'Room', id, body.status);
  res.json({ data: { id, status: body.status } });
}));
app.patch('/api/rooms/:id', requireAuth, allow('room.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ roomNumber: z.string().min(1).max(20), floor: z.string().max(20).optional(), status: z.enum(['CLEAN', 'DIRTY', 'INSPECTED', 'MAINTENANCE', 'INACTIVE']) }), req.body);
  const a = req.auth!;
  const id = String(req.params.id);
  const existing = await prisma.room.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId } });
  if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Room not found.' } });
  const updated = await prisma.room.update({ where: { id: existing.id }, data: { roomNumber: body.roomNumber, floor: body.floor || null, status: body.status, active: body.status !== 'INACTIVE' } });
  await recordAudit(a, 'ROOM_UPDATED', 'Room', id);
  res.json({ data: updated });
}));
app.delete('/api/rooms/:id', requireAuth, allow('room.manage'), asyncRoute(async (req, res) => {
  const a = req.auth!;
  const id = String(req.params.id);
  const room = await prisma.room.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId }, include: { allocations: { where: { active: true }, take: 1 } } });
  if (!room) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Room not found.' } });
  if (room.allocations.length) return res.status(409).json({ error: { code: 'ROOM_HAS_ACTIVE_STAY', message: 'Cannot delete a room with an active reservation.' } });
  await prisma.room.update({ where: { id: room.id }, data: { active: false, status: 'INACTIVE' } });
  await recordAudit(a, 'ROOM_DEACTIVATED', 'Room', id);
  res.json({ data: { id, active: false } });
}));

app.get('/api/reservations', requireAuth, allow('reservation.read'), asyncRoute(async (req, res) => {
  const list = await prisma.reservation.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId }, include: { guests: { include: { guest: true } }, allocations: { include: { room: true } }, folios: { include: { items: true, payments: true } } }, orderBy: { checkIn: 'asc' }, take: 200 });
  res.json({ data: list });
}));
app.post('/api/reservations', requireAuth, allow('reservation.create'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ guestName: z.string().min(2), phone: z.string().optional(), email: z.string().email().optional().or(z.literal('')), roomId: z.string().min(1), checkIn: z.string(), checkOut: z.string(), adults: z.number().int().min(1), children: z.number().int().min(0).default(0), source: z.string().default('MANUAL'), notes: z.string().optional() }), req.body);
  const a = req.auth!; const start = new Date(body.checkIn); const end = new Date(body.checkOut);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return res.status(422).json({ error: { code: 'INVALID_DATES', message: 'Check-out must be after check-in.' } });
  const room = await prisma.room.findFirst({ where: { id: body.roomId, tenantId: a.tenantId, propertyId: a.propertyId, active: true }, include: { roomType: true } });
  if (!room) return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found.' } });
  if (room.status === 'MAINTENANCE' || room.status === 'INACTIVE') return res.status(409).json({ error: { code: 'ROOM_UNAVAILABLE', message: 'This room cannot be booked.' } });
  const nights = Math.ceil((end.getTime() - start.getTime()) / 86_400_000); const totalMinor = nights * room.roomType.baseRateMinor;
  try {
    const created = await prisma.$transaction(async tx => {
      const overlap = await tx.roomAllocation.findFirst({ where: { tenantId: a.tenantId, roomId: room.id, active: true, startsAt: { lt: end }, endsAt: { gt: start } } });
      if (overlap) throw new Error('ROOM_OVERLAP');
      const settings = await tx.hotelSettings.findUnique({ where: { propertyId: a.propertyId } });
      const roomPricing = priceWithTax(totalMinor, settings?.taxRateBasisPoints || 0, settings?.taxIncluded || false);
      const guest = await tx.guest.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, fullName: body.guestName, phone: body.phone || null, email: body.email || null } });
      const reservation = await tx.reservation.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, source: body.source, checkIn: start, checkOut: end, adults: body.adults, children: body.children, totalMinor: roomPricing.totalMinor, notes: body.notes || '', guests: { create: { guestId: guest.id, isPrimary: true } }, allocations: { create: { tenantId: a.tenantId, roomId: room.id, startsAt: start, endsAt: end } }, folios: { create: { tenantId: a.tenantId, propertyId: a.propertyId, currency: 'INR', items: { create: { tenantId: a.tenantId, kind: 'ROOM', description: `${room.roomType.name} · ${nights} night(s)`, quantity: nights, unitAmountMinor: room.roomType.baseRateMinor, taxMinor: roomPricing.taxMinor, totalMinor: roomPricing.totalMinor, taxSnapshot: JSON.stringify({ label: settings?.taxLabel || 'GST', rateBasisPoints: settings?.taxRateBasisPoints || 0, included: settings?.taxIncluded || false }) } } } } }, include: { guests: { include: { guest: true } }, allocations: { include: { room: true } }, folios: true } });
      return reservation;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await recordAudit(a, 'RESERVATION_CREATED', 'Reservation', created.id);
    res.status(201).json({ data: created });
  } catch (err) {
    if (err instanceof Error && err.message === 'ROOM_OVERLAP' || err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') return res.status(409).json({ error: { code: 'ROOM_UNAVAILABLE', message: 'This room has another reservation for those dates.' } });
    throw err;
  }
}));
app.post('/api/reservations/:id/cancel', requireAuth, allow('reservation.cancel'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ reason: z.string().min(3) }), req.body); const a = req.auth!; const id = String(req.params.id);
  const result = await prisma.$transaction(async tx => {
    const reservation = await tx.reservation.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId } });
    if (!reservation) return null;
    if (['CHECKED_IN', 'CHECKED_OUT'].includes(reservation.status)) throw new Error('CANNOT_CANCEL');
    await tx.roomAllocation.updateMany({ where: { reservationId: reservation.id }, data: { active: false } });
    return tx.reservation.update({ where: { id: reservation.id }, data: { status: 'CANCELLED', notes: `${reservation.notes}\nCancellation: ${body.reason}` } });
  });
  if (!result) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Reservation not found.' } });
  await recordAudit(a, 'RESERVATION_CANCELLED', 'Reservation', result.id, body.reason);
  res.json({ data: result });
}));
app.post('/api/reservations/:id/check-in', requireAuth, allow('frontdesk.checkin'), asyncRoute(async (req, res) => {
  const a = req.auth!; const id = String(req.params.id); const reservation = await prisma.reservation.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId, status: 'CONFIRMED' }, include: { allocations: true } });
  if (!reservation) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Confirmed reservation not found.' } });
  await prisma.reservation.update({ where: { id: reservation.id }, data: { status: 'CHECKED_IN' } });
  await recordAudit(a, 'GUEST_CHECKED_IN', 'Reservation', reservation.id);
  res.json({ data: { ...reservation, status: 'CHECKED_IN' } });
}));
app.post('/api/reservations/:id/check-out', requireAuth, allow('frontdesk.checkout'), asyncRoute(async (req, res) => {
  const a = req.auth!; const id = String(req.params.id); const reservation = await prisma.reservation.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId, status: 'CHECKED_IN' }, include: { allocations: true } });
  if (!reservation) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Checked-in reservation not found.' } });
  await prisma.$transaction([prisma.reservation.update({ where: { id: reservation.id }, data: { status: 'CHECKED_OUT' } }), prisma.room.updateMany({ where: { id: { in: reservation.allocations.map(x => x.roomId) }, tenantId: a.tenantId }, data: { status: 'DIRTY' } })]);
  await recordAudit(a, 'GUEST_CHECKED_OUT', 'Reservation', reservation.id);
  res.json({ data: { ...reservation, status: 'CHECKED_OUT' } });
}));

app.get('/api/housekeeping/tasks', requireAuth, allow('housekeeping.read'), asyncRoute(async (req, res) => {
  const data = await prisma.housekeepingTask.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId }, include: { room: { include: { roomType: true } } }, orderBy: { createdAt: 'desc' } }); res.json({ data });
}));
app.post('/api/housekeeping/tasks', requireAuth, allow('housekeeping.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ roomId: z.string(), title: z.string().min(2), assignedTo: z.string().optional() }), req.body); const a = req.auth!;
  const room = await prisma.room.findFirst({ where: { id: body.roomId, tenantId: a.tenantId, propertyId: a.propertyId } }); if (!room) return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found.' } });
  const task = await prisma.housekeepingTask.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, roomId: room.id, title: body.title, assignedTo: body.assignedTo, status: body.assignedTo ? 'ASSIGNED' : 'OPEN' } });
  await recordAudit(a, 'HOUSEKEEPING_TASK_CREATED', 'HousekeepingTask', task.id); res.status(201).json({ data: task });
}));
app.patch('/api/housekeeping/tasks/:id', requireAuth, allow('housekeeping.update', 'housekeeping.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ status: z.enum(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']) }), req.body); const a = req.auth!; const id = String(req.params.id);
  const existing = await prisma.housekeepingTask.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId } }); if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Task not found.' } });
  const updated = await prisma.$transaction(async tx => { const task = await tx.housekeepingTask.update({ where: { id: existing.id }, data: { status: body.status } }); if (body.status === 'COMPLETED') await tx.room.update({ where: { id: task.roomId }, data: { status: 'CLEAN' } }); return task; });
  await recordAudit(a, 'HOUSEKEEPING_TASK_UPDATED', 'HousekeepingTask', updated.id, body.status); res.json({ data: updated });
}));

app.get('/api/guests', requireAuth, allow('guest.read'), asyncRoute(async (req, res) => {
  const guests = await prisma.guest.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId }, orderBy: { createdAt: 'desc' }, take: 200 }); res.json({ data: guests });
}));
app.patch('/api/guests/:id', requireAuth, allow('guest.manage', 'guest.create'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ fullName: z.string().min(2).max(120), email: z.string().email().optional().or(z.literal('')), phone: z.string().max(40).optional(), nationality: z.string().max(80).optional(), preferences: z.string().max(2000).optional() }), req.body);
  const a = req.auth!;
  const id = String(req.params.id);
  const existing = await prisma.guest.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId } });
  if (!existing) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Guest not found.' } });
  const guest = await prisma.guest.update({ where: { id: existing.id }, data: { fullName: body.fullName, email: body.email || null, phone: body.phone || null, nationality: body.nationality || null, preferences: body.preferences || '' } });
  await recordAudit(a, 'GUEST_UPDATED', 'Guest', id);
  res.json({ data: guest });
}));
app.get('/api/staff', requireAuth, allow('staff.read', 'staff.manage'), asyncRoute(async (req, res) => {
  const a = req.auth!; const rows = await prisma.membership.findMany({ where: { tenantId: a.tenantId, propertyId: a.propertyId, status: 'ACTIVE' }, include: { user: { select: { id: true, email: true, fullName: true, phone: true, status: true, createdAt: true } }, role: { select: { code: true, name: true } } }, orderBy: { user: { fullName: 'asc' } } });
  res.json({ data: rows.map(row => ({ ...row.user, role: row.role, membershipId: row.id })) });
}));
app.get('/api/staff/roles', requireAuth, allow('staff.read', 'staff.manage'), asyncRoute(async (req, res) => {
  const roles = await prisma.role.findMany({ where: { tenantId: req.auth!.tenantId }, select: { code: true, name: true }, orderBy: { name: 'asc' } }); res.json({ data: roles });
}));
app.post('/api/staff', requireAuth, allow('staff.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ email: z.string().email(), fullName: z.string().min(2).max(120), phone: z.string().max(40).optional(), password: z.string().min(10), roleCode: z.enum(['MANAGER', 'RECEPTIONIST', 'HOUSEKEEPING', 'ACCOUNTANT']) }), req.body); const a = req.auth!;
  const role = await prisma.role.findFirst({ where: { tenantId: a.tenantId, code: body.roleCode } }); if (!role) return res.status(409).json({ error: { code: 'ROLE_NOT_CONFIGURED', message: 'That role is not configured for this hotel.' } });
  try {
    const created = await prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: { email: body.email.toLowerCase(), fullName: body.fullName, phone: body.phone, passwordHash: await bcrypt.hash(body.password, 12) } });
      const membership = await tx.membership.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, userId: user.id, roleId: role.id } });
      await tx.auditLog.create({ data: { tenantId: a.tenantId, actorUserId: a.userId, action: 'STAFF_ACCOUNT_CREATED', entityType: 'Membership', entityId: membership.id, details: role.code } });
      return { id: user.id, email: user.email, fullName: user.fullName, phone: user.phone, role: { code: role.code, name: role.name }, createdAt: user.createdAt };
    });
    res.status(201).json({ data: created });
  } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ error: { code: 'EMAIL_IN_USE', message: 'An account already exists for that email.' } }); throw error; }
}));
app.patch('/api/staff/:membershipId/deactivate', requireAuth, allow('staff.manage'), asyncRoute(async (req, res) => {
  const a = req.auth!;
  const membershipId = String(req.params.membershipId);
  const membership = await prisma.membership.findFirst({ where: { id: membershipId, tenantId: a.tenantId, propertyId: a.propertyId, status: 'ACTIVE' } });
  if (!membership) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Active staff account not found.' } });
  if (membership.userId === a.userId) return res.status(409).json({ error: { code: 'CANNOT_DEACTIVATE_SELF', message: 'You cannot deactivate your own signed-in account.' } });
  await prisma.membership.update({ where: { id: membership.id }, data: { status: 'INACTIVE' } });
  await recordAudit(a, 'STAFF_ACCOUNT_DEACTIVATED', 'Membership', membership.id);
  res.json({ data: { id: membership.id, status: 'INACTIVE' } });
}));
app.get('/api/maintenance-tickets', requireAuth, allow('housekeeping.read', 'housekeeping.manage', 'maintenance.create'), asyncRoute(async (req, res) => {
  const tickets = await prisma.maintenanceTicket.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId }, include: { room: { include: { roomType: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }); res.json({ data: tickets });
}));
app.post('/api/maintenance-tickets', requireAuth, allow('maintenance.create'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ roomId: z.string(), title: z.string().min(3).max(160), description: z.string().max(2000).optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL') }), req.body); const a = req.auth!;
  const room = await prisma.room.findFirst({ where: { id: body.roomId, tenantId: a.tenantId, propertyId: a.propertyId, active: true } }); if (!room) return res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found.' } });
  const ticket = await prisma.$transaction(async tx => { const item = await tx.maintenanceTicket.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, roomId: room.id, reportedBy: a.userId, title: body.title, description: body.description || '', priority: body.priority, status: 'OPEN' }, include: { room: { include: { roomType: true } } } }); await tx.room.update({ where: { id: room.id }, data: { status: 'MAINTENANCE' } }); return item; });
  await recordAudit(a, 'MAINTENANCE_TICKET_CREATED', 'MaintenanceTicket', ticket.id); res.status(201).json({ data: ticket });
}));
app.patch('/api/maintenance-tickets/:id', requireAuth, allow('housekeeping.manage', 'housekeeping.update', 'room.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED']), resolution: z.string().max(1000).optional() }), req.body); const a = req.auth!; const id = String(req.params.id);
  const ticket = await prisma.maintenanceTicket.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId } }); if (!ticket) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Maintenance ticket not found.' } });
  const updated = await prisma.$transaction(async tx => { const result = await tx.maintenanceTicket.update({ where: { id }, data: { status: body.status, description: body.resolution ? `${ticket.description}\nResolution: ${body.resolution}` : ticket.description, resolvedAt: body.status === 'RESOLVED' ? new Date() : null } }); if (body.status === 'RESOLVED' || body.status === 'CANCELLED') await tx.room.update({ where: { id: ticket.roomId }, data: { status: 'DIRTY' } }); return result; });
  await recordAudit(a, 'MAINTENANCE_TICKET_UPDATED', 'MaintenanceTicket', id, body.status); res.json({ data: updated });
}));
app.get('/api/settings/billing', requireAuth, allow('billing.configure'), asyncRoute(async (req, res) => {
  const settings = await prisma.hotelSettings.findUnique({ where: { propertyId: req.auth!.propertyId } });
  res.json({ data: settings || { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId, taxIncluded: false, taxRateBasisPoints: 0, taxLabel: 'GST' } });
}));
app.patch('/api/settings/billing', requireAuth, allow('billing.configure'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ taxIncluded: z.boolean(), taxRateBasisPoints: z.number().int().min(0).max(10_000), taxLabel: z.string().min(2).max(32) }), req.body); const a = req.auth!;
  const settings = await prisma.hotelSettings.upsert({ where: { propertyId: a.propertyId }, create: { tenantId: a.tenantId, propertyId: a.propertyId, ...body }, update: body });
  await recordAudit(a, 'BILLING_TAX_SETTINGS_UPDATED', 'HotelSettings', a.propertyId, JSON.stringify(body)); res.json({ data: settings });
}));
app.patch('/api/settings/property', requireAuth, allow('website.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ name: z.string().min(2).max(160), address: z.string().max(500).optional(), timezone: z.string().min(1).max(80).optional(), currency: z.string().length(3).optional() }), req.body);
  const a = req.auth!;
  const property = await prisma.property.findFirst({ where: { id: a.propertyId, tenantId: a.tenantId } });
  if (!property) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Property not found.' } });
  const updated = await prisma.property.update({ where: { id: property.id }, data: { name: body.name, address: body.address ?? property.address, timezone: body.timezone ?? property.timezone, currency: body.currency?.toUpperCase() ?? property.currency } });
  await prisma.tenant.update({ where: { id: a.tenantId }, data: { name: body.name } });
  await recordAudit(a, 'PROPERTY_SETTINGS_UPDATED', 'Property', property.id);
  res.json({ data: updated });
}));
app.post('/api/folios/:id/items', requireAuth, allow('folio.post'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ description: z.string().min(2).max(200), quantity: z.number().int().min(1).max(1000), unitAmount: z.number().min(0).max(10_000_000) }), req.body); const a = req.auth!; const id = String(req.params.id);
  const folio = await prisma.folio.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId, status: 'OPEN' } }); if (!folio) return res.status(404).json({ error: { code: 'FOLIO_NOT_FOUND', message: 'Open folio not found.' } });
  const settings = await prisma.hotelSettings.findUnique({ where: { propertyId: a.propertyId } }); const baseMinor = Math.round(body.unitAmount * 100) * body.quantity;
  const pricing = priceWithTax(baseMinor, settings?.taxRateBasisPoints || 0, settings?.taxIncluded || false);
  const item = await prisma.folioItem.create({ data: { tenantId: a.tenantId, folioId: folio.id, kind: 'SERVICE', description: body.description, quantity: body.quantity, unitAmountMinor: Math.round(body.unitAmount * 100), taxMinor: pricing.taxMinor, totalMinor: pricing.totalMinor, taxSnapshot: JSON.stringify({ label: settings?.taxLabel || 'GST', rateBasisPoints: settings?.taxRateBasisPoints || 0, included: settings?.taxIncluded || false }) } });
  await recordAudit(a, 'FOLIO_ITEM_POSTED', 'FolioItem', item.id); res.status(201).json({ data: item });
}));
app.get('/api/invoices', requireAuth, allow('invoice.read'), asyncRoute(async (req, res) => {
  const invoices = await prisma.invoice.findMany({ where: { tenantId: req.auth!.tenantId, folio: { propertyId: req.auth!.propertyId } }, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 200 }); res.json({ data: invoices });
}));
app.post('/api/folios/:id/invoices', requireAuth, allow('invoice.create'), asyncRoute(async (req, res) => {
  const a = req.auth!; const id = String(req.params.id); const folio = await prisma.folio.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId }, include: { items: true } });
  if (!folio) return res.status(404).json({ error: { code: 'FOLIO_NOT_FOUND', message: 'Folio not found.' } });
  if (!folio.items.length) return res.status(422).json({ error: { code: 'EMPTY_FOLIO', message: 'Add a folio item before issuing an invoice.' } });
  const priorInvoice = await prisma.invoice.findUnique({ where: { folioId: folio.id } });
  if (priorInvoice) return res.status(409).json({ error: { code: 'INVOICE_ALREADY_ISSUED', message: `Invoice ${priorInvoice.invoiceNumber} already exists for this folio.` } });
  const subtotalMinor = folio.items.reduce((sum, item) => sum + item.totalMinor - item.taxMinor, 0); const taxMinor = folio.items.reduce((sum, item) => sum + item.taxMinor, 0); const totalMinor = subtotalMinor + taxMinor;
  const invoiceNumber = `SW-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const invoice = await prisma.invoice.create({ data: { tenantId: a.tenantId, folioId: folio.id, invoiceNumber, subtotalMinor, taxMinor, totalMinor, items: { create: folio.items.map(item => ({ description: item.description, quantity: item.quantity, unitAmountMinor: item.unitAmountMinor, taxMinor: item.taxMinor, totalMinor: item.totalMinor })) } }, include: { items: true } });
  await recordAudit(a, 'INVOICE_ISSUED', 'Invoice', invoice.id, invoice.invoiceNumber); res.status(201).json({ data: invoice });
}));
app.post('/api/folios/:id/payments', requireAuth, allow('payment.record'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ amount: z.number().positive(), method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER']), reference: z.string().optional() }), req.body); const a = req.auth!;
  const folioId = String(req.params.id); const amountMinor = Math.round(body.amount * 100); const idem = req.header('Idempotency-Key') || randomUUID();
  const payment = await prisma.$transaction(async tx => {
    const folio = await tx.folio.findFirst({ where: { id: folioId, tenantId: a.tenantId, propertyId: a.propertyId, status: 'OPEN' }, include: { items: true, payments: { where: { status: 'SUCCEEDED' } } } });
    if (!folio) throw new Error('FOLIO_NOT_FOUND');
    const oldPayment = await tx.payment.findUnique({ where: { tenantId_idempotencyKey: { tenantId: a.tenantId, idempotencyKey: idem } } });
    if (oldPayment) { if (oldPayment.folioId !== folio.id) throw new Error('IDEMPOTENCY_KEY_REUSED'); return oldPayment; }
    const dueMinor = folio.items.reduce((sum, item) => sum + item.totalMinor, 0) - folio.payments.reduce((sum, item) => sum + item.amountMinor, 0);
    if (amountMinor > dueMinor) throw new Error('PAYMENT_EXCEEDS_BALANCE');
    return tx.payment.create({ data: { tenantId: a.tenantId, folioId: folio.id, method: body.method, amountMinor, currency: folio.currency, reference: body.reference, idempotencyKey: idem, status: 'SUCCEEDED' } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  await recordAudit(a, 'PAYMENT_RECORDED', 'Payment', payment.id); res.status(201).json({ data: payment });
}));

app.get('/api/website', requireAuth, allow('website.manage'), asyncRoute(async (req, res) => {
  const data = await prisma.websiteSettings.findFirst({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId } }); res.json({ data });
}));
app.patch('/api/website', requireAuth, allow('website.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), description: z.string().max(2000).optional(), published: z.boolean().optional() }), req.body); const a = req.auth!;
  const data = await prisma.websiteSettings.update({ where: { propertyId: a.propertyId }, data: body }); res.json({ data });
}));
app.post('/api/public/:subdomain/booking-requests', rateLimit({ windowMs: 60_000, limit: 10 }), asyncRoute(async (req, res) => {
  const body = parse(z.object({ guestName: z.string().min(2), email: z.string().email().optional(), phone: z.string().optional(), checkIn: z.string(), checkOut: z.string(), adults: z.number().int().min(1).max(20), message: z.string().max(1000).optional() }), req.body);
  const subdomain = String(req.params.subdomain);
  const website = await prisma.websiteSettings.findFirst({ where: { subdomain, published: true }, include: { property: true } }); if (!website) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hotel website not found.' } });
  const start = new Date(body.checkIn); const end = new Date(body.checkOut); if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return res.status(422).json({ error: { code: 'INVALID_DATES', message: 'Choose valid stay dates.' } });
  const request = await prisma.bookingRequest.create({ data: { tenantId: website.tenantId, propertyId: website.propertyId, guestName: body.guestName, email: body.email, phone: body.phone, checkIn: start, checkOut: end, adults: body.adults, message: body.message || '' } }); res.status(201).json({ data: { requestId: request.id, status: 'received' } });
}));
app.get('/api/booking-requests', requireAuth, allow('reservation.read'), asyncRoute(async (req, res) => {
  const requests = await prisma.bookingRequest.findMany({ where: { tenantId: req.auth!.tenantId, propertyId: req.auth!.propertyId }, orderBy: { createdAt: 'desc' }, take: 100 }); res.json({ data: requests });
}));
app.post('/api/booking-requests/:id/confirm', requireAuth, allow('reservation.create'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ roomId: z.string().min(1) }), req.body); const a = req.auth!; const id = String(req.params.id);
  try {
    const reservation = await prisma.$transaction(async tx => {
      const booking = await tx.bookingRequest.findFirst({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId, status: 'NEW' } });
      if (!booking) throw new Error('BOOKING_REQUEST_NOT_FOUND');
      const room = await tx.room.findFirst({ where: { id: body.roomId, tenantId: a.tenantId, propertyId: a.propertyId, active: true }, include: { roomType: true } });
      if (!room || room.status === 'MAINTENANCE' || room.status === 'INACTIVE') throw new Error('ROOM_UNAVAILABLE');
      if (booking.adults > room.roomType.capacity) throw new Error('ROOM_CAPACITY');
      const conflict = await tx.roomAllocation.findFirst({ where: { tenantId: a.tenantId, roomId: room.id, active: true, startsAt: { lt: booking.checkOut }, endsAt: { gt: booking.checkIn } } });
      if (conflict) throw new Error('ROOM_UNAVAILABLE');
      const nights = Math.ceil((booking.checkOut.getTime() - booking.checkIn.getTime()) / 86_400_000); const baseMinor = nights * room.roomType.baseRateMinor;
      const settings = await tx.hotelSettings.findUnique({ where: { propertyId: a.propertyId } }); const pricing = priceWithTax(baseMinor, settings?.taxRateBasisPoints || 0, settings?.taxIncluded || false);
      const guest = await tx.guest.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, fullName: booking.guestName, email: booking.email, phone: booking.phone } });
      const stay = await tx.reservation.create({ data: { tenantId: a.tenantId, propertyId: a.propertyId, source: 'WEBSITE', status: 'CONFIRMED', checkIn: booking.checkIn, checkOut: booking.checkOut, adults: booking.adults, totalMinor: pricing.totalMinor, guests: { create: { guestId: guest.id, isPrimary: true } }, allocations: { create: { tenantId: a.tenantId, roomId: room.id, startsAt: booking.checkIn, endsAt: booking.checkOut } }, folios: { create: { tenantId: a.tenantId, propertyId: a.propertyId, currency: 'INR', items: { create: { tenantId: a.tenantId, kind: 'ROOM', description: `${room.roomType.name} · ${nights} night(s)`, quantity: nights, unitAmountMinor: room.roomType.baseRateMinor, taxMinor: pricing.taxMinor, totalMinor: pricing.totalMinor, taxSnapshot: JSON.stringify({ label: settings?.taxLabel || 'GST', rateBasisPoints: settings?.taxRateBasisPoints || 0, included: settings?.taxIncluded || false }) } } } } }, include: { guests: { include: { guest: true } }, allocations: { include: { room: true } }, folios: true } });
      await tx.bookingRequest.update({ where: { id: booking.id }, data: { status: 'CONVERTED' } });
      return stay;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await recordAudit(a, 'BOOKING_REQUEST_CONVERTED', 'Reservation', reservation.id, id); res.status(201).json({ data: reservation });
  } catch (err) {
    if (err instanceof Error && err.message === 'BOOKING_REQUEST_NOT_FOUND') return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'New booking request not found.' } });
    if (err instanceof Error && err.message === 'ROOM_UNAVAILABLE') return res.status(409).json({ error: { code: 'ROOM_UNAVAILABLE', message: 'That room is not available for the requested dates.' } });
    if (err instanceof Error && err.message === 'ROOM_CAPACITY') return res.status(422).json({ error: { code: 'ROOM_CAPACITY', message: 'That room does not have enough capacity for this request.' } });
    throw err;
  }
}));
app.post('/api/booking-requests/:id/reject', requireAuth, allow('reservation.manage'), asyncRoute(async (req, res) => {
  const body = parse(z.object({ reason: z.string().min(3).max(500) }), req.body); const a = req.auth!; const id = String(req.params.id);
  const update = await prisma.bookingRequest.updateMany({ where: { id, tenantId: a.tenantId, propertyId: a.propertyId, status: 'NEW' }, data: { status: 'REJECTED', message: body.reason } });
  if (!update.count) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'New booking request not found.' } });
  await recordAudit(a, 'BOOKING_REQUEST_REJECTED', 'BookingRequest', id, body.reason); res.json({ data: { id, status: 'REJECTED' } });
}));
app.get('/api/public/:subdomain', asyncRoute(async (req, res) => {
  const subdomain = String(req.params.subdomain);
  const website = await prisma.websiteSettings.findFirst({ where: { subdomain, published: true }, include: { property: { include: { roomTypes: { where: { active: true }, include: { rooms: { where: { active: true } } } } } } } });
  if (!website) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Hotel website not found.' } });
  res.json({ data: { hotelName: website.property.name, description: website.description, brandColor: website.brandColor, roomTypes: website.property.roomTypes.map(type => ({ id: type.id, name: type.name, description: type.description, capacity: type.capacity, rateMinor: type.baseRateMinor, rooms: type.rooms.length })) } });
}));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Check the submitted fields.', fields: err.flatten().fieldErrors } });
  if (err instanceof Error && err.message === 'CANNOT_CANCEL') return res.status(409).json({ error: { code: 'INVALID_STATE', message: 'A checked-in or completed stay cannot be cancelled.' } });
  if (err instanceof Error && err.message === 'FOLIO_NOT_FOUND') return res.status(404).json({ error: { code: 'FOLIO_NOT_FOUND', message: 'Open folio not found.' } });
  if (err instanceof Error && err.message === 'PAYMENT_EXCEEDS_BALANCE') return res.status(422).json({ error: { code: 'PAYMENT_EXCEEDS_BALANCE', message: 'Payment is greater than the outstanding folio balance.' } });
  if (err instanceof Error && err.message === 'IDEMPOTENCY_KEY_REUSED') return res.status(409).json({ error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This idempotency key belongs to another payment.' } });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') return res.status(409).json({ error: { code: 'CONCURRENT_UPDATE', message: 'The record changed concurrently. Refresh and retry.' } });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return res.status(409).json({ error: { code: 'ALREADY_EXISTS', message: 'That value is already in use.' } });
  console.error(err); return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } });
});
app.listen(port, () => console.log(`SkyWorld API listening on ${port}`));
