// SC-17: a throwaway certificate for the local TLS servers of the specs, so the code under test runs
// with its own TLS options. Generated at run time with openssl; its files are removed at once.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

export interface Certificate {
  readonly key: Buffer;
  readonly cert: Buffer;
}

/** A self-signed certificate for 127.0.0.1, which no certificate store trusts. */
export function selfSignedCertificate(): Certificate {
  const dir = mkdtempSync(join(tmpdir(), 'mail-tls-'));
  const keyFile = join(dir, 'key.pem');
  const certFile = join(dir, 'cert.pem');
  try {
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
        ...['-nodes', '-days', '1', '-keyout', keyFile, '-out', certFile],
        ...['-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'],
      ],
      { stdio: 'pipe' },
    );
    return { key: readFileSync(keyFile), cert: readFileSync(certFile) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Adds the certificate to the ones this test process trusts, as a certificate authority would be.
 * Answers the function that puts the list back.
 */
export function trustCertificate(certificate: Certificate): () => void {
  const before = getCACertificates('default');
  setDefaultCACertificates([...before, certificate.cert]);
  return () => setDefaultCACertificates(before);
}
