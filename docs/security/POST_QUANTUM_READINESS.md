# Post-Quantum Cryptography Readiness

## Current production baseline

Verified on 2026-12-04 for `sokokuu.enkaibusiness.com`:

- TLS 1.2 and TLS 1.3 only.
- TLS 1.3 negotiated cipher: `TLS_AES_256_GCM_SHA384`.
- Public certificate: ECDSA P-384, issued by Let's Encrypt.
- Nginx 1.24.0 linked with OpenSSL 3.0.13.
- Node.js 22.23.5.

This is a strong classical baseline, but it is **not hybrid post-quantum TLS**.
The deployed OpenSSL/Nginx build does not advertise an ML-KEM/Kyber hybrid TLS
named group, so no PQC setting is enabled by configuration alone.

## Security policy

1. Never claim PQC support unless a real TLS handshake negotiates a supported
   hybrid group.
2. Keep TLS 1.3 enabled and retain TLS 1.2 only for required client
   compatibility; do not re-enable TLS 1.0/1.1.
3. Use crypto-agile interfaces: keys, certificates, signatures, and encrypted
   data must be versioned and rotatable rather than hard-coded to one
   algorithm.
4. Continue AES-256 for data at rest. Its estimated quantum security level is
   still approximately 128 bits and is appropriate for current platform data.
5. Treat long-lived financial, identity, audit, and backup data as
   "harvest-now-decrypt-later" sensitive. Minimize retention and rotate
   transport/application secrets on the normal incident and certificate
   schedules.

## Hybrid TLS rollout gate

Hybrid TLS may be enabled only after one of the following is available and
tested in staging:

- A managed TLS edge/CDN that documents ML-KEM hybrid TLS support for the
  selected hostname; or
- A maintained Nginx/OpenSSL (or compatible TLS terminator) distribution that
  exposes a standardized ML-KEM hybrid named group.

Before production rollout:

1. Test a real hybrid handshake from a PQC-capable client.
2. Verify ordinary TLS 1.2/1.3 browser compatibility and certificate renewal.
3. Confirm Nginx reload/rollback and monitoring behavior.
4. Deploy hybrid mode alongside classical X25519/ECDHE, not as a replacement,
   until client support is universal.
5. Record the negotiated group and TLS version in the release evidence.

## Current next action

Do not replace the live Nginx/OpenSSL package solely to obtain PQC support.
That would be an operating-system/TLS-termination change with availability and
certificate-renewal risk. Select and validate a PQC-capable managed edge or a
staged TLS terminator first.
