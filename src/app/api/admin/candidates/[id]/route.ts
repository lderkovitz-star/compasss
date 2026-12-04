import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireAdmin, WRITE_ROLES } from '@/lib/auth';
import { parseExternalScores } from '@/lib/external-scores';
import { deleteCandidate } from '@/lib/candidate-delete';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  try {
    const candidate = await prisma.user.findUnique({
      where: { id: params.id },
      include: {
        sessions: {
          include: { package: true },
          orderBy: { startedAt: 'desc' }
        }
      }
    });

    if (!candidate) return NextResponse.json({ error: 'Candidate not found' }, { status: 404 });
    return NextResponse.json(candidate);
  } catch (err) {
    console.error('[candidate GET]', err);
    return NextResponse.json({ error: 'Failed to fetch candidate' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;

  try {
    const data = await req.json();
    const candidate = await prisma.user.update({
      where: { id: params.id },
      data: {
        name: data.name,
        email: data.email,
        targetRole: data.targetRole,
        hobbiesSkills: data.hobbiesSkills,
        // Normalised rather than stored as sent. The column is schemaless;
        // what goes into it is not. Omitting the field leaves it alone, and
        // an empty array clears it.
        ...(data.externalScores !== undefined
          ? { externalScores: parseExternalScores(data.externalScores) }
          : {}),
      }
    });
    return NextResponse.json(candidate);
  } catch (err) {
    console.error('[candidate PUT]', err);
    return NextResponse.json({ error: 'Failed to update candidate' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;

  try {
    // Not a bare user delete: the invite, queued emails and the CV file would
    // outlive it (see candidate-delete.ts).
    const result = await deleteCandidate(params.id);
    if (!result.found) {
      return NextResponse.json({ error: 'Candidate not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('[candidate DELETE]', err);
    return NextResponse.json({ error: 'Failed to delete candidate' }, { status: 500 });
  }
}
