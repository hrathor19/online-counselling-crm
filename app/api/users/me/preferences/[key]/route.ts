import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

/**
 * The signed-in user's own UI preferences, one JSON value per key.
 *
 * Only keys listed here can be stored, each with its own shape, so the table
 * cannot become a dumping ground for arbitrary client data. A user can only
 * ever read or write their own rows: the user id comes from the session, never
 * from the request.
 */
const SCHEMAS = {
  // Column ids of the All Leads table, in the order the user arranged them.
  'all-leads-columns': z.array(z.string().min(1).max(40)).max(50),
} as const;

type Key = keyof typeof SCHEMAS;
const isKey = (k: string): k is Key => Object.prototype.hasOwnProperty.call(SCHEMAS, k);

export async function GET(_req: NextRequest, { params }: { params: { key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isKey(params.key)) return NextResponse.json({ error: 'Unknown preference' }, { status: 404 });

    const row = await prisma.userPreference.findUnique({
      where: { userId_key: { userId: session.user.id, key: params.key } },
      select: { value: true },
    });
    return NextResponse.json({ value: row?.value ?? null });
  } catch (error) {
    console.error('[users/me/preferences GET]', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isKey(params.key)) return NextResponse.json({ error: 'Unknown preference' }, { status: 404 });

    const body = await req.json().catch(() => null);
    const parsed = SCHEMAS[params.key].safeParse(body?.value);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

    const userId = session.user.id;
    const value = parsed.data as Prisma.InputJsonValue;
    await prisma.userPreference.upsert({
      where: { userId_key: { userId, key: params.key } },
      create: { userId, key: params.key, value },
      update: { value },
    });
    return NextResponse.json({ value });
  } catch (error) {
    console.error('[users/me/preferences PUT]', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** Back to the default: the row is removed rather than storing the default. */
export async function DELETE(_req: NextRequest, { params }: { params: { key: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isKey(params.key)) return NextResponse.json({ error: 'Unknown preference' }, { status: 404 });

    await prisma.userPreference.deleteMany({ where: { userId: session.user.id, key: params.key } });
    return NextResponse.json({ value: null });
  } catch (error) {
    console.error('[users/me/preferences DELETE]', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
