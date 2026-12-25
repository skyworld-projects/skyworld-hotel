const api = process.env.SMOKE_API_URL || 'http://localhost:4000/api';
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let cookie = '';

async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(`${api}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(options.headers || {}) },
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status} ${path}: ${JSON.stringify(body)}`);
  return body.data;
}

async function main() {
  await request('/health');

  await request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: `owner-${suffix}@example.com`,
      password: 'SmokeTestPassword123!',
      fullName: 'Smoke Test Owner',
      hotelName: `Smoke Hotel ${suffix}`,
    }),
  });

  const room = await request('/rooms', {
    method: 'POST',
    body: JSON.stringify({ roomNumber: `S${suffix.slice(-6)}`, typeName: 'Smoke Suite', capacity: 2, rate: 2500, floor: '1' }),
  });

  const first = await request('/reservations', {
    method: 'POST',
    body: JSON.stringify({
      guestName: 'Smoke Guest',
      phone: '9999999999',
      email: 'guest@example.com',
      roomId: room.id,
      checkIn: '2099-01-10',
      checkOut: '2099-01-12',
      adults: 2,
      children: 0,
      source: 'MANUAL',
    }),
  });

  let overlapRejected = false;
  try {
    await request('/reservations', {
      method: 'POST',
      body: JSON.stringify({
        guestName: 'Overlap Guest',
        roomId: room.id,
        checkIn: '2099-01-11',
        checkOut: '2099-01-13',
        adults: 1,
        source: 'MANUAL',
      }),
    });
  } catch (error) {
    overlapRejected = error instanceof Error && error.message.includes('409');
  }
  if (!overlapRejected) throw new Error('Overlap reservation was not rejected');

  await request(`/reservations/${first.id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Automated smoke test cancellation' }),
  });

  await request('/housekeeping/tasks', {
    method: 'POST',
    body: JSON.stringify({ roomId: room.id, title: 'Smoke test cleaning task' }),
  });

  console.log('SkyWorld smoke workflow passed.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
