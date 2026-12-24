import { NextRequest, NextResponse } from 'next/server';
import { backendFetch, backendUnavailable, forwardBackendResponse, notStored } from '@/lib/backend';
import { publicEnv } from '@/lib/env';
import { clientAddressHeaders } from '@/lib/forwarded-for';
import { reportClientError } from '@/lib/report-client-error';
import { UNSUBSCRIBE_PAGE, isUsableToken } from '@/lib/unsubscribe';

// SPEC-008 BR-008-12, RFC 8058: the address of the List-Unsubscribe header of an optional e-mail.
// SC-15: the token is never logged or reported; it goes on in the body, so the API has it in no URL.
type Context = { params: Promise<{ token: string }> };

/**
 * The mail program's one-click POST. SC-02: deliberately NO origin check, on this route only: it
 * arrives with no Origin and no cookie. No cookie is read or forwarded, so nothing is done with
 * anyone's session; the token is the whole authority. The form body says nothing more and is not read.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { token } = await params;
  if (!isUsableToken(token)) {
    return notStored(
      NextResponse.json({ code: 'UNSUBSCRIBE_LINK_INVALID', context: {} }, { status: 404 }),
    );
  }
  let answer: Response;
  try {
    answer = await backendFetch('/unsubscribe/one-click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientAddressHeaders(request) },
      body: JSON.stringify({ token }),
    });
  } catch (error: unknown) {
    reportClientError(error, { where: 'api/unsubscribe/:token POST' });
    return notStored(backendUnavailable());
  }
  if (answer.status === 204) return notStored(new NextResponse(null, { status: 200 }));
  return notStored(await forwardBackendResponse(answer));
}

/** Opening the address changes nothing (choice 13 A): scanners follow links. It shows the page. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { token } = await params;
  const page = new URL(UNSUBSCRIBE_PAGE, publicEnv.siteUrl);
  if (isUsableToken(token)) page.hash = token;
  return notStored(NextResponse.redirect(page, 303));
}
