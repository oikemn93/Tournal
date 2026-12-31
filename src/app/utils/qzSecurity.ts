// Public certificate only. The private signing key remains on the server.
export const QZ_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIDOTCCAiGgAwIBAgIUP0KWoxhsysiREn1DHPTeUAyjZRgwDQYJKoZIhvcNAQEN
BQAwLDEYMBYGA1UEAwwPVG91cm5hbCBRWiBUcmF5MRAwDgYDVQQKDAdUb3VybmFs
MB4XDTI2MTIzMDIyMzkzNloXDTM2MTIyNzIyMzkzNlowLDEYMBYGA1UEAwwPVG91
cm5hbCBRWiBUcmF5MRAwDgYDVQQKDAdUb3VybmFsMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAz5UDu0+wiPWPbMzRqlxK5zPVHr7/ZvXZobivdANLZxAS
qTCzVqx+267Dpmvpgrowu1tykgqWdfOeOQqZyeCJeLtWJy0DH/JRnlmwvKD7fZR+
3+6rr3Gpsizb+KEYkE1XHQlJIPMVuqqKCDztBMYuKD6oVNm5hDB100rfkjqgr/Lk
IeOPq2NPNypmZ/s0gi+NnNWg/tmqq0wHTbKbl4qkXpZEVc6U4rIgW6uZ+vvfIofr
MwVeXewQ7y+oFibjuzomVgvqiXVq7tmpseDf4d6IKH+W8ELDILXh2ZsKnwvmuzHL
EKk5jcyU5OzgYQkoFIJOTxzuUMNFK1FUrm8q1qq1wQIDAQABo1MwUTAdBgNVHQ4E
FgQU7VGU+CMnqKRO4HnJMJBD+4XXMKIwHwYDVR0jBBgwFoAU7VGU+CMnqKRO4HnJ
MJBD+4XXMKIwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQ0FAAOCAQEAWglU
WlTPbm7FKMjk6Rjkv+5tISBnFHUDyV+MbbhycH43ZS6a4S5AnhwNIlUG1iab5Nrm
DAuc4utRc9ISdn2zOWM9nL4+nxyXcZmV4DxKIz2OVsn7/hcY5Tfw9TjDdIAdOMPe
YXj+o9hwwR7tmGYXG73qvmILPSSwbJN7HiVRI+QnxpridO2R2P05e8sDYpE4BdyY
kKYF40gujr1pxFwAgurFBYe9ZlWaPXhGuNxjdOZO1wSOJYo5mM07ZyP2SHPA3xQu
Vln2ZnkLOjhS4y8EfPPna2wHPNLF9nPVeNMTKj4cqouTiDq0wj/sjIIx+HVa0zWs
yB4LDcg51CBZigBO9g==
-----END CERTIFICATE-----`;

type QzSecurity = {
  setCertificatePromise: (callback: (resolve: (value: string) => void) => void) => void;
  setSignatureAlgorithm: (algorithm: string) => void;
  setSignaturePromise: (callback: (message: string) => (resolve: (value: string) => void, reject: (error: unknown) => void) => void) => void;
};

export function configureQzSecurity(qz: { security: QzSecurity }, sign: (message: string) => Promise<string>) {
  qz.security.setCertificatePromise(resolve => resolve(QZ_CERTIFICATE));
  // Must match qz-sign's RSASSA-PKCS1-v1_5 / SHA-512.
  qz.security.setSignatureAlgorithm("SHA512");
  qz.security.setSignaturePromise(message => (resolve, reject) => {
    Promise.resolve().then(() => sign(message)).then(signature => {
      if (!signature.trim()) throw new Error("Signature QZ indisponible. Vérifiez la configuration de signature serveur.");
      resolve(signature);
    }).catch(reject);
  });
}
